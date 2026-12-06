//! Email local-part pattern generation with prior likelihood weights.

use serde::{Deserialize, Serialize};
use std::collections::HashSet;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PatternKind {
    FirstLastDot,
    FirstOnly,
    FirstInitialLastDot,
    FirstLastConcat,
    FirstInitialLastConcat,
    FirstLastUnderscore,
    FirstLastInitial,
    LastOnly,
    LastFirstDot,
}

#[derive(Debug, Clone, Copy)]
pub struct PatternSpec {
    pub kind: PatternKind,
    pub label: &'static str,
    pub prior: f64,
}

/// Ordered prior likelihood weights for founder/startup email formats.
/// `first.last` and `first` have the highest priors.
pub const PATTERN_PRIORS: &[PatternSpec] = &[
    PatternSpec {
        kind: PatternKind::FirstLastDot,
        label: "first.last",
        prior: 0.35,
    },
    PatternSpec {
        kind: PatternKind::FirstOnly,
        label: "first",
        prior: 0.25,
    },
    PatternSpec {
        kind: PatternKind::FirstInitialLastDot,
        label: "f.last",
        prior: 0.14,
    },
    PatternSpec {
        kind: PatternKind::FirstLastConcat,
        label: "firstlast",
        prior: 0.10,
    },
    PatternSpec {
        kind: PatternKind::FirstInitialLastConcat,
        label: "flast",
        prior: 0.06,
    },
    PatternSpec {
        kind: PatternKind::FirstLastUnderscore,
        label: "first_last",
        prior: 0.04,
    },
    PatternSpec {
        kind: PatternKind::FirstLastInitial,
        label: "firstl",
        prior: 0.03,
    },
    PatternSpec {
        kind: PatternKind::LastOnly,
        label: "last",
        prior: 0.02,
    },
    PatternSpec {
        kind: PatternKind::LastFirstDot,
        label: "last.first",
        prior: 0.01,
    },
];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct EmailCandidate {
    pub email: String,
    pub local_part: String,
    pub pattern: String,
    pub prior_weight: f64,
}

fn fold_latin_char(ch: char) -> Option<&'static str> {
    match ch {
        'á' | 'à' | 'â' | 'ä' | 'ã' | 'å' | 'ā' | 'ă' | 'ą' => Some("a"),
        'ç' | 'ć' | 'ĉ' | 'ċ' | 'č' => Some("c"),
        'ď' | 'đ' | 'ḍ' => Some("d"),
        'é' | 'è' | 'ê' | 'ë' | 'ē' | 'ĕ' | 'ė' | 'ę' | 'ě' => Some("e"),
        'ĝ' | 'ğ' | 'ġ' | 'ģ' => Some("g"),
        'ĥ' | 'ħ' => Some("h"),
        'í' | 'ì' | 'î' | 'ï' | 'ĩ' | 'ī' | 'ĭ' | 'į' | 'ı' => Some("i"),
        'ĵ' => Some("j"),
        'ķ' => Some("k"),
        'ĺ' | 'ļ' | 'ľ' | 'ŀ' | 'ł' => Some("l"),
        'ñ' | 'ń' | 'ņ' | 'ň' | 'ṇ' | 'ṅ' => Some("n"),
        'ó' | 'ò' | 'ô' | 'ö' | 'õ' | 'ø' | 'ō' | 'ŏ' | 'ő' => Some("o"),
        'ŕ' | 'ŗ' | 'ř' | 'ṛ' => Some("r"),
        'ś' | 'ŝ' | 'ş' | 'š' | 'ṣ' => Some("s"),
        'ß' => Some("ss"),
        'ţ' | 'ť' | 'ŧ' | 'ṭ' => Some("t"),
        'ú' | 'ù' | 'û' | 'ü' | 'ũ' | 'ū' | 'ŭ' | 'ů' | 'ű' | 'ų' => Some("u"),
        'ŵ' => Some("w"),
        'ý' | 'ÿ' | 'ŷ' => Some("y"),
        'ź' | 'ż' | 'ž' => Some("z"),
        _ => None,
    }
}

/// Normalises a person name token: lowercases, strips accents and punctuation,
/// and returns ASCII alphanumeric characters only.
pub fn normalise_name_part(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.trim().to_lowercase().chars() {
        // Skip combining diacritical marks.
        if ('\u{0300}'..='\u{036F}').contains(&ch) {
            continue;
        }
        if ch.is_ascii_alphanumeric() {
            out.push(ch);
        } else if let Some(folded) = fold_latin_char(ch) {
            out.push_str(folded);
        }
    }
    out
}

