# Methodology Draft

## Approach

I built OutreachOS around one strict rule: never send a cold email to a real founder during development, and never generate a factual claim in a draft unless that fact traces back to something stored in the database. [TODO: personal — rewrite why I wanted an evidence-first outreach workflow as a student applying to startups.]

Instead of connecting an LLM straight to an email sender, I split the application into deterministic steps: extract verifiable background chips from a CV (without storing the CV), score startup founders transparently from shared rules plus a small similarity term, draft short notes where every sentence cites explicit evidence IDs, check those drafts and user edits in TypeScript before test delivery, and track follow-ups cleanly on a Kanban/table board.

## Data sourcing

I started from public startup announcements (Entrepreneur India, Inc42, YourStory, Business Standard, Y Combinator company pages) and verified company domains, leadership roles, and public `/about` pages across all `10` startups (`data/SOURCING.md`), checking `robots.txt` (`Allow: /`) and respecting site terms rather than running automated scrapers.

Every startup was screened against a five-part rubric: institutionally funded or revenue-positive, target team size of `10–200`, hard engineering problem, reachable co-founders, and internship-friendly engineering focus. Running `npm run data:validate` on the final curated CSVs (`data/startups.csv` and `data/founders.csv`) confirms `10` unique startups (`9` in Bengaluru, `1` in Gurugram; `5` Series A, `4` Series B, `1` Seed) and `18` founders with `0` errors and `0` warnings.

Because the rubric excludes teams clearly above `200` employees, I excluded **Sarvam AI** (`~425` employees per Inc42) and **Even Healthcare** (`~300` employees) from `data/startups.csv` and logged them in `data/SOURCING.md` as reach targets only. Where primary sources were silent or conflicting, I refused to guess: `linkedin_url` is blank (`0%`), `education` is populated for `8/18` founders (`44.4%`), `past_companies` for `16/18` (`88.9%`), `skills` for `17/18` (`94.4%`), `bio` for `18/18` (`100%`), `Scapia` and `Eka Care` team sizes remain blank on CSV (noting third-party Scapia estimates of `250–340`), and `Soham Ganatra`'s past companies were trimmed to primary-confirmed `Bureau|Cogno AI`.

## Email-finding method

Founder email candidates are discovered and scored by the standalone Rust service in `verifier/` (`verifier/src/patterns.rs`, `dns.rs`, `smtp.rs`, `score.rs`). Given a first/last name and normalized startup domain, `verifier` strips diacritics and generates up to `9` standard startup formats weighted by empirical prior (`first.last` at `0.35`, `first` at `0.25`, `f.last` at `0.14`, `firstlast` at `0.10`, down to `last.first` at `0.01`).

Next, `verifier` resolves DNS `MX` records (cached in memory with a `5s` timeout, falling back to `A` records per RFC 5321 or returning `invalid_domain` for missing/RFC 7505 null `MX`). When `SMTP` probing is enabled, it tests a random nonexistent address first to catch `catch_all` domains, then runs an `EHLO` -> `MAIL FROM` -> `RCPT TO` -> `QUIT` handshake (`DATA` is never sent, rate-limited to `1` probe/sec per domain and semaphore concurrency `8`). Because my local network (and most cloud VMs) blocks outbound TCP port `25`, `scripts/enrich-emails.ts` defaults to `VERIFIER_SMTP=off` (`pattern_only`), and `verifier/src/score.rs` caps any `unreachable` or `catch_all` result at `MAX_UNCERTAIN_SCORE = 60`, labelling them `pattern_guess` and keeping them masked in the UI (`SHOW_EMAILS=false`). **No emails were ever sent to real founders.**

Estimated cost per `1,000` founders across three verification approaches:

| Approach | Estimated Cost / 1,000 Founders | Assumptions & Notes |
| --- | --- | --- |
| Self-hosted `verifier` on a small VPS | **~$0** incremental (`$5–$6/mo` VPS rent) | Free open-source binary; assuming `~1` domain lookup + sequential `1/sec` probe across `~1,000` checks (~17–30 min on port-25-enabled VPS bandwidth) |
| Paid Email Verification / Finder API | **[TO FILL: check current pricing]** | Commercial per-credit API (`1,000` finder/verify credits); avoids managing port 25 or IP reputation |
| Manual checking | **~33–50 hours of my time** | `[TODO: personal — estimate my realistic minutes per founder]` manually inspecting company team pages, blogs, and syntax guesses |

## Matching and personalisation

Only verified user facts of type `education`, `company`, `skill`, `interest`, and `project` enter scoring (`coursework` and `email_confidence` are excluded cleanly so uniform `60` guesses never distort warm-path order). Every weight in `lib/match-config.ts` is explicit and bounded before normalization (`MAX_RAW_MATCH_SCORE = 115`, normalized to `0–100` and mapped to `MATCH_LABELS`: `Strong >= 35`, `Good >= 20`, `Fair >= 8`, `Low < 8`):

| Signal (`lib/match-config.ts`) | Weight | Cap | Purpose |
| --- | --- | --- | --- |
| `same_college` | `30` | `30` | Canonical institution overlap (e.g., `IITB` -> `IIT Bombay`) |
| `same_past_company` | `25` | `25` | Normalized student vs founder employer overlap |
| `interest_overlap` | `6` / item | `18` | Shared startup/tech interest topics |
| `skill_overlap` | `4` / item | `16` | Case- and alias-normalized tool/language overlap |
| `sector_match` | `7` | `7` | Student interest matches startup sector tag |
| `same_city` | `4` | `4` | Student profile mentions startup city |
| `semantic_similarity_max` | `0–15` | `15` | `Xenova/all-MiniLM-L6-v2` cosine score (`q8`, cached in SQLite `founder_embeddings`) locally, or Jaccard lexical fallback when `SIMILARITY_MODE=lexical` |

