mod dns;
mod patterns;
mod score;
mod server;
mod smtp;

use clap::{Parser, Subcommand};
use dns::DnsResolver;
use score::{evaluate_find, FindResponse};
use server::AppState;
use smtp::{RateLimitedSmtpProbe, SmtpConfig, SmtpProbe, TcpSmtpProbe};
use std::collections::HashMap;
use std::fs;
use std::sync::Arc;
use tokio::task::JoinSet;

#[derive(Parser, Debug)]
#[command(
    name = "verifier",
    version,
    about = "OutreachOS email verifier service"
)]
struct Cli {
    #[command(subcommand)]
    command: Commands,
}

#[derive(Subcommand, Debug)]
enum Commands {
    /// Generate and verify email candidates for a single person and domain.
    Find {
        #[arg(long)]
        first: String,
        #[arg(long, default_value = "")]
        last: String,
        #[arg(long)]
        domain: String,
    },
    /// Verify a CSV of founders and write a confidence report CSV.
    Batch {
        #[arg(long)]
        csv: String,
        #[arg(long)]
        out: String,
    },
    /// Run the HTTP verifier server.
    Serve {
        #[arg(long, default_value = "127.0.0.1")]
        host: String,
        #[arg(long, env = "VERIFIER_PORT", default_value_t = 8080)]
        port: u16,
    },
}

struct BatchInputRow {
    index: usize,
    domain: String,
    name: String,
    first: String,
    last: String,
}

fn split_full_name(full_name: &str) -> (String, String) {
    let parts: Vec<&str> = full_name.split_whitespace().collect();
    match parts.as_slice() {
        [] => (String::new(), String::new()),
        [first] => ((*first).to_string(), String::new()),
        [first, rest @ ..] => ((*first).to_string(), rest.join(" ")),
    }
}

fn parse_csv_line(line: &str) -> Vec<String> {
    let mut fields = Vec::new();
    let mut current = String::new();
    let mut in_quotes = false;
    let chars: Vec<char> = line.chars().collect();
    let mut i = 0;

    while i < chars.len() {
        let ch = chars[i];
        if in_quotes {
            if ch == '"' {
                if chars.get(i + 1) == Some(&'"') {
                    current.push('"');
                    i += 1;
                } else {
                    in_quotes = false;
                }
            } else {
                current.push(ch);
            }
        } else if ch == '"' && current.is_empty() {
            in_quotes = true;
        } else if ch == ',' {
            fields.push(current.trim().to_string());
            current.clear();
        } else {
            current.push(ch);
        }
        i += 1;
    }

    fields.push(current.trim().to_string());
    fields
}

fn csv_escape(value: &str) -> String {
    if value.contains(',') || value.contains('"') || value.contains('\n') {
        format!("\"{}\"", value.replace('"', "\"\""))
    } else {
        value.to_string()
    }
}

fn read_batch_csv(path: &str) -> Result<Vec<BatchInputRow>, Box<dyn std::error::Error>> {
    let content = fs::read_to_string(path)?;
    let mut lines = content
        .trim_start_matches('\u{FEFF}')
        .lines()
        .filter(|l| !l.trim().is_empty());

    let header_line = lines.next().ok_or("Input CSV is empty")?;
    let headers = parse_csv_line(header_line);
    let idx_map: HashMap<String, usize> = headers
        .iter()
        .enumerate()
        .map(|(i, h)| (h.to_lowercase(), i))
        .collect();

    let domain_col = idx_map
        .get("startup_domain")
        .or_else(|| idx_map.get("domain"))
        .copied()
        .ok_or("CSV must contain startup_domain or domain column")?;
    let name_col = idx_map.get("name").copied();
    let first_col = idx_map.get("first").copied();
    let last_col = idx_map.get("last").copied();

    if name_col.is_none() && first_col.is_none() {
        return Err("CSV must contain either name or first/last columns".into());
    }

    let mut rows = Vec::new();
    for (index, line) in lines.enumerate() {
        let cols = parse_csv_line(line);
        let domain = cols.get(domain_col).cloned().unwrap_or_default();

        let (name, first, last) = if let Some(fc) = first_col {
            let f = cols.get(fc).cloned().unwrap_or_default();
            let l = last_col
                .and_then(|lc| cols.get(lc).cloned())
                .unwrap_or_default();
            let full = format!("{f} {l}").trim().to_string();
            (full, f, l)
        } else if let Some(nc) = name_col {
            let full = cols.get(nc).cloned().unwrap_or_default();
            let (f, l) = split_full_name(&full);
            (full, f, l)
        } else {
            (String::new(), String::new(), String::new())
        };

        rows.push(BatchInputRow {
            index,
            domain,
            name,
            first,
            last,
        });
    }

    Ok(rows)
}

