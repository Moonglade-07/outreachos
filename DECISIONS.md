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
