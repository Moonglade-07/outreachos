//! Trait-abstracted SMTP RCPT probe (never sending DATA).

use crate::dns::BoxFuture;
use crate::patterns::normalise_domain;
use rand::distributions::Alphanumeric;
use rand::Rng;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::net::TcpStream;
use tokio::sync::{Mutex, Semaphore};

pub const SMTP_TIMEOUT: Duration = Duration::from_secs(6);
pub const DEFAULT_MAX_CONCURRENCY: usize = 8;
pub const DEFAULT_PER_DOMAIN_INTERVAL: Duration = Duration::from_secs(1);
const SMTP_PORT: u16 = 25;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SmtpStatus {
    Accepted,
    Rejected,
    Unknown,
    Unreachable,
}

impl SmtpStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            SmtpStatus::Accepted => "accepted",
            SmtpStatus::Rejected => "rejected",
            SmtpStatus::Unknown => "unknown",
            SmtpStatus::Unreachable => "unreachable",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SmtpProbeOutcome {
    pub status: SmtpStatus,
    pub mx_host: Option<String>,
    pub code: Option<u16>,
    pub detail: Option<String>,
}

#[derive(Debug, Clone)]
pub struct SmtpConfig {
    pub ehlo_host: String,
    pub mail_from: String,
    pub timeout: Duration,
}

impl Default for SmtpConfig {
    fn default() -> Self {
        let ehlo_host = std::env::var("VERIFIER_EHLO_HOST")
            .ok()
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty())
            .unwrap_or_else(|| "localhost".to_string());
        let mail_from = std::env::var("VERIFIER_MAIL_FROM")
            .ok()
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty())
            .unwrap_or_else(|| "verify@localhost".to_string());

        Self {
            ehlo_host,
            mail_from,
            timeout: SMTP_TIMEOUT,
        }
    }
}

pub trait SmtpProbe: Send + Sync {
    fn probe_rcpt<'a>(
        &'a self,
        mx_host: &'a str,
        email: &'a str,
    ) -> BoxFuture<'a, SmtpProbeOutcome>;
}

pub struct TcpSmtpProbe {
    config: SmtpConfig,
}

impl TcpSmtpProbe {
    pub fn new(config: SmtpConfig) -> Self {
        Self { config }
    }
}

impl Default for TcpSmtpProbe {
    fn default() -> Self {
        Self::new(SmtpConfig::default())
    }
}

impl SmtpProbe for TcpSmtpProbe {
    fn probe_rcpt<'a>(
        &'a self,
        mx_host: &'a str,
        email: &'a str,
    ) -> BoxFuture<'a, SmtpProbeOutcome> {
        Box::pin(async move {
            let host = mx_host.to_string();
            let fut = async {
                let stream = TcpStream::connect((host.as_str(), SMTP_PORT))
                    .await
                    .map_err(|e| format!("TCP connect failed: {e}"))?;
                Ok::<_, String>(run_smtp_session(stream, &host, email, &self.config).await)
            };

            match tokio::time::timeout(self.config.timeout, fut).await {
                Ok(Ok(outcome)) => outcome,
                Ok(Err(err)) => SmtpProbeOutcome {
                    status: SmtpStatus::Unreachable,
                    mx_host: Some(host),
                    code: None,
                    detail: Some(err),
                },
                Err(_) => SmtpProbeOutcome {
                    status: SmtpStatus::Unreachable,
                    mx_host: Some(host),
                    code: None,
                    detail: Some(format!(
                        "SMTP probe timed out after {}s",
                        self.config.timeout.as_secs()
                    )),
                },
            }
        })
    }
}

