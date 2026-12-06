//! Cached DNS MX lookup with RFC 5321 A-record fallback.

use crate::patterns::normalise_domain;
use hickory_resolver::config::{NameServerConfig, ResolverConfig, ResolverOpts};
use hickory_resolver::system_conf::read_system_conf;
use hickory_resolver::TokioAsyncResolver;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::future::Future;
use std::net::IpAddr;
use std::pin::Pin;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::{Mutex, RwLock};

pub const DNS_TIMEOUT: Duration = Duration::from_secs(5);
const DEFAULT_CACHE_TTL: Duration = Duration::from_secs(300);

pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MxStatus {
    Valid,
    NoMxAFallback,
    InvalidDomain,
}

impl MxStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            MxStatus::Valid => "valid",
            MxStatus::NoMxAFallback => "no_mx_a_fallback",
            MxStatus::InvalidDomain => "invalid_domain",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DnsLookupResult {
    pub domain: String,
    pub status: MxStatus,
    pub mx_hosts: Vec<String>,
    pub from_cache: bool,
    pub note: Option<String>,
}

#[derive(Debug, Clone)]
pub enum RawDnsOutcome {
    MxRecords(Vec<(u16, String)>),
    NoMx,
    LookupError(String),
}

#[derive(Debug, Clone)]
pub enum RawARecordOutcome {
    HasA,
    NoA,
    LookupError(String),
}

pub trait DnsBackend: Send + Sync {
    fn lookup_mx<'a>(&'a self, domain: &'a str) -> BoxFuture<'a, RawDnsOutcome>;
    fn lookup_a<'a>(&'a self, domain: &'a str) -> BoxFuture<'a, RawARecordOutcome>;
}

pub struct HickoryDnsBackend {
    resolver: TokioAsyncResolver,
}

fn is_routable_nameserver(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => !v4.is_unspecified() && !v4.is_link_local(),
        IpAddr::V6(v6) => {
            let first = v6.segments()[0];
            let is_site_local_fec0 = (first & 0xffc0) == 0xfec0;
            let is_link_local = (first & 0xffc0) == 0xfe80;
            !v6.is_unspecified() && !is_site_local_fec0 && !is_link_local
        }
    }
}

impl HickoryDnsBackend {
    pub fn new() -> Self {
        let mut opts = ResolverOpts::default();
        opts.timeout = Duration::from_secs(2);
        opts.attempts = 2;
        opts.num_concurrent_reqs = 2;

        let config = match read_system_conf() {
            Ok((sys_cfg, sys_opts)) => {
                opts.rotate = sys_opts.rotate;
                let mut filtered: Vec<NameServerConfig> = sys_cfg
                    .name_servers()
                    .iter()
                    .filter(|ns| is_routable_nameserver(ns.socket_addr.ip()))
                    .cloned()
                    .collect();
                // Prefer IPv4 resolvers first when available for reliable Windows lookup latency.
                filtered.sort_by_key(|ns| u8::from(ns.socket_addr.ip().is_ipv6()));

                if filtered.is_empty() {
                    ResolverConfig::default()
                } else {
                    for backup in ResolverConfig::default().name_servers() {
                        if !filtered
                            .iter()
                            .any(|existing| existing.socket_addr == backup.socket_addr)
                        {
                            filtered.push(backup.clone());
                        }
                    }
                    ResolverConfig::from_parts(
                        sys_cfg.domain().cloned(),
                        sys_cfg.search().to_vec(),
                        filtered,
                    )
                }
            }
            Err(_) => ResolverConfig::default(),
        };

        let resolver = TokioAsyncResolver::tokio(config, opts);

        Self { resolver }
    }
}

