# Stage 1: Build the Rust email verifier binary with cached crate dependencies
FROM rust:slim AS verifier-builder
WORKDIR /build/verifier

COPY verifier/Cargo.toml verifier/Cargo.lock ./
RUN mkdir -p src \
  && printf 'fn main() {}\n' > src/main.rs \
  && cargo build --release \
  && rm -rf src target/release/verifier target/release/deps/verifier*

COPY verifier/src ./src
RUN touch src/main.rs && cargo build --release

# Stage 2: Install production + build deps (omitting optional transformers/onnxruntime binaries) and build Next.js
FROM node:22-slim AS app-builder
WORKDIR /app

RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci --omit=optional

COPY . .

ENV NODE_ENV=production
ENV HOSTED_DEMO=true
ENV SIMILARITY_MODE=lexical
ENV DISABLE_LOCAL_MODEL=true
ENV SMTP_MODE=dryrun
ENV SHOW_EMAILS=false
ENV SQLITE_DB_PATH=/app/storage/outreachos.db

RUN mkdir -p /app/storage && npm run build && npm prune --omit=dev --omit=optional

# Stage 3: Minimal production runtime image running as non-root user
FROM node:22-slim AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTED_DEMO=true
ENV SIMILARITY_MODE=lexical
ENV DISABLE_LOCAL_MODEL=true
ENV SMTP_MODE=dryrun
ENV SHOW_EMAILS=false
ENV VERIFIER_SMTP=off
ENV VERIFIER_URL=http://127.0.0.1:8080
ENV SQLITE_DB_PATH=/app/storage/outreachos.db

RUN groupadd --system --gid 1001 nodejs \
  && useradd --system --uid 1001 --gid nodejs nextjs \
  && mkdir -p /app/storage /app/data/outbox \
  && chown -R nextjs:nodejs /app/storage /app/data/outbox

COPY --from=app-builder /app/package.json /app/package-lock.json ./
COPY --from=app-builder /app/next.config.mjs ./next.config.mjs
COPY --from=app-builder /app/node_modules ./node_modules
COPY --from=app-builder /app/.next ./.next
COPY --from=app-builder /app/data ./data
COPY --from=app-builder /app/db ./db
COPY --from=app-builder /app/drizzle ./drizzle
COPY --from=app-builder /app/lib ./lib
COPY --from=app-builder /app/scripts ./scripts
COPY --from=verifier-builder /build/verifier/target/release/verifier /usr/local/bin/verifier

RUN chmod +x /app/scripts/start.sh && chown -R nextjs:nodejs /app/scripts

USER nextjs
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=25s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || '3000') + '/api/health').then(function(r){process.exit(r.ok?0:1);}).catch(function(){process.exit(1);});"

CMD ["/app/scripts/start.sh"]
