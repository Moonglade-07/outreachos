//! Trait-abstracted SMTP RCPT probe (never sending DATA).

use crate::dns::BoxFuture;
use serde::{Deserialize, Serialize};
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::net::TcpStream;

pub const SMTP_TIMEOUT: Duration = Duration::from_secs(6);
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
}
