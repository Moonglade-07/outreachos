//! Confidence scoring combining pattern prior, DNS MX, SMTP status, and catch-all penalty.

use crate::dns::{DnsLookupResult, DnsResolver, MxStatus};
use crate::patterns::{generate_candidates, normalise_domain, EmailCandidate};
use crate::smtp::{detect_catch_all, probe_across_mx, SmtpProbe, SmtpStatus};
use serde::{Deserialize, Serialize};

pub const MAX_UNCERTAIN_SCORE: u8 = 60;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ConfidenceBreakdown {
    pub score: u8,
    pub pattern_prior: f64,
    pub mx: MxStatus,
    pub smtp: SmtpStatus,
    pub catch_all: bool,
    pub notes: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CandidateScore {
    pub email: String,
    pub pattern: String,
    #[serde(flatten)]
    pub breakdown: ConfidenceBreakdown,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct FindResponse {
    pub first: String,
    pub last: String,
    pub domain: String,
    pub mx: MxStatus,
    pub mx_hosts: Vec<String>,
    pub catch_all: bool,
    pub port_25_blocked: bool,
    pub candidates: Vec<CandidateScore>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct VerifyResponse {
    pub email: String,
    pub domain: String,
    #[serde(flatten)]
    pub breakdown: ConfidenceBreakdown,
}

pub fn score_candidate(
    pattern_prior: f64,
    mx_status: MxStatus,
    smtp_status: SmtpStatus,
    catch_all: bool,
    extra_notes: Vec<String>,
) -> ConfidenceBreakdown {
    let mut notes = extra_notes;

    if mx_status == MxStatus::InvalidDomain {
        notes.push("Domain has no valid MX or A record".to_string());
        return ConfidenceBreakdown {
            score: 0,
            pattern_prior,
            mx: mx_status,
            smtp: smtp_status,
            catch_all,
            notes,
        };
    }

    let mx_points: i32 = match mx_status {
        MxStatus::Valid => 25,
        MxStatus::NoMxAFallback => {
            notes.push("Using RFC 5321 A-record fallback (no MX record)".to_string());
            15
        }
        MxStatus::InvalidDomain => 0,
    };

    // Scale pattern prior (0.01..=0.35) into 0..=25 points.
    let prior_points: i32 = ((pattern_prior / 0.35) * 25.0).round().clamp(0.0, 25.0) as i32;

    let smtp_points: i32 = match smtp_status {
        SmtpStatus::Accepted => 50,
        SmtpStatus::Unknown => {
            notes.push("SMTP returned transient 4xx (possible greylisting)".to_string());
            10
        }
        SmtpStatus::Unreachable => {
            notes.push(
                "SMTP unreachable (port 25 blocked or timed out); scored from MX + pattern prior only"
                    .to_string(),
            );
            10
        }
        SmtpStatus::Rejected => {
            notes.push("SMTP rejected recipient with 5xx".to_string());
            -45
        }
    };

    let catch_all_penalty: i32 = if catch_all {
        notes.push("Catch-all domain detected; SMTP acceptance is inconclusive".to_string());
        -40
    } else {
        0
    };

    let mut total =
        (mx_points + prior_points + smtp_points + catch_all_penalty).clamp(0, 100) as u8;

    if catch_all || smtp_status == SmtpStatus::Unreachable {
        total = total.min(MAX_UNCERTAIN_SCORE);
    }

    ConfidenceBreakdown {
        score: total,
        pattern_prior,
        mx: mx_status,
        smtp: smtp_status,
        catch_all,
        notes,
    }
}

pub async fn evaluate_find(
    dns: &DnsResolver,
    smtp_probe: &dyn SmtpProbe,
    first: &str,
    last: &str,
    raw_domain: &str,
) -> FindResponse {
    evaluate_find_with_mode(dns, smtp_probe, first, last, raw_domain, true).await
}

pub async fn evaluate_find_with_mode(
    dns: &DnsResolver,
    smtp_probe: &dyn SmtpProbe,
    first: &str,
    last: &str,
    raw_domain: &str,
    smtp_enabled: bool,
) -> FindResponse {
    let domain = normalise_domain(raw_domain);
    let candidates = generate_candidates(first, last, &domain);
    let dns_result = dns.resolve(&domain).await;

    if dns_result.status == MxStatus::InvalidDomain {
        let scored = score_without_smtp(
            &candidates,
            &dns_result,
            SmtpStatus::Unreachable,
            false,
            None,
        );
        return FindResponse {
            first: first.to_string(),
            last: last.to_string(),
            domain,
            mx: dns_result.status,
            mx_hosts: dns_result.mx_hosts,
            catch_all: false,
            port_25_blocked: false,
            candidates: scored,
        };
    }

    if !smtp_enabled {
        let scored = score_without_smtp(
            &candidates,
            &dns_result,
            SmtpStatus::Unreachable,
            false,
            Some("SMTP probing disabled (pattern_only mode)".to_string()),
        );
        return FindResponse {
            first: first.to_string(),
            last: last.to_string(),
            domain,
            mx: dns_result.status,
            mx_hosts: dns_result.mx_hosts,
            catch_all: false,
            port_25_blocked: false,
            candidates: scored,
        };
    }

    let catch_check = detect_catch_all(smtp_probe, &dns_result.mx_hosts, &domain).await;
    if catch_check.port_25_blocked {
        let scored = score_without_smtp(
            &candidates,
            &dns_result,
            SmtpStatus::Unreachable,
            false,
            None,
        );
        return FindResponse {
            first: first.to_string(),
            last: last.to_string(),
            domain,
            mx: dns_result.status,
            mx_hosts: dns_result.mx_hosts,
            catch_all: false,
            port_25_blocked: true,
            candidates: scored,
        };
    }

    if catch_check.catch_all {
        let scored = score_without_smtp(&candidates, &dns_result, SmtpStatus::Accepted, true, None);
        return FindResponse {
            first: first.to_string(),
            last: last.to_string(),
            domain,
            mx: dns_result.status,
            mx_hosts: dns_result.mx_hosts,
            catch_all: true,
            port_25_blocked: false,
            candidates: scored,
        };
    }

    let mut scored = Vec::with_capacity(candidates.len());
    for candidate in candidates {
        let outcome = probe_across_mx(smtp_probe, &dns_result.mx_hosts, &candidate.email).await;
        let mut notes = Vec::new();
        if let Some(detail) = outcome.detail {
            notes.push(detail);
        }
        let breakdown = score_candidate(
            candidate.prior_weight,
            dns_result.status,
            outcome.status,
            false,
            notes,
        );
        scored.push(CandidateScore {
            email: candidate.email,
            pattern: candidate.pattern,
            breakdown,
        });
    }

    scored.sort_by(|a, b| {
        b.breakdown.score.cmp(&a.breakdown.score).then_with(|| {
            b.breakdown
                .pattern_prior
                .total_cmp(&a.breakdown.pattern_prior)
        })
    });

    FindResponse {
        first: first.to_string(),
        last: last.to_string(),
        domain,
        mx: dns_result.status,
        mx_hosts: dns_result.mx_hosts,
        catch_all: false,
        port_25_blocked: false,
        candidates: scored,
    }
}

pub async fn evaluate_verify(
    dns: &DnsResolver,
    smtp_probe: &dyn SmtpProbe,
    raw_email: &str,
) -> VerifyResponse {
    let email = raw_email.trim().to_lowercase();
    let domain = email
        .split_once('@')
        .map(|(_, d)| normalise_domain(d))
        .unwrap_or_default();

    let dns_result = dns.resolve(&domain).await;
    if dns_result.status == MxStatus::InvalidDomain {
        let mut notes = Vec::new();
        if let Some(note) = dns_result.note {
            notes.push(note);
        }
        return VerifyResponse {
            email,
            domain,
            breakdown: score_candidate(
                0.20,
                MxStatus::InvalidDomain,
                SmtpStatus::Unreachable,
                false,
                notes,
            ),
        };
    }

    let catch_check = detect_catch_all(smtp_probe, &dns_result.mx_hosts, &domain).await;
    let outcome = if catch_check.port_25_blocked || catch_check.catch_all {
        catch_check.outcome
    } else {
        probe_across_mx(smtp_probe, &dns_result.mx_hosts, &email).await
    };

    let mut notes = Vec::new();
    if let Some(detail) = outcome.detail {
        notes.push(detail);
    }

    let breakdown = score_candidate(
        0.20,
        dns_result.status,
        outcome.status,
        catch_check.catch_all,
        notes,
    );

    VerifyResponse {
        email,
        domain,
        breakdown,
    }
}

fn score_without_smtp(
    candidates: &[EmailCandidate],
    dns_result: &DnsLookupResult,
    smtp_status: SmtpStatus,
    catch_all: bool,
    extra_note: Option<String>,
) -> Vec<CandidateScore> {
    candidates
        .iter()
        .map(|c| {
            let mut notes = Vec::new();
            if let Some(ref note) = dns_result.note {
                notes.push(note.clone());
            }
            if let Some(ref note) = extra_note {
                notes.push(note.clone());
            }
            CandidateScore {
                email: c.email.clone(),
                pattern: c.pattern.clone(),
                breakdown: score_candidate(
                    c.prior_weight,
                    dns_result.status,
                    smtp_status,
                    catch_all,
                    notes,
                ),
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dns::{BoxFuture, DnsBackend, RawARecordOutcome, RawDnsOutcome};
    use crate::smtp::SmtpProbeOutcome;
    use std::collections::HashMap;
    use std::sync::Arc;

    struct StaticDns {
        mx: RawDnsOutcome,
        a: RawARecordOutcome,
    }

    impl DnsBackend for StaticDns {
        fn lookup_mx<'a>(&'a self, _domain: &'a str) -> BoxFuture<'a, RawDnsOutcome> {
            Box::pin(async move { self.mx.clone() })
        }

        fn lookup_a<'a>(&'a self, _domain: &'a str) -> BoxFuture<'a, RawARecordOutcome> {
            Box::pin(async move { self.a.clone() })
        }
    }

    struct MockSmtp {
        by_email: HashMap<String, SmtpStatus>,
        default_status: SmtpStatus,
    }

    impl SmtpProbe for MockSmtp {
        fn probe_rcpt<'a>(
            &'a self,
            mx_host: &'a str,
            email: &'a str,
        ) -> BoxFuture<'a, SmtpProbeOutcome> {
            Box::pin(async move {
                let status = self
                    .by_email
                    .get(email)
                    .copied()
                    .unwrap_or(self.default_status);
                let code = match status {
                    SmtpStatus::Accepted => Some(250),
                    SmtpStatus::Rejected => Some(550),
                    SmtpStatus::Unknown => Some(450),
                    SmtpStatus::Unreachable => None,
                };
                SmtpProbeOutcome {
                    status,
                    mx_host: Some(mx_host.to_string()),
                    code,
                    detail: None,
                }
            })
        }
    }

    fn valid_dns() -> DnsResolver {
        DnsResolver::with_backend(Arc::new(StaticDns {
            mx: RawDnsOutcome::MxRecords(vec![(10, "mx.acme.com".to_string())]),
            a: RawARecordOutcome::HasA,
        }))
    }

    #[tokio::test]
    async fn scores_accepted_candidate_highest_when_not_catch_all() {
        let mut by_email = HashMap::new();
        by_email.insert("rahul.sharma@acme.com".to_string(), SmtpStatus::Accepted);
        let probe = MockSmtp {
            by_email,
            default_status: SmtpStatus::Rejected,
        };

        let result = evaluate_find(&valid_dns(), &probe, "Rahul", "Sharma", "acme.com").await;
        assert!(!result.catch_all);
        assert!(!result.port_25_blocked);
        assert_eq!(result.candidates[0].email, "rahul.sharma@acme.com");
        assert_eq!(result.candidates[0].breakdown.score, 100);
        assert_eq!(result.candidates[0].breakdown.smtp, SmtpStatus::Accepted);
        assert_eq!(result.candidates[1].breakdown.smtp, SmtpStatus::Rejected);
        assert!(result.candidates[1].breakdown.score <= 10);
    }

    #[tokio::test]
    async fn scores_rejected_verify_low() {
        let probe = MockSmtp {
            by_email: HashMap::new(),
            default_status: SmtpStatus::Rejected,
        };
        let res = evaluate_verify(&valid_dns(), &probe, "missing@acme.com").await;
        assert_eq!(res.breakdown.smtp, SmtpStatus::Rejected);
        assert!(res.breakdown.score <= 10);
    }

    #[tokio::test]
    async fn scores_greylisted_unknown_moderately() {
        let mut by_email = HashMap::new();
        by_email.insert("rahul@acme.com".to_string(), SmtpStatus::Unknown);
        let probe = MockSmtp {
            by_email,
            default_status: SmtpStatus::Rejected,
        };
        let res = evaluate_verify(&valid_dns(), &probe, "rahul@acme.com").await;
        assert_eq!(res.breakdown.smtp, SmtpStatus::Unknown);
        assert!(res.breakdown.score <= 60);
        assert!(res
            .breakdown
            .notes
            .iter()
            .any(|n| n.contains("greylisting")));
    }

    #[tokio::test]
    async fn caps_score_at_60_when_smtp_unreachable() {
        let probe = MockSmtp {
            by_email: HashMap::new(),
            default_status: SmtpStatus::Unreachable,
        };
        let result = evaluate_find(&valid_dns(), &probe, "Rahul", "Sharma", "acme.com").await;
        assert!(result.port_25_blocked);
        assert!(!result.catch_all);
        for candidate in &result.candidates {
            assert_eq!(candidate.breakdown.smtp, SmtpStatus::Unreachable);
            assert!(candidate.breakdown.score <= 60);
        }
        assert_eq!(result.candidates[0].email, "rahul.sharma@acme.com");
        assert_eq!(result.candidates[0].breakdown.score, 60);
    }

    #[tokio::test]
    async fn caps_score_at_60_when_domain_is_catch_all() {
        let probe = MockSmtp {
            by_email: HashMap::new(),
            default_status: SmtpStatus::Accepted,
        };
        let result = evaluate_find(&valid_dns(), &probe, "Rahul", "Sharma", "acme.com").await;
        assert!(result.catch_all);
        for candidate in &result.candidates {
            assert!(candidate.breakdown.catch_all);
            assert!(candidate.breakdown.score <= 60);
        }
        assert_eq!(result.candidates[0].email, "rahul.sharma@acme.com");
        assert_eq!(result.candidates[0].breakdown.score, 60);
    }

    struct PanicSmtp;
    impl SmtpProbe for PanicSmtp {
        fn probe_rcpt<'a>(
            &'a self,
            _mx_host: &'a str,
            _email: &'a str,
        ) -> BoxFuture<'a, SmtpProbeOutcome> {
            panic!("SMTP probe must not be called in pattern_only mode");
        }
    }

    #[tokio::test]
    async fn skips_smtp_probes_when_smtp_flag_is_false() {
        let probe = PanicSmtp;
        let result =
            evaluate_find_with_mode(&valid_dns(), &probe, "Rahul", "Sharma", "acme.com", false)
                .await;
        assert!(!result.port_25_blocked);
        assert!(!result.catch_all);
        assert_eq!(result.candidates[0].email, "rahul.sharma@acme.com");
        assert_eq!(result.candidates[0].breakdown.score, 60);
        assert!(result.candidates[0]
            .breakdown
            .notes
            .iter()
            .any(|n| n.contains("pattern_only")));
    }
}
