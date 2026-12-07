# Known Limitations & Trade-Offs

Every entry below documents a real limitation in OutreachOS, why it exists today, and what I would change with more time.

1. **Email verification uses local mocks in tests and falls back to pattern guesses on my network**
   - *What doesn't work or was cut:* Outbound TCP port `25` is blocked on my network and on most free cloud VMs, so live SMTP probing could not confirm real founder mailboxes. All founder addresses in the database are `pattern_guess` candidates capped at confidence `60` (`MAX_UNCERTAIN_SCORE` in `verifier/src/score.rs`). The `31` tests in `verifier` validate DNS and SMTP `RCPT TO` logic against mock traits (`DnsBackend`, `SmtpProbe`) and `tokio::io::duplex` streams rather than live remote MX servers.
   - *Why:* Trying to force live SMTP checks on a port-25-blocked network only creates slow `6s` timeouts (`unreachable`), and capping uncertain scores at `60` keeps guesses from looking verified.
   - *What I would do with more time:* Host `verifier` on a small VPS with outbound port `25` unblocked, valid reverse DNS (`PTR`), and cached catch-all detection per domain.

2. **Small curated dataset (`10` startups, `18` founders; `9` of `10` in Bengaluru)**
   - *What doesn't work or was cut:* `data/startups.csv` holds `10` startups (`9` Bengaluru, `1` Gurugram; `5` Series A, `4` Series B, `1` Seed) and `data/founders.csv` holds `18` founders (`npm run data:validate`: `0` errors, `0` warnings).
   - *Why:* Every row, startup URL, founder background, and `robots.txt` check was compiled manually (`data/SOURCING.md`) rather than scraping unverified directories.
   - *What I would do with more time:* Expand startup and founder coverage across Delhi NCR, Mumbai, Hyderabad, and Pune with scheduled URL/domain freshness checks.

3. **Founder field gaps and unverified headcounts**
   - *What doesn't work or was cut:* Across the `18` founders, `education` is filled for `8/18` (`44.4%`), `past_companies` for `16/18` (`88.9%`), `skills` for `17/18` (`94.4%`), `bio` for `18/18` (`100%`), and `linkedin_url` is blank (`0%`). Harish Reddy (`Stable Money`) has blank background fields until primary-confirmed. Company websites for Scapia (`scapia.cards`) and Eka Care (`eka.care`) do not publish employee counts, so `team_size` is left blank in CSV; third-party trackers estimate Scapia at `250–340` employees, which may exceed the `10–200` rubric.
   - *Why:* Intentional no-guessing rule in `data/SOURCING.md` so downstream emails only cite confirmed facts.
   - *What I would do with more time:* Verify missing founder college/company records from primary alumni pages, talks, and official filings.

4. **Rubric exclusions (`Sarvam AI`, `Even Healthcare`)**
   - *What doesn't work or was cut:* Sarvam AI (`~425` employees per Inc42) and Even Healthcare (`~300` employees) were excluded from `data/startups.csv` and kept only in `data/SOURCING.md` as reach targets.
   - *Why:* Keeping CSV startups within the `10–200` team-size rubric where interns are more likely to work directly with founders.
   - *What I would do with more time:* Add an optional `"Reach (>200 team)"` track in matching instead of leaving them out of the database.

5. **Local `qwen2.5:3b` model latency and claim-guard failure made templates the default**
   - *What doesn't work or was cut:* Running `qwen2.5:3b` via Ollama on CPU is slow (`>25s` on long prompts) and failed `checkDraft()` in live testing—misattributing `"Google"` to the student (`"I worked at Google"`), misattributing shared company history (`"Scapia has a strong background in fintech from Flipkart"`), and greeting the sender (`"Hi Demo Student"`). Draft generation defaults to deterministic evidence-bound templates (`mode: "template"`), while `"Rewrite with AI"` is opt-in (disabled with `"Needs a local model"` when `DISABLE_LOCAL_MODEL=true`).
   - *Why:* Deterministic templates generate in milliseconds with `0` guard flags (`57`–`60` passing unit checks) rather than making first-time visitors wait for slow CPU retries.
   - *What I would do with more time:* Benchmark larger instruction-tuned models (`7B–14B`) or constrained JSON decoding on GPU while keeping `checkDraft()` enforced as the final gate.

