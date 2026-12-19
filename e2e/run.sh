#!/usr/bin/env bash
# Brings up a complete, self-contained stack and runs the e2e suite against
# it: throwaway MongoDB, the real API, a stubbed identity provider, and the
# real production bundle served behind an /api proxy (the shape nginx
# presents in production). Nothing touches the live site or its database.
set -euo pipefail

cd "$(dirname "$0")"
E2E_DIR="$PWD"
PROJECT_DIR="$(cd .. && pwd)"

export MONGO_PORT="${MONGO_PORT:-27099}"
export IDENTITY_STUB_PORT="${IDENTITY_STUB_PORT:-27098}"
export API_PORT="${API_PORT:-3101}"
export WEB_PORT="${WEB_PORT:-3102}"
export BASE_URL="http://127.0.0.1:${WEB_PORT}"

RUN_DIR="$E2E_DIR/.run"
DIST_DIR="$E2E_DIR/.tmp-dist"
rm -rf "$RUN_DIR"; mkdir -p "$RUN_DIR"

cleanup() {
  set +e
  [ -n "${WEB_PID:-}" ] && kill "$WEB_PID" 2>/dev/null
  [ -n "${API_PID:-}" ] && kill "$API_PID" 2>/dev/null
  [ -n "${STUB_PID:-}" ] && kill "$STUB_PID" 2>/dev/null
  mongosh --quiet --port "$MONGO_PORT" admin --eval 'db.shutdownServer()' >/dev/null 2>&1
  pkill -f "mongod --dbpath $RUN_DIR/db" 2>/dev/null
  set -e
}
trap cleanup EXIT

wait_for () { # wait_for <url> <label>
  for _ in $(seq 1 60); do
    if curl -s -o /dev/null --max-time 2 "$1"; then return 0; fi
    sleep 0.5
  done
  echo "timed out waiting for $2 ($1)" >&2
  return 1
}

echo "==> Building the production bundle..."
cd "$PROJECT_DIR"
NODE_ENV=production npm run build > "$RUN_DIR/build.log" 2>&1 || { tail -30 "$RUN_DIR/build.log"; exit 1; }
# webpack hardcodes docs/ as its output dir, so copy the artefacts out and put
# docs/ back exactly as committed - a test run must never leave the repo dirty.
rm -rf "$DIST_DIR"; mkdir -p "$DIST_DIR"
cp -R docs/. "$DIST_DIR"/
git checkout -- docs/ 2>/dev/null || true
git clean -fdq docs/ 2>/dev/null || true
cd "$E2E_DIR"
echo "    bundle: $(cd "$DIST_DIR" && ls bundle.*.js 2>/dev/null | head -1)"

echo "==> Starting MongoDB (throwaway) on $MONGO_PORT..."
mkdir -p "$RUN_DIR/db"
mongod --dbpath "$RUN_DIR/db" --port "$MONGO_PORT" --fork --logpath "$RUN_DIR/mongod.log" >/dev/null

echo "==> Starting identity stub on $IDENTITY_STUB_PORT..."
node support/identity-stub.js > "$RUN_DIR/identity.log" 2>&1 &
STUB_PID=$!

echo "==> Starting API on $API_PORT..."
# Throwaway DB and a deliberately invalid Maps key: no test path should reach
# Google, and one that tried would fail loudly rather than spend money.
CONNECTION_STRING="mongodb://127.0.0.1:$MONGO_PORT/karmameter_e2e" \
GOOGLE_MAPS_API_KEY="e2e-invalid-key" \
PORT="$API_PORT" \
USERINFO_URL="http://127.0.0.1:$IDENTITY_STUB_PORT" \
node "$PROJECT_DIR/api/index.js" > "$RUN_DIR/api.log" 2>&1 &
API_PID=$!
wait_for "http://127.0.0.1:$API_PORT/me" "api"

echo "==> Starting web server on $WEB_PORT..."
DIST_DIR="$DIST_DIR" node support/web-server.js > "$RUN_DIR/web.log" 2>&1 &
WEB_PID=$!
wait_for "$BASE_URL/" "web server"

echo "==> Running Playwright..."
npx playwright test "$@"