impl DnsBackend for HickoryDnsBackend {
    fn lookup_mx<'a>(&'a self, domain: &'a str) -> BoxFuture<'a, RawDnsOutcome> {
        Box::pin(async move {
            let fqdn = format!("{domain}.");
            match self.resolver.mx_lookup(fqdn).await {
                Ok(lookup) => {
                    let records: Vec<(u16, String)> = lookup
                        .iter()
                        .map(|mx| (mx.preference(), mx.exchange().to_utf8()))
                        .collect();
                    if records.is_empty() {
                        RawDnsOutcome::NoMx
                    } else {
                        RawDnsOutcome::MxRecords(records)
                    }
                }
                Err(err) => {
                    let msg = err.to_string();
                    if msg.contains("no record") || msg.contains("NXDomain") {
                        RawDnsOutcome::NoMx
                    } else {
                        RawDnsOutcome::LookupError(msg)
                    }
                }
            }
        })
    }

    fn lookup_a<'a>(&'a self, domain: &'a str) -> BoxFuture<'a, RawARecordOutcome> {
        Box::pin(async move {
            let fqdn = format!("{domain}.");
            match self.resolver.ipv4_lookup(fqdn).await {
                Ok(lookup) => {
                    if lookup.iter().next().is_some() {
                        RawARecordOutcome::HasA
                    } else {
                        RawARecordOutcome::NoA
                    }
                }
                Err(err) => {
                    let msg = err.to_string();
                    if msg.contains("no record") || msg.contains("NXDomain") {
                        RawARecordOutcome::NoA
                    } else {
                        RawARecordOutcome::LookupError(msg)
                    }
                }
            }
        })
    }
}

#[derive(Debug, Clone)]
struct CacheEntry {
    result: DnsLookupResult,
    inserted_at: Instant,
}

pub struct DnsResolver {
    backend: Arc<dyn DnsBackend>,
    cache: RwLock<HashMap<String, CacheEntry>>,
    in_flight: Mutex<HashMap<String, Arc<Mutex<()>>>>,
    ttl: Duration,
    timeout: Duration,
}

impl DnsResolver {
    pub fn new() -> Self {
        Self::with_backend(Arc::new(HickoryDnsBackend::new()))
    }

    pub fn with_backend(backend: Arc<dyn DnsBackend>) -> Self {
        Self {
            backend,
            cache: RwLock::new(HashMap::new()),
            in_flight: Mutex::new(HashMap::new()),
            ttl: DEFAULT_CACHE_TTL,
            timeout: DNS_TIMEOUT,
        }
    }

    #[cfg(test)]
    pub fn with_backend_and_timeout(backend: Arc<dyn DnsBackend>, timeout: Duration) -> Self {
        Self {
            backend,
            cache: RwLock::new(HashMap::new()),
            in_flight: Mutex::new(HashMap::new()),
            ttl: DEFAULT_CACHE_TTL,
            timeout,
        }
    }

    async fn domain_lock(&self, domain: &str) -> Arc<Mutex<()>> {
        let mut guard = self.in_flight.lock().await;
        guard
            .entry(domain.to_string())
            .or_insert_with(|| Arc::new(Mutex::new(())))
            .clone()
    }

    pub async fn resolve(&self, raw_domain: &str) -> DnsLookupResult {
        let domain = normalise_domain(raw_domain);
        if domain.is_empty() || !domain.contains('.') {
            return DnsLookupResult {
                domain,
                status: MxStatus::InvalidDomain,
                mx_hosts: Vec::new(),
                from_cache: false,
                note: Some("Domain is empty or malformed".to_string()),
            };
        }

        {
            let guard = self.cache.read().await;
            if let Some(entry) = guard.get(&domain) {
                if entry.inserted_at.elapsed() < self.ttl {
                    let mut cached = entry.result.clone();
                    cached.from_cache = true;
                    return cached;
                }
            }
        }

        // Single-flight lock prevents duplicate cold DNS queries for the same domain.
        let lock = self.domain_lock(&domain).await;
        let _flight_guard = lock.lock().await;

        {
            let guard = self.cache.read().await;
            if let Some(entry) = guard.get(&domain) {
                if entry.inserted_at.elapsed() < self.ttl {
                    let mut cached = entry.result.clone();
                    cached.from_cache = true;
                    return cached;
                }
            }
        }

        let (fresh, cacheable) =
            match tokio::time::timeout(self.timeout, self.resolve_uncached(&domain)).await {
                Ok((res, should_cache)) => (res, should_cache),
                Err(_) => (
                    DnsLookupResult {
                        domain: domain.clone(),
                        status: MxStatus::InvalidDomain,
                        mx_hosts: Vec::new(),
                        from_cache: false,
                        note: Some(format!(
                            "DNS lookup timed out after {}s",
                            self.timeout.as_secs()
                        )),
                    },
                    false,
                ),
            };

        if cacheable {
            let mut guard = self.cache.write().await;
            guard.insert(
                domain,
                CacheEntry {
                    result: fresh.clone(),
                    inserted_at: Instant::now(),
                },
            );
        }
        fresh
    }

