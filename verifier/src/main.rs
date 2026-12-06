mod dns;
mod patterns;
mod score;
mod server;
mod smtp;

use clap::{Parser, Subcommand};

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
    /// Generate and verify email candidates for a single founder.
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

#[tokio::main]
async fn main() {
    let cli = Cli::parse();
    match cli.command {
        Commands::Find {
            first,
            last,
            domain,
        } => {
            println!("verifier find pending: {first} {last} @ {domain}");
        }
        Commands::Batch { csv, out } => {
            println!("verifier batch pending: {csv} -> {out}");
        }
        Commands::Serve { host, port } => {
            println!("verifier serve pending: {host}:{port}");
        }
    }
}
