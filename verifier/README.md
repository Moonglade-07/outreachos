# OutreachOS Email Verifier (`verifier`)

Standalone Rust service and CLI for generating candidate founder emails, checking DNS MX records, running SMTP `RCPT TO` probes (never sending `DATA`), and scoring email confidence from `0` to `100`.

## How It Works

1. **Pattern Generation (`src/patterns.rs`)**: Normalises `first` and `last` names (lowercases, folds accents, strips punctuation, handles missing last names) and generates up to 9 common startup patterns (`first.last@`, `first@`, `f.last@`, `firstlast@`, `flast@`, `first_last@`, `firstl@`, `last@`, `last.first@`) ordered by prior likelihood.
2. **Cached DNS MX Lookup (`src/dns.rs`)**: Uses `hickory-resolver` with an in-memory TTL cache and a `5s` timeout. Missing MX falls back to `A` record per RFC 5321 (`no_mx_a_fallback`); no MX/A or RFC 7505 null MX (`.`) returns `invalid_domain`.
3. **Catch-All & Port-25-Blocked Detection (`src/smtp.rs`)**: Probes a random nonexistent local-part at the target domain over TCP port `25` (`6s` timeout, `EHLO` -> `MAIL FROM` -> `RCPT TO` -> `QUIT`, never `DATA`). If accepted, the domain is flagged `catch_all`. If all MX hosts time out or refuse, `smtp` is marked `unreachable` and scoring falls back to MX + pattern prior.
4. **Rate Limiting (`src/smtp.rs`)**: Enforces at most `1` probe per second per domain and a global concurrency semaphore (default `8`, configurable via `VERIFIER_MAX_CONCURRENCY`).
5. **Confidence Scoring (`src/score.rs`)**: Combines pattern prior, MX status, SMTP outcome, and catch-all penalty into `{ score, pattern_prior, mx, smtp, catch_all, notes[] }`. Scores are strictly capped at `60` whenever `catch_all` is `true` or `smtp` is `unreachable`.

## How to Run

### CLI

```bash
# Find and rank email candidates for one person
cargo run -- find --first Rahul --last Sharma --domain acme.com

# Batch verify a CSV (supports founders.csv or first,last,domain headers)
cargo run -- batch --csv ../data/founders.csv --out report.csv
```

### HTTP Server

Binds to `127.0.0.1` by default and reads the port from `VERIFIER_PORT` (default `8080`):

```bash
VERIFIER_PORT=8080 cargo run -- serve
```

Endpoints:
- `GET /health` -> `{ "status": "ok", "service": "verifier" }`
- `POST /find` with `{ "first": "...", "last": "...", "domain": "..." }` -> ranked candidates with `score` and breakdown
- `POST /verify` with `{ "email": "..." }` -> single-address score and breakdown

Optional environment variables:
- `VERIFIER_PORT`: HTTP listen port (default `8080`)
- `VERIFIER_EHLO_HOST`: Hostname sent in `EHLO` (default `localhost`)
- `VERIFIER_MAIL_FROM`: Envelope sender sent in `MAIL FROM` (default `verify@localhost`)
- `VERIFIER_MAX_CONCURRENCY`: Max concurrent SMTP probes (default `8`)

## The Port-25 Caveat

Residential ISPs, corporate networks, and most default cloud VMs (AWS, GCP, Azure, DigitalOcean) block outbound TCP port `25` to prevent spam. When port `25` is blocked:
- All MX probe attempts time out or fail connection immediately (`smtp: "unreachable"`).
- `verifier` automatically detects this and falls back to **DNS MX validity + pattern prior** only, capping every score at `60` so uncertain guesses are never presented as verified mailboxes.

## Cost per 1,000 Founders

| Approach | Estimated Cost per 1,000 Founders | Notes |
| --- | --- | --- |
| Self-hosted `verifier` | **~$0** (compute + bandwidth only) | Free open-source binary; runs locally or on a minimal VPS |
| Paid Finder / Verifier API A | _[Placeholder: fill in price per 1k credits]_ | _e.g. Hunter / Apollo / Prospeo comparison_ |
| Paid Verifier API B | _[Placeholder: fill in price per 1k checks]_ | _e.g. NeverBounce / ZeroBounce comparison_ |

## Honest Limitations

- **Catch-all domains**: Domains configured to accept `RCPT TO` for every local-part prevent SMTP-level differentiation; scores are capped at `60`.
- **Greylisting**: Mail servers returning `4xx` (`450`/`451`) on first contact defer unknown senders, yielding `smtp: "unknown"` instead of a definitive pass/fail.
- **Google Workspace & Microsoft 365**: Large hosted suites frequently accept-all during `RCPT TO`, reject/tarpit unauthenticated residential IPs, or defer validation until after `DATA` (which `verifier` never sends).
- **IP reputation & rDNS**: Probing from a dynamic residential IP without matching `PTR` (reverse DNS) or SPF alignment can trigger `421`/`550` policy rejections unrelated to whether the mailbox exists.
- **No mailbox-delivery guarantee**: Because `verifier` never sends `DATA` or real mail, mailbox-full conditions, alias forwarding rules, and post-`DATA` content filters cannot be observed.