6. **Hosted demo uses lexical similarity and deterministic templates only**
   - *What doesn't work or was cut:* `Dockerfile` and `render.yaml` set `HOSTED_DEMO=true`, `SIMILARITY_MODE=lexical`, and `DISABLE_LOCAL_MODEL=true`, and run `npm ci --omit=optional` so `@huggingface/transformers` and `onnxruntime-node` are omitted. Ranking uses Jaccard token similarity instead of `Xenova/all-MiniLM-L6-v2` embeddings, and `/api/onboarding/upload` uses heuristic parsing cleanly without network calls.
   - *Why:* Fitting comfortably inside a `512 MB` free container memory budget (measured local hosted-mode peak RSS: `111.15 MB`) without heavy native ONNX binaries or cold-start model downloads.
   - *What I would do with more time:* Pre-compute founder embeddings in CI and offload student query embeddings to a lightweight inference endpoint when hosted memory allows.

7. **Deterministic claim guard cannot catch every subtly misleading phrasing**
   - *What doesn't work or was cut:* `lib/claim-guard.ts` checks evidence IDs, numbers, capitalized entities, banned praise terms, relationship claims, and surface subject/verb side rules (`I`/`my`/`me`, `you`/`your`, `has`/`is known for`). As noted in `lib/claim-guard.ts`, complex passive voice, long relative clauses separating subject and verb, or subtly misleading paraphrases using common lowercase words can pass without triggering a rule flag.
   - *Why:* Avoiding a dependency parser or extra LLM verification round-trip so live editing stays under `<1ms` per keystroke in the browser.
   - *What I would do with more time:* Combine the deterministic rules with a lightweight sentence-level NLI / entailment model check in server-side verification.

8. **CV extraction depends on text-based PDFs**
   - *What doesn't work or was cut:* `/api/onboarding/upload` reads PDF text streams in memory with `unpdf` (max `5 MB`, `%PDF-` header check) and returns `422 "no text found, use the form instead"` when extracted non-whitespace text is under `10` characters. Image-only scanned PDFs and heavily graphical layouts cannot be parsed.
   - *Why:* Keeping resume handling zero-storage (no raw PDF or `users.cv_text` persisted) and avoiding OCR system dependencies (`tesseract`).
   - *What I would do with more time:* Add optional in-memory OCR fallback for image-only resumes while keeping raw bytes discarded after review.

9. **No user authentication; sessions are anonymous cookies**
   - *What doesn't work or was cut:* `lib/session.ts` sets an `httpOnly` cookie (`outreachos_uid`, 30-day max age) containing the integer `users.id` mapped to a synthetic `@local.invalid` row—there is no password, OAuth, or cross-device sync, and free-tier container restarts reset ephemeral SQLite storage (`SQLITE_DB_PATH`).
   - *Why:* Zero-friction 60-second demo workflow without login gates or stored credentials.
   - *What I would do with more time:* Add HMAC-signed session tokens, optional magic-link/OAuth accounts, and persistent managed SQLite/Postgres storage.

10. **Manual `replied` status and test-mode-only sending**
    - *What doesn't work or was cut:* `lib/send.ts` defaults to `SMTP_MODE=dryrun` (`.eml` files in `data/outbox/`), leaves `TEST_RECIPIENT` unset in hosted builds, and never delivers email to founders; students must manually mark `Replied` or `Closed` in `/tracker`.
    - *Why:* Strict project safety lock guarantees nothing is ever sent to real founders, so no inbound founder reply stream exists to inspect.
    - *What I would do with more time:* Add optional reply detection via user-authorized Gmail/IMAP webhooks only if explicit user-controlled sending is ever enabled.
