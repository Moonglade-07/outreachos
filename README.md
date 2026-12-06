# OutreachOS

Cold-emailing and internship outreach workbench for students seeking internships at Indian startups.

See [CONTEXT.md](./CONTEXT.md) for product workflow, rules, and performance requirements, and [DECISIONS.md](./DECISIONS.md) for technical decisions.

## Setup

1. Copy `.env.example` to `.env.local` and fill in your local values (`OLLAMA_URL`, `VERIFIER_URL`, `SMTP_*`, `TEST_RECIPIENT`).
2. Apply SQLite migrations:
   ```bash
   npm run db:migrate
   ```
3. Optionally run the seed stub:
   ```bash
   npm run db:seed
   ```
4. Start the development server:
   ```bash
   npm run dev
   ```
