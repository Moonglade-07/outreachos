#!/bin/sh
set -u

PORT="${PORT:-3000}"
VERIFIER_BIN="${VERIFIER_BIN:-/usr/local/bin/verifier}"
VERIFIER_PORT="${VERIFIER_PORT:-8080}"
export VERIFIER_SMTP="off"
export VERIFIER_URL="${VERIFIER_URL:-http://127.0.0.1:${VERIFIER_PORT}}"

verifier_healthy=0

if [ -x "$VERIFIER_BIN" ]; then
  echo "[start] Starting verifier on 127.0.0.1:${VERIFIER_PORT} (VERIFIER_SMTP=${VERIFIER_SMTP})..."
  "$VERIFIER_BIN" serve --host 127.0.0.1 --port "$VERIFIER_PORT" >/tmp/verifier.log 2>&1 &

  elapsed=0
  while [ "$elapsed" -lt 15 ]; do
    if node -e "fetch('http://127.0.0.1:${VERIFIER_PORT}/health').then(function(r){process.exit(r.ok?0:1);}).catch(function(){process.exit(1);});" >/dev/null 2>&1; then
      verifier_healthy=1
      echo "[start] Verifier is healthy."
      break
    fi
    elapsed=$((elapsed + 1))
    sleep 1
  done

  if [ "$verifier_healthy" -ne 1 ]; then
    echo "[warn] Verifier did not become healthy within 15s; continuing without enrichment."
  fi
else
  echo "[warn] Verifier binary not found at ${VERIFIER_BIN}; continuing without enrichment."
fi

echo "[start] Running database migrations..."
npm run db:migrate || exit 1

echo "[start] Seeding startups and founders (idempotent)..."
npm run db:seed || exit 1

if [ "$verifier_healthy" -eq 1 ]; then
  echo "[start] Running pattern-only email enrichment..."
  if ! npm run emails:enrich; then
    echo "[warn] Email enrichment failed; continuing startup cleanly."
  fi
else
  echo "[warn] Skipping email enrichment because verifier is unavailable."
fi

echo "[start] Starting Next.js on 0.0.0.0:${PORT}..."
exec ./node_modules/.bin/next start -H 0.0.0.0 -p "$PORT"