/// Executes an SMTP handshake through RCPT TO and QUIT, never sending DATA.
pub async fn run_smtp_session<S>(
    stream: S,
    mx_host: &str,
    candidate_email: &str,
    config: &SmtpConfig,
) -> SmtpProbeOutcome
where
    S: AsyncRead + AsyncWrite + Unpin,
{
    let (read_half, mut writer) = tokio::io::split(stream);
    let mut reader = BufReader::new(read_half);

    let (banner_code, banner_msg) = match read_smtp_response(&mut reader).await {
        Ok(res) => res,
        Err(err) => {
            return SmtpProbeOutcome {
                status: SmtpStatus::Unreachable,
                mx_host: Some(mx_host.to_string()),
                code: None,
                detail: Some(format!("Failed reading SMTP banner: {err}")),
            };
        }
    };

    if !(200..300).contains(&banner_code) {
        return SmtpProbeOutcome {
            status: classify_handshake_code(banner_code),
            mx_host: Some(mx_host.to_string()),
            code: Some(banner_code),
            detail: Some(banner_msg),
        };
    }

    let ehlo_cmd = format!("EHLO {}\r\n", config.ehlo_host);
    if let Err(err) = send_cmd(&mut writer, &ehlo_cmd).await {
        return unreachable_io(mx_host, "EHLO write", err);
    }

    let (mut ehlo_code, mut ehlo_msg) = match read_smtp_response(&mut reader).await {
        Ok(res) => res,
        Err(err) => return unreachable_io(mx_host, "EHLO read", err),
    };

    if (500..600).contains(&ehlo_code) {
        let helo_cmd = format!("HELO {}\r\n", config.ehlo_host);
        if let Err(err) = send_cmd(&mut writer, &helo_cmd).await {
            return unreachable_io(mx_host, "HELO write", err);
        }
        match read_smtp_response(&mut reader).await {
            Ok(res) => {
                ehlo_code = res.0;
                ehlo_msg = res.1;
            }
            Err(err) => return unreachable_io(mx_host, "HELO read", err),
        }
    }

    if !(200..300).contains(&ehlo_code) {
        let _ = send_cmd(&mut writer, "QUIT\r\n").await;
        return SmtpProbeOutcome {
            status: classify_handshake_code(ehlo_code),
            mx_host: Some(mx_host.to_string()),
            code: Some(ehlo_code),
            detail: Some(ehlo_msg),
        };
    }

    let mail_from_cmd = format!("MAIL FROM:<{}>\r\n", config.mail_from);
    if let Err(err) = send_cmd(&mut writer, &mail_from_cmd).await {
        return unreachable_io(mx_host, "MAIL FROM write", err);
    }

    let (mail_code, mail_msg) = match read_smtp_response(&mut reader).await {
        Ok(res) => res,
        Err(err) => return unreachable_io(mx_host, "MAIL FROM read", err),
    };

    if !(200..300).contains(&mail_code) {
        let _ = send_cmd(&mut writer, "QUIT\r\n").await;
        return SmtpProbeOutcome {
            status: classify_handshake_code(mail_code),
            mx_host: Some(mx_host.to_string()),
            code: Some(mail_code),
            detail: Some(mail_msg),
        };
    }

    let rcpt_cmd = format!("RCPT TO:<{candidate_email}>\r\n");
    if let Err(err) = send_cmd(&mut writer, &rcpt_cmd).await {
        return unreachable_io(mx_host, "RCPT TO write", err);
    }

    let outcome = match read_smtp_response(&mut reader).await {
        Ok((rcpt_code, rcpt_msg)) => SmtpProbeOutcome {
            status: classify_rcpt_code(rcpt_code),
            mx_host: Some(mx_host.to_string()),
            code: Some(rcpt_code),
            detail: Some(rcpt_msg),
        },
        Err(err) => unreachable_io(mx_host, "RCPT TO read", err),
    };

    // Always QUIT cleanly and NEVER issue DATA.
    let _ = send_cmd(&mut writer, "QUIT\r\n").await;
    outcome
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CatchAllCheck {
    pub catch_all: bool,
    pub port_25_blocked: bool,
    pub probe_email: String,
    pub outcome: SmtpProbeOutcome,
}

/// Probes MX hosts in preference order; returns `Unreachable` only if every MX
/// host fails to respond (e.g., port 25 blocked or all MX hosts timed out/refused).
pub async fn probe_across_mx(
    probe: &dyn SmtpProbe,
    mx_hosts: &[String],
    email: &str,
) -> SmtpProbeOutcome {
    if mx_hosts.is_empty() {
        return SmtpProbeOutcome {
            status: SmtpStatus::Unreachable,
            mx_host: None,
            code: None,
            detail: Some("No MX hosts available".to_string()),
        };
    }

    let mut last_unreachable = None;
    for host in mx_hosts {
        let outcome = probe.probe_rcpt(host, email).await;
        if outcome.status != SmtpStatus::Unreachable {
            return outcome;
        }
        last_unreachable = Some(outcome);
    }

    last_unreachable.unwrap_or(SmtpProbeOutcome {
        status: SmtpStatus::Unreachable,
        mx_host: mx_hosts.first().cloned(),
        code: None,
        detail: Some("All MX hosts were unreachable (port 25 may be blocked)".to_string()),
    })
}

/// Generates a random nonexistent local-part for catch-all detection.
pub fn random_nonsense_email(domain: &str) -> String {
    let token: String = rand::thread_rng()
        .sample_iter(&Alphanumeric)
        .take(16)
        .map(|b| (b as char).to_ascii_lowercase())
        .collect();
    format!("outreachos-nonexistent-{token}@{domain}")
}

/// Detects whether a domain accepts random nonexistent mailboxes (`catch_all`)
/// or whether all MX hosts are unreachable on port 25 (`port_25_blocked`).
pub async fn detect_catch_all(
    probe: &dyn SmtpProbe,
    mx_hosts: &[String],
    domain: &str,
) -> CatchAllCheck {
    let probe_email = random_nonsense_email(domain);
    let outcome = probe_across_mx(probe, mx_hosts, &probe_email).await;
    let catch_all = outcome.status == SmtpStatus::Accepted;
    let port_25_blocked = outcome.status == SmtpStatus::Unreachable;

    CatchAllCheck {
        catch_all,
        port_25_blocked,
        probe_email,
        outcome,
    }
}

/// Wraps any `SmtpProbe` with a per-domain rate limit (default 1 probe/sec/domain)
/// and a global concurrency semaphore (default 8 concurrent probes).
pub struct RateLimitedSmtpProbe {
    inner: Arc<dyn SmtpProbe>,
    semaphore: Arc<Semaphore>,
    per_domain_interval: Duration,
    domain_clocks: Mutex<HashMap<String, Arc<Mutex<Option<Instant>>>>>,
}

impl RateLimitedSmtpProbe {
    pub fn new(inner: Arc<dyn SmtpProbe>) -> Self {
        let max_concurrency = std::env::var("VERIFIER_MAX_CONCURRENCY")
            .ok()
            .and_then(|v| v.parse::<usize>().ok())
            .filter(|&n| n > 0)
            .unwrap_or(DEFAULT_MAX_CONCURRENCY);

        Self::with_limits(inner, max_concurrency, DEFAULT_PER_DOMAIN_INTERVAL)
    }

    pub fn with_limits(
        inner: Arc<dyn SmtpProbe>,
        max_concurrency: usize,
        per_domain_interval: Duration,
    ) -> Self {
        Self {
            inner,
            semaphore: Arc::new(Semaphore::new(max_concurrency.max(1))),
            per_domain_interval,
            domain_clocks: Mutex::new(HashMap::new()),
        }
    }

    async fn domain_slot(&self, key: &str) -> Arc<Mutex<Option<Instant>>> {
        let mut guard = self.domain_clocks.lock().await;
        guard
            .entry(key.to_string())
            .or_insert_with(|| Arc::new(Mutex::new(None)))
            .clone()
    }
}

impl SmtpProbe for RateLimitedSmtpProbe {
    fn probe_rcpt<'a>(
        &'a self,
        mx_host: &'a str,
        email: &'a str,
    ) -> BoxFuture<'a, SmtpProbeOutcome> {
        Box::pin(async move {
            let domain_key = email
                .split_once('@')
                .map(|(_, d)| normalise_domain(d))
                .filter(|d| !d.is_empty())
                .unwrap_or_else(|| mx_host.to_lowercase());

            let slot = self.domain_slot(&domain_key).await;
            let mut last_guard = slot.lock().await;

            if let Some(last) = *last_guard {
                let elapsed = last.elapsed();
                if elapsed < self.per_domain_interval {
                    tokio::time::sleep(self.per_domain_interval - elapsed).await;
                }
            }

            let _permit = self
                .semaphore
                .acquire()
                .await
                .expect("SMTP concurrency semaphore closed unexpectedly");

            *last_guard = Some(Instant::now());
            let outcome = self.inner.probe_rcpt(mx_host, email).await;
            *last_guard = Some(Instant::now());
            outcome
        })
    }
}