    async fn resolve_uncached(&self, domain: &str) -> (DnsLookupResult, bool) {
        match self.backend.lookup_mx(domain).await {
            RawDnsOutcome::MxRecords(mut records) => {
                records.sort_by_key(|(pref, _)| *pref);
                let mut mx_hosts = Vec::new();
                let mut saw_null_mx = false;

                for (_, raw_host) in records {
                    let host = raw_host.trim().trim_end_matches('.').to_lowercase();
                    if host.is_empty() {
                        saw_null_mx = true;
                        continue;
                    }
                    if !mx_hosts.contains(&host) {
                        mx_hosts.push(host);
                    }
                }

                if mx_hosts.is_empty() {
                    let note = if saw_null_mx {
                        "Domain advertises RFC 7505 null MX (does not accept mail)"
                    } else {
                        "No usable MX hosts returned"
                    };
                    return (
                        DnsLookupResult {
                            domain: domain.to_string(),
                            status: MxStatus::InvalidDomain,
                            mx_hosts,
                            from_cache: false,
                            note: Some(note.to_string()),
                        },
                        true,
                    );
                }

                (
                    DnsLookupResult {
                        domain: domain.to_string(),
                        status: MxStatus::Valid,
                        mx_hosts,
                        from_cache: false,
                        note: None,
                    },
                    true,
                )
            }
            RawDnsOutcome::NoMx => self.a_record_fallback(domain, None).await,
            RawDnsOutcome::LookupError(err) => self.a_record_fallback(domain, Some(err)).await,
        }
    }