/// Normalises a URL or host into a lowercase domain without protocol, `www.`,
/// port, path, query string, or trailing dot.
pub fn normalise_domain(raw: &str) -> String {
    let mut s = raw.trim().to_lowercase();
    if s.is_empty() {
        return String::new();
    }
    if let Some((_, rest)) = s.split_once("://") {
        s = rest.to_string();
    }
    if let Some(rest) = s.strip_prefix("//") {
        s = rest.to_string();
    }
    let host = s
        .split(['/', '?', '#', ':'])
        .next()
        .unwrap_or("")
        .trim_start_matches("www.")
        .trim_end_matches('.');
    host.to_string()
}

fn format_local_part(kind: PatternKind, first: &str, last: &str) -> Option<String> {
    let f = first.chars().next();
    let l = last.chars().next();

    match kind {
        PatternKind::FirstOnly if !first.is_empty() => Some(first.to_string()),
        PatternKind::LastOnly if !last.is_empty() => Some(last.to_string()),
        PatternKind::FirstLastDot if !first.is_empty() && !last.is_empty() => {
            Some(format!("{first}.{last}"))
        }
        PatternKind::FirstLastConcat if !first.is_empty() && !last.is_empty() => {
            Some(format!("{first}{last}"))
        }
        PatternKind::FirstInitialLastDot if !last.is_empty() => f.map(|fc| format!("{fc}.{last}")),
        PatternKind::FirstInitialLastConcat if !last.is_empty() => {
            f.map(|fc| format!("{fc}{last}"))
        }
        PatternKind::FirstLastUnderscore if !first.is_empty() && !last.is_empty() => {
            Some(format!("{first}_{last}"))
        }
        PatternKind::FirstLastInitial if !first.is_empty() => l.map(|lc| format!("{first}{lc}")),
        PatternKind::LastFirstDot if !first.is_empty() && !last.is_empty() => {
            Some(format!("{last}.{first}"))
        }
        _ => None,
    }
}

/// Generates ranked email candidates with prior weights from `PATTERN_PRIORS`.
pub fn generate_candidates(first: &str, last: &str, domain: &str) -> Vec<EmailCandidate> {
    let clean_first = normalise_name_part(first);
    let clean_last = normalise_name_part(last);
    let clean_domain = normalise_domain(domain);

    if clean_domain.is_empty() || (clean_first.is_empty() && clean_last.is_empty()) {
        return Vec::new();
    }

    let mut seen = HashSet::new();
    let mut candidates = Vec::with_capacity(PATTERN_PRIORS.len());

    for spec in PATTERN_PRIORS {
        if let Some(local_part) = format_local_part(spec.kind, &clean_first, &clean_last) {
            let email = format!("{local_part}@{clean_domain}");
            if seen.insert(email.clone()) {
                candidates.push(EmailCandidate {
                    email,
                    local_part,
                    pattern: spec.label.to_string(),
                    prior_weight: spec.prior,
                });
            }
        }
    }

    candidates.sort_by(|a, b| b.prior_weight.total_cmp(&a.prior_weight));
    candidates
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generates_all_nine_patterns_with_top_priors_first() {
        let candidates = generate_candidates("Rahul", "Sharma", "acme.com");
        assert_eq!(candidates.len(), 9);
        let emails: Vec<&str> = candidates.iter().map(|c| c.email.as_str()).collect();
        assert_eq!(
            emails,
            vec![
                "rahul.sharma@acme.com",
                "rahul@acme.com",
                "r.sharma@acme.com",
                "rahulsharma@acme.com",
                "rsharma@acme.com",
                "rahul_sharma@acme.com",
                "rahuls@acme.com",
                "sharma@acme.com",
                "sharma.rahul@acme.com",
            ]
        );
        assert!(candidates[0].prior_weight > candidates[1].prior_weight);
        assert!(candidates[1].prior_weight > candidates[2].prior_weight);
    }

    #[test]
    fn normalises_accents_punctuation_and_domain() {
        let candidates =
            generate_candidates("Ráhul-K.", "O'Connor", "https://WWW.Example.IN/about");
        assert_eq!(candidates[0].email, "rahulk.oconnor@example.in");
        assert_eq!(candidates[1].email, "rahulk@example.in");
    }

    #[test]
    fn handles_missing_last_name_cleanly() {
        let candidates = generate_candidates("Ranjith", "", "dpdzero.com");
        assert_eq!(candidates.len(), 1);
        assert_eq!(candidates[0].email, "ranjith@dpdzero.com");
        assert_eq!(candidates[0].pattern, "first");
    }

    #[test]
    fn deduplicates_when_first_name_is_single_letter() {
        let candidates = generate_candidates("A", "Balar", "clueso.io");
        let unique: HashSet<&str> = candidates.iter().map(|c| c.email.as_str()).collect();
        assert_eq!(unique.len(), candidates.len());
    }

    #[test]
    fn returns_empty_when_domain_or_names_missing() {
        assert!(generate_candidates("", "", "acme.com").is_empty());
        assert!(generate_candidates("Rahul", "Sharma", "").is_empty());
    }
}
