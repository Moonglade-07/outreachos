# OutreachOS

Evidence-linked internship outreach workbench for students targeting Indian startups: extract verified facts from a CV, rank founders by explainable overlap, draft claims checked against stored sources, and manage follow-ups safely in test mode.

**Live demo:** https://outreachos-ge64.onrender.com

The first load can take up to a minute because the free host sleeps when idle.

## Try it in 60 seconds

1. Open the app and click **Try the demo profile** on `/` (or on `/onboarding`).
2. Browse ranked founders on `/people`, open any **Why this match** breakdown, and visit `/people/[id]`.
3. Click **Draft email**, inspect sentence-level `u:` / `f:` / `s:` citations, and test sending safely to your own inbox or `.eml` outbox.
4. Open `/tracker` and click **Load demo activity** to try the 5-column Kanban board, table view, and 1-week follow-up draft flow.

## Features

- **CV & form extraction:** Extracts education, companies, skills, interests, and projects in memory (`unpdf` + heuristic parser / optional local Ollama); raw PDFs are discarded.
- **Explainable matching:** Scores every founder deterministically (`same_college`, `same_past_company`, `skill_overlap`, `interest_overlap`, `same_city`, `sector_match`, plus MiniLM semantic or lexical similarity).
- **Grounded drafting & claim guard:** Checks structured drafts and manual user edits against cited evidence IDs before test delivery.
- **Rust email verifier:** Generates candidate patterns, resolves DNS MX records, checks catch-all behavior, and falls back to `pattern_guess` when TCP port 25 is blocked.
- **Outreach tracker:** Tracks `Drafted`, `Sent (test)`, `Replied`, computed 5-day `Follow-up due`, and `Closed` stages with drag-and-drop, dropdowns, notes, and follow-up drafts.

## Architecture

```mermaid
flowchart LR
  User["Browser (Next.js App Router)"] --> Onboard["/onboarding (unpdf + extract.ts)"]
  Onboard --> DB["SQLite + Drizzle ORM"]
  DB --> Match["Ranking Engine (match.ts + semantic/lexical)"]
  Match --> People["/people & /people/[id]"]
  People --> Draft["/drafts/[id] (draft.ts + claim-guard.ts)"]
  Draft --> Outbox["Test Send (TEST_RECIPIENT or data/outbox/*.eml)"]
  Draft --> Tracker["/tracker & Follow-up Templates"]
  Verifier["Rust Verifier Service (127.0.0.1:8080)"] --> DB
  Ollama["Optional Local Ollama (qwen2.5:3b)"] --> Onboard
  Ollama --> Draft
```

## Local setup

