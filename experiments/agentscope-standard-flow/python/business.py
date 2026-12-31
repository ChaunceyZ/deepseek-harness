"""Mock business service. Write authority stays here, not in DSH tools or the classifier."""

from __future__ import annotations

import argparse
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

from ledger import MockLedger

ROOT = Path(__file__).resolve().parents[1]


class Handler(BaseHTTPRequestHandler):
    ledger: MockLedger
    token = "experiment-business-token"
    available = True
    card_version = "1.0.0"

    def log_message(self, format: str, *args: object) -> None:
        return

    def _read(self) -> dict[str, object]:
        length = int(self.headers.get("Content-Length", "0"))
        if length == 0:
            return {}
        return json.loads(self.rfile.read(length).decode("utf-8"))

    def _send(self, code: int, payload: dict[str, object]) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:  # noqa: N802
        path = urlparse(self.path).path
        if path == "/health":
            self._send(200, {"available": self.available, "cardVersion": self.card_version})
            return
        if path == "/ledger":
            self._send(200, {"records": self.ledger.records})
            return
        self._send(404, {"ok": False})

    def do_POST(self) -> None:  # noqa: N802
        path = urlparse(self.path).path
        body = self._read()
        if path == "/admin/availability":
            Handler.available = bool(body.get("available"))
            self._send(200, {"available": Handler.available})
            return
        if path == "/admin/card-version":
            Handler.card_version = str(body.get("cardVersion"))
            self._send(200, {"cardVersion": Handler.card_version})
            return
        if not self.available:
            self._send(503, {"ok": False, "reason": "unavailable"})
            return
        authorized = self.headers.get("Authorization") == f"Bearer {self.token}"
        if path == "/submit":
            result = self.ledger.submit(str(body["requestId"]), dict(body["params"]), authorized)
            self._send(200 if result["ok"] else 403, result)
            return
        if path == "/revoke":
            result = self.ledger.revoke(str(body["requestId"]), authorized)
            self._send(200 if result["ok"] else 403, result)
            return
        self._send(404, {"ok": False})


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8766)
    parser.add_argument("--ledger", default=str(ROOT / "run" / "ledger.json"))
    args = parser.parse_args()
    if args.host not in {"127.0.0.1", "::1"}:
        raise RuntimeError("the mock business service listens on loopback only")
    Handler.ledger = MockLedger(Path(args.ledger))
    ThreadingHTTPServer((args.host, args.port), Handler).serve_forever()


if __name__ == "__main__":
    main()
