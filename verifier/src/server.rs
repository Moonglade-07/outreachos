//! Axum HTTP server exposing /find, /verify, and /health.

use crate::dns::DnsResolver;
use crate::score::{evaluate_find_with_mode, evaluate_verify, FindResponse, VerifyResponse};
use crate::smtp::SmtpProbe;
use axum::extract::State;
use axum::http::StatusCode;
use axum::response::IntoResponse;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use std::net::SocketAddr;
use std::sync::Arc;

#[derive(Clone)]
pub struct AppState {
    pub dns: Arc<DnsResolver>,
    pub smtp: Arc<dyn SmtpProbe>,
}

#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct HealthResponse {
    pub status: &'static str,
    pub service: &'static str,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Deserialize)]
pub struct FindRequest {
    pub first: String,
    #[serde(default)]
    pub last: String,
    pub domain: String,
    #[serde(default = "default_true")]
    pub smtp: bool,
}

#[derive(Debug, Deserialize)]
pub struct VerifyRequest {
    pub email: String,
}

#[derive(Debug, Serialize)]
pub struct ErrorResponse {
    pub error: String,
}

pub fn build_router(state: Arc<AppState>) -> Router {
    Router::new()
        .route("/health", get(health_handler))
        .route("/find", post(find_handler))
        .route("/verify", post(verify_handler))
        .with_state(state)
}

pub async fn serve(
    host: &str,
    port: u16,
    state: Arc<AppState>,
) -> Result<(), Box<dyn std::error::Error>> {
    let addr: SocketAddr = format!("{host}:{port}").parse()?;
    let listener = tokio::net::TcpListener::bind(addr).await?;
    println!("verifier listening on http://{addr}");
    axum::serve(listener, build_router(state)).await?;
    Ok(())
}

async fn health_handler() -> Json<HealthResponse> {
    Json(HealthResponse {
        status: "ok",
        service: "verifier",
    })
}

async fn find_handler(
    State(state): State<Arc<AppState>>,
    Json(payload): Json<FindRequest>,
) -> Result<Json<FindResponse>, (StatusCode, Json<ErrorResponse>)> {
    if payload.domain.trim().is_empty()
        || (payload.first.trim().is_empty() && payload.last.trim().is_empty())
    {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(ErrorResponse {
                error: "Both domain and at least first or last name are required".to_string(),
            }),
        ));
    }

    let result = evaluate_find_with_mode(
        &state.dns,
        state.smtp.as_ref(),
        &payload.first,
        &payload.last,
        &payload.domain,
        payload.smtp,
    )
    .await;

    Ok(Json(result))
}

async fn verify_handler(
    State(state): State<Arc<AppState>>,
    Json(payload): Json<VerifyRequest>,
) -> Result<impl IntoResponse, (StatusCode, Json<ErrorResponse>)> {
    let trimmed = payload.email.trim();
    if !trimmed.contains('@') || trimmed.starts_with('@') || trimmed.ends_with('@') {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(ErrorResponse {
                error: "Valid email address is required".to_string(),
            }),
        ));
    }

    let result: VerifyResponse = evaluate_verify(&state.dns, state.smtp.as_ref(), trimmed).await;
    Ok(Json(result))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dns::{BoxFuture, DnsBackend, RawARecordOutcome, RawDnsOutcome};
    use crate::smtp::{SmtpProbeOutcome, SmtpStatus};

    struct OkDns;
    impl DnsBackend for OkDns {
        fn lookup_mx<'a>(&'a self, _domain: &'a str) -> BoxFuture<'a, RawDnsOutcome> {
            Box::pin(async { RawDnsOutcome::MxRecords(vec![(10, "mx.acme.com".to_string())]) })
        }
        fn lookup_a<'a>(&'a self, _domain: &'a str) -> BoxFuture<'a, RawARecordOutcome> {
            Box::pin(async { RawARecordOutcome::HasA })
        }
    }

    struct AcceptSpecificSmtp;
    impl SmtpProbe for AcceptSpecificSmtp {
        fn probe_rcpt<'a>(
            &'a self,
            mx_host: &'a str,
            email: &'a str,
        ) -> BoxFuture<'a, SmtpProbeOutcome> {
            Box::pin(async move {
                let status = if email == "rahul.sharma@acme.com" {
                    SmtpStatus::Accepted
                } else {
                    SmtpStatus::Rejected
                };
                SmtpProbeOutcome {
                    status,
                    mx_host: Some(mx_host.to_string()),
                    code: Some(if status == SmtpStatus::Accepted {
                        250
                    } else {
                        550
                    }),
                    detail: None,
                }
            })
        }
    }

    fn test_state() -> Arc<AppState> {
        Arc::new(AppState {
            dns: Arc::new(DnsResolver::with_backend(Arc::new(OkDns))),
            smtp: Arc::new(AcceptSpecificSmtp),
        })
    }

    #[tokio::test]
    async fn health_endpoint_returns_ok() {
        let Json(body) = health_handler().await;
        assert_eq!(body.status, "ok");
        assert_eq!(body.service, "verifier");
    }

    #[tokio::test]
    async fn find_endpoint_returns_ranked_candidates_with_breakdown() {
        let state = test_state();
        let Json(res) = find_handler(
            State(state),
            Json(FindRequest {
                first: "Rahul".to_string(),
                last: "Sharma".to_string(),
                domain: "acme.com".to_string(),
                smtp: true,
            }),
        )
        .await
        .unwrap();

        assert_eq!(res.candidates[0].email, "rahul.sharma@acme.com");
        assert_eq!(res.candidates[0].breakdown.score, 100);
        assert_eq!(res.candidates[0].breakdown.smtp, SmtpStatus::Accepted);
    }

    #[tokio::test]
    async fn find_endpoint_supports_pattern_only_mode_via_smtp_false() {
        let state = test_state();
        let Json(res) = find_handler(
            State(state),
            Json(FindRequest {
                first: "Rahul".to_string(),
                last: "Sharma".to_string(),
                domain: "acme.com".to_string(),
                smtp: false,
            }),
        )
        .await
        .unwrap();

        assert_eq!(res.candidates[0].email, "rahul.sharma@acme.com");
        assert_eq!(res.candidates[0].breakdown.score, 60);
        assert_eq!(res.candidates[0].breakdown.smtp, SmtpStatus::Unreachable);
    }

    #[tokio::test]
    async fn verify_endpoint_validates_email_and_returns_breakdown() {
        let state = test_state();
        let err = verify_handler(
            State(state.clone()),
            Json(VerifyRequest {
                email: "not-an-email".to_string(),
            }),
        )
        .await;
        assert!(err.is_err());

        let resp = verify_handler(
            State(state),
            Json(VerifyRequest {
                email: "rahul.sharma@acme.com".to_string(),
            }),
        )
        .await;
        assert!(resp.is_ok());
    }
}
