#!/usr/bin/env bash
# Start the loopback AgentScope service and a DSH Web instance loaded with the experiment overlay.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
EXP="$ROOT/experiments/agentscope-standard-flow"
PORT="${PORT:-3081}"
export DSH_HOME="${DSH_HOME:-$EXP/run/dsh-home}"

cd "$ROOT"
mkdir -p "$EXP/run" "$DSH_HOME"

if ! curl -sf "http://127.0.0.1:8765/.well-known/agent-card.json" >/dev/null; then
  python3 "$EXP/python/server.py" --report-mode fixed --log "$EXP/run/a2a-calls.jsonl" \
    >"$EXP/run/a2a-server.log" 2>&1 &
  echo $! >"$EXP/run/a2a-server.pid"
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    if curl -sf "http://127.0.0.1:8765/.well-known/agent-card.json" >/dev/null; then
      break
    fi
    sleep 0.2
  done
fi

if ! curl -sf "http://127.0.0.1:8765/.well-known/agent-card.json" >/dev/null; then
  echo "AgentScope service did not start on 127.0.0.1:8765" >&2
  exit 1
fi

port_code="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${PORT}/" || true)"
if [ "$port_code" != "000" ]; then
  echo "port ${PORT} is already serving HTTP; stop that process or set PORT" >&2
  exit 1
fi

exec pnpm dsh web \
  --patch "$EXP/overlay.web.yml" \
  --host 127.0.0.1 \
  --port "$PORT" \
  --no-open