Embeddings are intentionally capped at `15` out of `115` raw points so warm-path facts dominate and every displayed reason cites an exact `user_fact_id` and founder/startup evidence string (`lib/evidence.ts`: `u:<id>`, `f:<id>:<field>:<n>`, `s:<id>:<field>`).

Every draft runs through `checkDraft()` in `lib/claim-guard.ts` both server-side after generation and browser-side (`400ms` debounce) as the user edits. It enforces strict rules: every claim sentence must cite existing evidence IDs; neutral sentences (`greeting`, `ask`, `sign-off`) may use only participant names; invented numbers, ungrounded capitalized entities, banned praise superlatives, and fake prior-relationship terms (`mutual friend`, `when we met`) fail validation; greeting sentence `0` must address the founder (never the sender); and side-aware checks prevent `u:` facts and `f:`/`s:` facts from crossing sides (`I`/`my`/`me` sentences require `u:` support, `you`/`your` require `f:`/`s:` support, and shared `"we both"` pairs cannot be phrased as the startup acting alone). In live testing with `qwen2.5:3b`, the guard caught real hallucinations we then promoted to permanent regression tests in `tests/draft.test.ts`: `"I worked at Google"` on Karan Vaidya's profile (`Google` existed only in founder evidence, flagged as `claim attributed to wrong person`), `"Hi Demo Student"` greeting the student instead of the founder, and `"Scapia has a strong background in fintech from Flipkart"` misattributing a shared Flipkart fact.

## Tools and AI used

I used **Antigravity** for iterative coding and **Claude** for architecture planning, prompt scoping, and code review across `117+` atomic commits, alongside **Ollama (`qwen2.5:3b`)** for optional local extraction/drafting and **`Xenova/all-MiniLM-L6-v2`** for local semantic similarity embeddings.

Because AI assistants and 3B models both make subtle mistakes, I verified every piece by reading the core TypeScript and Rust code directly (`lib/match.ts`, `lib/claim-guard.ts`, `lib/extract.ts`, `lib/draft.ts`, `verifier/src/*.rs`), inspecting live outputs across real CVs and all `18` founders, running commands myself (`npm run data:validate`, `npm run db:seed`, `tsc --noEmit`, `npm run lint`, `npm run build`), and writing automated assertions covering `60` Node tests (`npm test`) and `31` Rust verifier tests (`cargo test`). That testing directly uncovered real flaws—such as institution truncation (`"Mesra"` sliced to `"sra"`), false `"Google"` company chips from `"Google BigQuery"`, and 3B attribution slips—before shipping.

## Tech stack and architecture

- **Frontend & API:** Next.js 14 App Router (TypeScript), Tailwind CSS with `:root`/`.dark` tokens, self-hosted Inter font, `unpdf` for in-memory PDF extraction, and `@dnd-kit` lazy-loaded only on `/tracker` via `next/dynamic`.
- **Database:** SQLite via `better-sqlite3` and Drizzle ORM (`drizzle/` migrations), single-file storage configured via `SQLITE_DB_PATH` (`users`, `facts`, `startups`, `founders`, `matches`, `saved_founders`, `drafts`, `outreach`, `founder_embeddings`, `jobs`).
- **Verifier service:** Standalone Rust binary (`axum`, `tokio`, `hickory-resolver`, `clap`) built into `/usr/local/bin/verifier` via multi-stage Docker (`Dockerfile`) and started in background by `scripts/start.sh`.

## Costs

Current operating cost is **$0** across local development and the free hosted demo configuration (`HOSTED_DEMO=true`, `SIMILARITY_MODE=lexical`, `DISABLE_LOCAL_MODEL=true`, `SMTP_MODE=dryrun`, measured Next.js peak working set `111.15 MB` on `next start`).

At multi-user scale, the realistic cost centers would be: (1) a minimal `$5–$10/month` VPS with port `25` unblocked and clean `PTR` for live SMTP probing instead of `VERIFIER_SMTP=off`; (2) `~$0–$20/month` for persistent managed database + hosted container RAM (`1 GB+`) if enabling server-side semantic embeddings for user queries alongside cached founder vectors; and (3) `$0` in external LLM fees if keeping deterministic templates or optional paid API inference billed per generated draft.

## Limitations and trade-offs

Every shortcut and constraint in the MVP—including port `25` blocked (`pattern_guess` at `60`), `10`-startup scope, Scapia/Eka Care missing website headcounts, Sarvam AI and Even Healthcare rubric exclusions, `qwen2.5:3b` CPU speed/accuracy leading to template defaults, lexical similarity in hosted demo, rule-based guard scope, text-only PDF extraction, cookie-only anonymous sessions, and manual reply tracking—is cataloged alongside what I would build next in [LIMITATIONS.md](../LIMITATIONS.md) and [DECISIONS.md](../DECISIONS.md).

## Beyond the product

With a real production budget and team, the concrete technical next steps are clear: deploy the Rust `verifier` on a dedicated VPS with port `25` unblocked and cached catch-all intelligence; connect follow-up reminders (`followup_due_at`) to a webhook calling `n8n` or Make so stale `sent_test` items notify the student automatically; add optional opt-in reply detection only if explicit user-controlled sending replaces `TEST_RECIPIENT` test mode; automate dataset expansion with periodic URL/headcount freshness audits; run A/B structure experiments across email tones while keeping `checkDraft()` as a non-negotiable pre-send gate; and introduce multi-user authentication with shared team notes.

As a founder building this product, [TODO: personal — write a short paragraph in my own voice about what problem Wedge I would focus on first, who I would serve first, and why truthfulness/trust would stay the moat over volume.]