async fn run_batch(
    csv_path: &str,
    out_path: &str,
    dns: Arc<DnsResolver>,
    smtp: Arc<dyn SmtpProbe>,
) -> Result<(), Box<dyn std::error::Error>> {
    let rows = read_batch_csv(csv_path)?;
    let mut join_set = JoinSet::new();

    for row in rows {
        let dns = dns.clone();
        let smtp = smtp.clone();
        join_set.spawn(async move {
            let res: FindResponse =
                evaluate_find(&dns, smtp.as_ref(), &row.first, &row.last, &row.domain).await;
            (row, res)
        });
    }

    let mut results = Vec::new();
    while let Some(joined) = join_set.join_next().await {
        results.push(joined?);
    }
    results.sort_by_key(|(row, _)| row.index);

    let mut out_lines = vec![
        "startup_domain,name,first,last,best_email,pattern,score,mx_status,smtp_status,catch_all,notes"
            .to_string(),
    ];

    for (row, res) in &results {
        let best = res.candidates.first();
        let best_email = best.map(|c| c.email.as_str()).unwrap_or("");
        let pattern = best.map(|c| c.pattern.as_str()).unwrap_or("");
        let score = best
            .map(|c| c.breakdown.score.to_string())
            .unwrap_or_else(|| "0".to_string());
        let mx_status = res.mx.as_str();
        let smtp_status = best
            .map(|c| c.breakdown.smtp.as_str())
            .unwrap_or("unreachable");
        let notes = best
            .map(|c| c.breakdown.notes.join("; "))
            .unwrap_or_default();

        out_lines.push(
            [
                csv_escape(&res.domain),
                csv_escape(&row.name),
                csv_escape(&row.first),
                csv_escape(&row.last),
                csv_escape(best_email),
                csv_escape(pattern),
                score,
                mx_status.to_string(),
                smtp_status.to_string(),
                res.catch_all.to_string(),
                csv_escape(&notes),
            ]
            .join(","),
        );
    }

    fs::write(out_path, format!("{}\n", out_lines.join("\n")))?;
    println!("Processed {} row(s) -> {}", results.len(), out_path);
    Ok(())
}

fn default_services() -> (Arc<DnsResolver>, Arc<dyn SmtpProbe>) {
    let dns = Arc::new(DnsResolver::new());
    let tcp_probe = Arc::new(TcpSmtpProbe::new(SmtpConfig::default()));
    let rate_limited: Arc<dyn SmtpProbe> = Arc::new(RateLimitedSmtpProbe::new(tcp_probe));
    (dns, rate_limited)
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let cli = Cli::parse();
    let (dns, smtp) = default_services();

    match cli.command {
        Commands::Find {
            first,
            last,
            domain,
        } => {
            let result = evaluate_find(&dns, smtp.as_ref(), &first, &last, &domain).await;
            println!("{}", serde_json::to_string_pretty(&result)?);
        }
        Commands::Batch { csv, out } => {
            run_batch(&csv, &out, dns, smtp).await?;
        }
        Commands::Serve { host, port } => {
            let state = Arc::new(AppState { dns, smtp });
            server::serve(&host, port, state).await?;
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_names_including_single_and_multi_part() {
        assert_eq!(
            split_full_name("Rahul Sharma"),
            ("Rahul".to_string(), "Sharma".to_string())
        );
        assert_eq!(
            split_full_name("Ranjith B R"),
            ("Ranjith".to_string(), "B R".to_string())
        );
        assert_eq!(
            split_full_name("Ranjith"),
            ("Ranjith".to_string(), String::new())
        );
    }

    #[test]
    fn parses_quoted_csv_fields() {
        assert_eq!(
            parse_csv_line("acme.com,\"Sharma, Rahul\",CEO"),
            vec!["acme.com", "Sharma, Rahul", "CEO"]
        );
    }
}
