# OutreachOS — Product Context

OutreachOS is a cold-emailing and internship outreach workbench built for students seeking internships at Indian startups.

Inspired by [mpped.com](https://mpped.com) (built for investment banking recruiting), OutreachOS adapts the structured recruiting workflow to the Indian startup ecosystem using a curated local database of Indian startups and founders.

## Core User Flow

1. **Background & Fact Extraction**: The student adds their background via CV upload or a structured form. The system extracts verifiable atomic facts (`education`, `company`, `skill`, `interest`, `project`) paired with source snippets.
2. **Ranked Founder Discovery**: The app ranks startup founders by match strength and displays clear, transparent reasons explaining why each founder is a relevant target.
3. **Founder Profile View**: A dedicated profile view per founder showing startup context (`sector`, `stage`, `city`, `why_good`), founder bio, education, past companies, skills, interests, email verification confidence, and match reasons.
4. **Evidence-Linked Email Drafting & Safe Test Send**: A personalized cold-email draft is generated per founder. The student reviews and edits the subject/body and can trigger a test send—strictly locked to their own `TEST_RECIPIENT` address.
5. **Outreach Tracker**: Tracks each draft's outreach lifecycle (`drafted` -> `sent_test` -> `replied` -> `followup` -> `closed`) alongside notes and timestamps.

## Unique Features

- **(a) Evidence-Linked Emails & Claim-Guard Checker**: Every sentence in an AI-generated or edited email draft must cite an extracted student `fact.id` (stored in `drafts.evidence`). A claim-guard checker validates that no unsupported claims, fabricated metrics, or unverified credentials appear in the email body before saving or test-sending.
- **(b) Warm-Path Score**: Computes a transparent relevance score between the student's extracted facts and each founder's profile using shared college/education, shared past companies, overlapping technical/domain skills, and shared interests—rendering explicit human-readable reasons for every match.
- **(c) Email Confidence Score**: Integrates with a separate Rust email verifier service (`VERIFIER_URL`) to check syntax, domain MX records, and mail-server signals, storing `email_status` and `email_confidence` per founder.

## RULES

- **No API keys anywhere in the repo**: Secrets and environment-specific settings must live only in untracked local `.env*` files. Commit `.env.example` with blank/placeholder entries only.
- **Only open-source models and free tools**: Use local/open-source models (e.g., Ollama) and free local tooling (`SQLite`, `Drizzle`, `Next.js`, `Rust` verifier). Do not introduce paid SaaS APIs or proprietary LLM dependencies.
- **Never email real founders**: Any SMTP send path must strictly override/lock the recipient to the `TEST_RECIPIENT` environment variable and refuse to send if `TEST_RECIPIENT` is unset. Never transmit email to founder addresses in `founders.email`.
- **Commit after each feature**: Keep changes focused and create a clean git commit after completing and verifying each feature.

## PERFORMANCE RULES

- **Timeout wrapper for all outside calls**: Every external network or I/O call (Ollama, Rust verifier, SMTP) must go through the `fetchWithTimeout` helper in `lib/http.ts` (or equivalent abort/timeout guard for non-HTTP transports).
- **Paginate all list endpoints**: Every list API route and list query must enforce bounded `page` / `limit` pagination.
- **Lean column selection & joins (no N+1)**: Drizzle queries must select only the columns required by the view/endpoint and use SQL joins instead of per-row follow-up queries.
- **SWR for client fetching**: Client-side data fetching must go through `SWR` for automatic request deduplication, caching, and revalidation.
- **Debounced search inputs**: Interactive search and filter inputs must be debounced before triggering fetches or URL/query updates.
- **Streaming AI output**: LLM draft generation and extraction responses should stream progressively rather than blocking on full-completion buffering.
- **Server Components by default**: Keep App Router pages and layouts as React Server Components by default; opt into `'use client'` only for interactive leaf components.
- **Background jobs for long work**: Long-running tasks (CV parsing/fact extraction, batch warm-path scoring, batch email verification) must enqueue into the `jobs` table and run asynchronously rather than blocking HTTP request handlers.

## COMMIT RULES

- **Small, atomic commits**: Make one logical change per commit. Never bundle unrelated changes together.
- **Conventional Commit messages**: Prefix every commit with a standard type (`feat:`, `fix:`, `chore:`, `docs:`, `test:`, `refactor:`) and optional scope (e.g., `feat(data):`, `feat(db):`, `docs(data):`).
- **Commit after every logical unit**: Commit after completing each cohesive file group or feature unit.
- **Push cadence**: Push to `origin main` after every 2–3 commits.
- **Configured git identity**: Use the repository's configured `user.name` and `user.email`; do not override git identity on commit.
