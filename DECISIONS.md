# Technical Decisions Log

Append a dated bullet (`- YYYY-MM-DD: ...`) for every significant technical decision and its rationale.

- 2026-12-06: **Next.js 14 (App Router) + SQLite (`better-sqlite3` + Drizzle ORM) chosen for frugality** — Zero hosting/database cost, single-process deployment, synchronous in-process SQLite reads/writes with strict schema + SQL migrations, and Server Components by default keep runtime overhead and dependencies minimal.
- 2026-12-06: **Rust reserved strictly for the email verifier service** — Isolates low-level, latency-sensitive DNS/MX/SMTP verification into a lightweight standalone Rust binary (`VERIFIER_URL`) while keeping product UI, data access, and business logic in TypeScript/Next.js for fast iteration.
- 2026-12-06: **Performance items intentionally skipped for current MVP** —
  - *CDN config*: Single-region/local target with self-hosted `next/font` Inter assets; premature before real traffic.
  - *Load balancing*: Single-file SQLite operates on one node and easily handles student/MVP request volume.
  - *Connection pooling*: `better-sqlite3` opens a local in-process file handle rather than TCP database sockets, so pooling adds no value.
  - *List virtualization*: Strict API/DB pagination keeps rendered row counts bounded, avoiding virtual-scroll complexity.
  - *External monitoring*: Local/self-hosted footprint uses structured logs and the `jobs` queue status instead of paid/heavy APM tooling.
- 2026-12-06: **Self-hosted `Inter` via `next/font/google` and minimal `shadcn/ui` primitives** — Eliminates runtime font network requests and keeps `package.json` lean without full component library bloat.
- 2026-12-06: **Curated CSVs (`data/startups.csv`, `data/founders.csv`) chosen as source of truth** — Plain CSV files are easy to audit, version-control with clean diffs in Git, and manually curate without admin UI overhead, while letting SQLite be rebuilt deterministically from versioned data.
- 2026-12-06: **Idempotent seeding via upsert (`domain` for startups, `(startup_id, name)` for founders)** — Ensures `npm run db:seed` can be re-run safely whenever CSV rows are added or corrected without creating duplicate records or breaking foreign-key references from drafts and outreach rows.
- 2026-12-06: **Pipe (`|`) delimiter for multi-value CSV cells (`past_companies`, `skills`, `interests`)** — Avoids comma-quoting ambiguity inside standard comma-separated rows, keeps manual spreadsheet/text editing simple, and maps cleanly into JSON string arrays during seeding.
- 2026-12-06: **Keep Sarvam AI out of `data/startups.csv` as a reach target in `data/SOURCING.md`** — At ~425 employees (per Inc42), Sarvam AI exceeds the `10-200` team-size rubric; keeping CSV rows strictly rubric-compliant prevents diluting internship response odds while retaining Sarvam AI as a documented reach company.
- 2026-12-06: **Primary-source verification before seeding founder claims** — Checked official company sites (`clueso.io`, `decentro.tech`, `composio.dev`, `gnani.ai`, `dpdzero.com`, `spyne.ai`) and interviews (`latent.space`) before committing; confirmed `clueso.io` & `decentro.tech`, promoted Clueso's `Prajwal Prakash` to `Co-founder & CTO`, updated Clueso headcount to `40`, and trimmed `Soham Ganatra`'s `past_companies` to primary-confirmed `Bureau|Cogno AI` (omitting unverified CB Insights-only entries) so claim-guard emails never cite uncorroborated history.