fn unreachable_io(mx_host: &str, stage: &str, err: std::io::Error) -> SmtpProbeOutcome {
    SmtpProbeOutcome {
        status: SmtpStatus::Unreachable,
        mx_host: Some(mx_host.to_string()),
        code: None,
        detail: Some(format!("{stage} failed: {err}")),
    }
}

fn classify_handshake_code(code: u16) -> SmtpStatus {
    if (400..500).contains(&code) {
        SmtpStatus::Unknown
    } else {
        SmtpStatus::Unreachable
    }
}

pub fn classify_rcpt_code(code: u16) -> SmtpStatus {
    if (250..260).contains(&code) {
        SmtpStatus::Accepted
    } else if (550..560).contains(&code) || (500..600).contains(&code) {
        SmtpStatus::Rejected
    } else if (400..500).contains(&code) {
        SmtpStatus::Unknown
    } else {
        SmtpStatus::Unknown
    }
}

async fn send_cmd<W: AsyncWrite + Unpin>(writer: &mut W, cmd: &str) -> std::io::Result<()> {
    writer.write_all(cmd.as_bytes()).await?;
    writer.flush().await
}

async fn read_smtp_response<R: AsyncRead + Unpin>(
    reader: &mut BufReader<R>,
) -> std::io::Result<(u16, String)> {
    let mut lines = Vec::new();
    loop {
        let mut line = String::new();
        let bytes = reader.read_line(&mut line).await?;
        if bytes == 0 {
            return Err(std::io::Error::new(
                std::io::ErrorKind::UnexpectedEof,
                "SMTP connection closed unexpectedly",
            ));
        }

        let trimmed = line.trim_end_matches(&['\r', '\n'][..]);
        let code_ok = trimmed.len() >= 3 && trimmed[..3].chars().all(|c| c.is_ascii_digit());
        if !code_ok {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                format!("Malformed SMTP response: {trimmed}"),
            ));
        }

        let code: u16 = trimmed[..3].parse().map_err(|_| {
            std::io::Error::new(std::io::ErrorKind::InvalidData, "Invalid SMTP status code")
        })?;
        let text = trimmed.get(4..).unwrap_or("").trim().to_string();
        if !text.is_empty() {
            lines.push(text);
        }

        let sep = trimmed.as_bytes().get(3).copied().unwrap_or(b' ');
        if sep == b' ' {
            return Ok((code, lines.join(" | ")));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

    async fn mock_smtp_server(
        server_stream: tokio::io::DuplexStream,
        rcpt_reply: &'static str,
    ) -> Vec<String> {
        let (read_half, mut writer) = tokio::io::split(server_stream);
        let mut reader = BufReader::new(read_half);
        let mut seen_commands = Vec::new();

        writer
            .write_all(b"220 mx.example.test ESMTP\r\n")
            .await
            .unwrap();
        writer.flush().await.unwrap();

        loop {
            let mut line = String::new();
            let n = reader.read_line(&mut line).await.unwrap();
            if n == 0 {
                break;
            }
            let cmd = line.trim().to_string();
            seen_commands.push(cmd.clone());

            if cmd.starts_with("EHLO") {
                writer
                    .write_all(b"250-mx.example.test\r\n250 PIPELINING\r\n")
                    .await
                    .unwrap();
            } else if cmd.starts_with("MAIL FROM:") {
                writer.write_all(b"250 2.1.0 OK\r\n").await.unwrap();
            } else if cmd.starts_with("RCPT TO:") {
                writer.write_all(rcpt_reply.as_bytes()).await.unwrap();
            } else if cmd == "QUIT" {
                let _ = writer.write_all(b"221 Bye\r\n").await;
                let _ = writer.flush().await;
                break;
            }
            writer.flush().await.unwrap();
        }

        seen_commands
    }

    #[tokio::test]
    async fn classifies_250_accepted_and_never_sends_data() {
        let (client, server) = tokio::io::duplex(2048);
        let server_task =
            tokio::spawn(async move { mock_smtp_server(server, "250 2.1.5 OK\r\n").await });

        let outcome = run_smtp_session(
            client,
            "mx.example.test",
            "rahul@example.test",
            &SmtpConfig::default(),
        )
        .await;
        let cmds = server_task.await.unwrap();

        assert_eq!(outcome.status, SmtpStatus::Accepted);
        assert_eq!(outcome.code, Some(250));
        assert!(cmds.iter().all(|c| !c.starts_with("DATA")));
        assert_eq!(cmds.last().map(String::as_str), Some("QUIT"));
    }

    #[tokio::test]
    async fn classifies_550_as_rejected() {
        let (client, server) = tokio::io::duplex(2048);
        let server_task =
            tokio::spawn(
                async move { mock_smtp_server(server, "550 5.1.1 User unknown\r\n").await },
            );

        let outcome = run_smtp_session(
            client,
            "mx.example.test",
            "missing@example.test",
            &SmtpConfig::default(),
        )
        .await;
        server_task.await.unwrap();

        assert_eq!(outcome.status, SmtpStatus::Rejected);
        assert_eq!(outcome.code, Some(550));
    }

    #[tokio::test]
    async fn classifies_4xx_greylisting_as_unknown() {
        let (client, server) = tokio::io::duplex(2048);
        let server_task =
            tokio::spawn(
                async move { mock_smtp_server(server, "450 4.2.0 Try again later\r\n").await },
            );

        let outcome = run_smtp_session(
            client,
            "mx.example.test",
            "grey@example.test",
            &SmtpConfig::default(),
        )
        .await;
        server_task.await.unwrap();

        assert_eq!(outcome.status, SmtpStatus::Unknown);
        assert_eq!(outcome.code, Some(450));
    }

    #[tokio::test]
    async fn classifies_dropped_connection_as_unreachable() {
        let (client, server) = tokio::io::duplex(2048);
        drop(server);

        let outcome = run_smtp_session(
            client,
            "mx.example.test",
            "down@example.test",
            &SmtpConfig::default(),
        )
        .await;

        assert_eq!(outcome.status, SmtpStatus::Unreachable);
        assert_eq!(outcome.code, None);
    }

    struct ScriptedSmtpProbe {
        responses: std::collections::HashMap<(String, String), SmtpProbeOutcome>,
        fallback_by_host: std::collections::HashMap<String, SmtpProbeOutcome>,
    }

    impl SmtpProbe for ScriptedSmtpProbe {
        fn probe_rcpt<'a>(
            &'a self,
            mx_host: &'a str,
            email: &'a str,
        ) -> BoxFuture<'a, SmtpProbeOutcome> {
            Box::pin(async move {
                if let Some(exact) = self
                    .responses
                    .get(&(mx_host.to_string(), email.to_string()))
                {
                    return exact.clone();
                }
                if let Some(host_resp) = self.fallback_by_host.get(mx_host) {
                    return host_resp.clone();
                }
                SmtpProbeOutcome {
                    status: SmtpStatus::Unreachable,
                    mx_host: Some(mx_host.to_string()),
                    code: None,
                    detail: Some("Connection refused".to_string()),
                }
            })
        }
    }

    #[tokio::test]
    async fn detects_catch_all_when_nonsense_address_is_accepted() {
        let mut probe = ScriptedSmtpProbe {
            responses: std::collections::HashMap::new(),
            fallback_by_host: std::collections::HashMap::new(),
        };
        probe.fallback_by_host.insert(
            "mx1.example.com".to_string(),
            SmtpProbeOutcome {
                status: SmtpStatus::Accepted,
                mx_host: Some("mx1.example.com".to_string()),
                code: Some(250),
                detail: Some("2.1.5 OK".to_string()),
            },
        );

        let check = detect_catch_all(&probe, &["mx1.example.com".to_string()], "example.com").await;
        assert!(check.catch_all);
        assert!(!check.port_25_blocked);
        assert!(check.probe_email.ends_with("@example.com"));
    }

    #[tokio::test]
    async fn detects_port_25_blocked_when_all_mx_unreachable() {
        let probe = ScriptedSmtpProbe {
            responses: std::collections::HashMap::new(),
            fallback_by_host: std::collections::HashMap::new(),
        };
        let hosts = vec!["mx1.example.com".to_string(), "mx2.example.com".to_string()];

        let check = detect_catch_all(&probe, &hosts, "example.com").await;
        assert!(!check.catch_all);
        assert!(check.port_25_blocked);
        assert_eq!(check.outcome.status, SmtpStatus::Unreachable);
    }

    #[tokio::test]
    async fn falls_back_to_secondary_mx_if_primary_is_unreachable() {
        let mut probe = ScriptedSmtpProbe {
            responses: std::collections::HashMap::new(),
            fallback_by_host: std::collections::HashMap::new(),
        };
        probe.fallback_by_host.insert(
            "mx2.example.com".to_string(),
            SmtpProbeOutcome {
                status: SmtpStatus::Rejected,
                mx_host: Some("mx2.example.com".to_string()),
                code: Some(550),
                detail: Some("5.1.1 No such user".to_string()),
            },
        );

        let hosts = vec!["mx1.example.com".to_string(), "mx2.example.com".to_string()];
        let check = detect_catch_all(&probe, &hosts, "example.com").await;
        assert!(!check.catch_all);
        assert!(!check.port_25_blocked);
        assert_eq!(check.outcome.status, SmtpStatus::Rejected);
    }

    struct ConcurrencyTrackingProbe {
        delay: Duration,
        in_flight: std::sync::atomic::AtomicUsize,
        max_observed: std::sync::atomic::AtomicUsize,
    }

    impl SmtpProbe for ConcurrencyTrackingProbe {
        fn probe_rcpt<'a>(
            &'a self,
            mx_host: &'a str,
            _email: &'a str,
        ) -> BoxFuture<'a, SmtpProbeOutcome> {
            Box::pin(async move {
                let active = self
                    .in_flight
                    .fetch_add(1, std::sync::atomic::Ordering::SeqCst)
                    + 1;
                self.max_observed
                    .fetch_max(active, std::sync::atomic::Ordering::SeqCst);
                tokio::time::sleep(self.delay).await;
                self.in_flight
                    .fetch_sub(1, std::sync::atomic::Ordering::SeqCst);
                SmtpProbeOutcome {
                    status: SmtpStatus::Accepted,
                    mx_host: Some(mx_host.to_string()),
                    code: Some(250),
                    detail: None,
                }
            })
        }
    }

    #[tokio::test]
    async fn enforces_per_domain_rate_limit_and_global_concurrency_cap() {
        let tracker = Arc::new(ConcurrencyTrackingProbe {
            delay: Duration::from_millis(30),
            in_flight: std::sync::atomic::AtomicUsize::new(0),
            max_observed: std::sync::atomic::AtomicUsize::new(0),
        });
        let limited = Arc::new(RateLimitedSmtpProbe::with_limits(
            tracker.clone(),
            2,
            Duration::from_millis(60),
        ));

        // Same-domain sequential pacing check
        let start = Instant::now();
        let _ = limited.probe_rcpt("mx.alpha.test", "one@alpha.test").await;
        let _ = limited.probe_rcpt("mx.alpha.test", "two@alpha.test").await;
        assert!(start.elapsed() >= Duration::from_millis(55));

        // Multi-domain global concurrency cap <= 2
        let mut tasks = Vec::new();
        for i in 0..6 {
            let p = limited.clone();
            tasks.push(tokio::spawn(async move {
                let email = format!("user@domain{i}.test");
                p.probe_rcpt("mx.test", &email).await
            }));
        }
        for t in tasks {
            t.await.unwrap();
        }
        assert!(
            tracker
                .max_observed
                .load(std::sync::atomic::Ordering::SeqCst)
                <= 2
        );
    }
}