Requires **Node 22.6+** (`.ts` scripts rely on Node's built-in TypeScript type stripping), npm, and optionally Rust + Ollama for local email probing and local LLM generation.

Node 22 LTS is recommended.

> **Note:** `better-sqlite3` ships prebuilt native binaries (`prebuilds/*.node`), but npm 11+ can still invoke `node-gyp` on `npm install` when Python/C++ build tools are missing. Use `npm install --ignore-scripts` in that case (`npm install` without flags works when Python 3 + C++ build tools are present). On Windows, building the optional Rust `verifier` from a clean clone requires either the MSVC toolchain (`x86_64-pc-windows-msvc`) or MinGW (`gcc`/`dlltool.exe`) on `PATH`.

### Windows PowerShell

```powershell
npm install --ignore-scripts
Copy-Item .env.example .env
npm run db:migrate
npm run db:seed
# Optional: build & start Rust email verifier
cd verifier; cargo build --release; Start-Process .\target\release\verifier.exe serve; cd ..
# Optional: pull local 3B model for Ollama extraction/rewriting
ollama pull qwen2.5:3b
npm run dev
```

### macOS / Linux

```sh
npm install --ignore-scripts
cp .env.example .env
npm run db:migrate
npm run db:seed
# Optional: build & start Rust email verifier
(cd verifier && cargo build --release && ./target/release/verifier serve &)
# Optional: pull local 3B model for Ollama extraction/rewriting
ollama pull qwen2.5:3b
npm run dev
```

## Environment variables

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `SIMILARITY_MODE` | `semantic` | `semantic` (`all-MiniLM-L6-v2`) or `lexical` (Jaccard fallback, skips ONNX/transformers) |
| `DISABLE_LOCAL_MODEL` | `false` | `true` disables all network calls to Ollama cleanly |
| `HOSTED_DEMO` | `false` | `true` shows the hosted banner and forces founder emails masked |
| `SHOW_EMAILS` | `false` | `true` unmasks guessed founder addresses locally (ignored when `HOSTED_DEMO=true`) |
| `SQLITE_DB_PATH` | `outreachos.db` | SQLite database file path (`/app/storage/outreachos.db` in containers) |
| `OLLAMA_URL` | `http://127.0.0.1:11434` | Local Ollama endpoint for optional extraction/rewriting |
| `OLLAMA_MODEL` | `qwen2.5:3b` | Ollama model tag |
| `VERIFIER_URL` | `http://127.0.0.1:8080` | Rust email verifier HTTP URL |
| `VERIFIER_SMTP` | `off` | Set `on` during `emails:enrich` only if outbound port 25 is open |
| `SMTP_MODE` | `dryrun` | `dryrun` writes `.eml` files to `data/outbox/`; `smtp` sends via SMTP |
| `TEST_RECIPIENT` | *(unset)* | Required target inbox for test sends; founder addresses are never used |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` | *(unset)* | Credentials when `SMTP_MODE=smtp` |
| `LOG_TIMINGS` | `false` | `true` logs route latency for `/api/people`, `/api/drafts/stream`, and `/api/outreach` |

## Running tests

Node 22.6+ is required because `.ts` test and script files run directly using Node's native TypeScript type stripping:

```sh
npm test
cd verifier && cargo test
```

## How the claim guard works

Every generated claim sentence must cite stored evidence IDs (`u:` user, `f:` founder, `s:` startup), and all numbers, capitalized entities, superlatives, and relationship terms are checked deterministically against those cited items.
First-person sentences may only cite `u:` evidence (except explicitly shared `"we both"` observations present on both sides), preventing a founder's background from being attributed to the student.
When the user edits the email body manually, the same pure TypeScript checker re-splits sentences in the browser against the user's full evidence registry and participant names.
Any flagged sentence blocks sending unless the user explicitly checks `"Send anyway (I've reviewed the flagged lines)"`.

## Honest limitations

- **Pattern-guessed emails:** Most residential and cloud networks block outbound TCP port 25, so founder addresses remain `pattern_guess` entries with capped confidence (`60`).
- **Small curated dataset:** Covers 10 Indian seed-to-Series-B startups and 18 founders.
- **No external sending:** Test emails only ever go to `TEST_RECIPIENT` or local `data/outbox/*.eml` files, so `Replied` and `Closed` tracker updates are entered manually.
- **Template default over small local LLM:** CPU-hosted 3B models are slow and occasionally misattribute entities, so deterministic evidence-linked templates are the default (`DISABLE_LOCAL_MODEL=true` in hosted mode).
- **Ephemeral hosted storage:** Free-tier container storage resets on restart; `scripts/start.sh` re-runs migrations and seeds fresh demo data automatically on boot.

## Sourcing & privacy

Startup and founder profiles are compiled solely from public startup announcements and company pages cited in `data/startups.csv` and `data/founders.csv`. All founder email addresses are algorithmic domain guesses labelled with their verification status, remain masked in the UI by default (`SHOW_EMAILS=false`), and are excluded from git (`data/email-report.csv`, `data/outbox/`, `*.db`, `.env*` are gitignored). Nothing in OutreachOS ever emails a founder.