    async fn a_record_fallback(
        &self,
        domain: &str,
        mx_err: Option<String>,
    ) -> (DnsLookupResult, bool) {
        match self.backend.lookup_a(domain).await {
            RawARecordOutcome::HasA => (
                DnsLookupResult {
                    domain: domain.to_string(),
                    status: MxStatus::NoMxAFallback,
                    mx_hosts: vec![domain.to_string()],
                    from_cache: false,
                    note: Some("No MX record; falling back to A record per RFC 5321".to_string()),
                },
                true,
            ),
            RawARecordOutcome::NoA => (
                DnsLookupResult {
                    domain: domain.to_string(),
                    status: MxStatus::InvalidDomain,
                    mx_hosts: Vec::new(),
                    from_cache: false,
                    note: Some("No MX or A record found".to_string()),
                },
                mx_err.is_none(),
            ),
            RawARecordOutcome::LookupError(a_err) => (
                DnsLookupResult {
                    domain: domain.to_string(),
                    status: MxStatus::InvalidDomain,
                    mx_hosts: Vec::new(),
                    from_cache: false,
                    note: Some(match mx_err {
                        Some(m) => format!("DNS lookup failed (MX: {m}; A: {a_err})"),
                        None => format!("A-record fallback lookup failed: {a_err}"),
                    }),
                },
                false,
            ),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    struct MockDns {
        mx: RawDnsOutcome,
        a: RawARecordOutcome,
        delay: Duration,
        calls: AtomicUsize,
    }

    impl MockDns {
        fn new(mx: RawDnsOutcome, a: RawARecordOutcome) -> Self {
            Self {
                mx,
                a,
                delay: Duration::ZERO,
                calls: AtomicUsize::new(0),
            }
        }
    }

    impl DnsBackend for MockDns {
        fn lookup_mx<'a>(&'a self, _domain: &'a str) -> BoxFuture<'a, RawDnsOutcome> {
            Box::pin(async move {
                self.calls.fetch_add(1, Ordering::SeqCst);
                if !self.delay.is_zero() {
                    tokio::time::sleep(self.delay).await;
                }
                self.mx.clone()
            })
        }

        fn lookup_a<'a>(&'a self, _domain: &'a str) -> BoxFuture<'a, RawARecordOutcome> {
            Box::pin(async move { self.a.clone() })
        }
    }

    #[tokio::test]
    async fn sorts_mx_hosts_and_serves_subsequent_calls_from_cache() {
        let backend = Arc::new(MockDns::new(
            RawDnsOutcome::MxRecords(vec![
                (20, "alt2.aspmx.l.google.com.".to_string()),
                (1, "aspmx.l.google.com.".to_string()),
                (10, "alt1.aspmx.l.google.com.".to_string()),
            ]),
            RawARecordOutcome::NoA,
        ));
        let resolver = DnsResolver::with_backend(backend.clone());

        let first = resolver.resolve("https://www.Composio.dev").await;
        assert_eq!(first.status, MxStatus::Valid);
        assert!(!first.from_cache);
        assert_eq!(
            first.mx_hosts,
            vec![
                "aspmx.l.google.com",
                "alt1.aspmx.l.google.com",
                "alt2.aspmx.l.google.com"
            ]
        );

        let second = resolver.resolve("composio.dev").await;
        assert!(second.from_cache);
        assert_eq!(second.mx_hosts, first.mx_hosts);
        assert_eq!(backend.calls.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn falls_back_to_a_record_per_rfc_5321() {
        let backend = Arc::new(MockDns::new(RawDnsOutcome::NoMx, RawARecordOutcome::HasA));
        let resolver = DnsResolver::with_backend(backend);

        let res = resolver.resolve("example.org").await;
        assert_eq!(res.status, MxStatus::NoMxAFallback);
        assert_eq!(res.mx_hosts, vec!["example.org"]);
    }

    #[tokio::test]
    async fn marks_missing_mx_and_a_as_invalid_domain() {
        let backend = Arc::new(MockDns::new(RawDnsOutcome::NoMx, RawARecordOutcome::NoA));
        let resolver = DnsResolver::with_backend(backend);

        let res = resolver.resolve("nonexistent.invalid").await;
        assert_eq!(res.status, MxStatus::InvalidDomain);
        assert!(res.mx_hosts.is_empty());
    }

    #[tokio::test]
    async fn rejects_null_mx_per_rfc_7505() {
        let backend = Arc::new(MockDns::new(
            RawDnsOutcome::MxRecords(vec![(0, ".".to_string())]),
            RawARecordOutcome::HasA,
        ));
        let resolver = DnsResolver::with_backend(backend);

        let res = resolver.resolve("parked.example").await;
        assert_eq!(res.status, MxStatus::InvalidDomain);
    }

    #[tokio::test]
    async fn returns_invalid_domain_on_timeout() {
        let mut mock = MockDns::new(RawDnsOutcome::NoMx, RawARecordOutcome::HasA);
        mock.delay = Duration::from_millis(100);
        let resolver =
            DnsResolver::with_backend_and_timeout(Arc::new(mock), Duration::from_millis(15));

        let res = resolver.resolve("slow.example").await;
        assert_eq!(res.status, MxStatus::InvalidDomain);
        assert!(res.note.unwrap_or_default().contains("timed out"));
    }

    #[test]
    fn filters_windows_site_local_fec0_nameservers() {
        assert!(!is_routable_nameserver(
            "fec0:0:0:ffff::1".parse::<IpAddr>().unwrap()
        ));
        assert!(!is_routable_nameserver(
            "fe80::1".parse::<IpAddr>().unwrap()
        ));
        assert!(is_routable_nameserver(
            "10.68.130.37".parse::<IpAddr>().unwrap()
        ));
        assert!(is_routable_nameserver("8.8.8.8".parse::<IpAddr>().unwrap()));
    }
}
