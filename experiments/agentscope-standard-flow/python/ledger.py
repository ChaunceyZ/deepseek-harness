"""In-memory mock ledger with durable snapshots for restart tests."""

from __future__ import annotations

import json
from pathlib import Path


class MockLedger:
    def __init__(self, path: Path) -> None:
        self.path = path
        self.records: dict[str, dict[str, object]] = {}
        if path.exists():
            self.records = json.loads(path.read_text(encoding="utf-8"))

    def save(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.write_text(json.dumps(self.records, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    def submit(self, request_id: str, params: dict[str, object], authorized: bool) -> dict[str, object]:
        if not authorized:
            return {"ok": False, "reason": "unauthorized"}
        existing = self.records.get(request_id)
        if existing is not None:
            if existing["params"] != params:
                return {"ok": False, "reason": "request-id-reuse"}
            return {"ok": True, "duplicate": True, "record": existing}
        record = {"requestId": request_id, "params": params, "status": "submitted"}
        self.records[request_id] = record
        self.save()
        return {"ok": True, "duplicate": False, "record": record}

    def revoke(self, request_id: str, authorized: bool) -> dict[str, object]:
        if not authorized:
            return {"ok": False, "reason": "unauthorized"}
        record = self.records.get(request_id)
        if record is None:
            return {"ok": False, "reason": "missing"}
        record["status"] = "revoked"
        self.save()
        return {"ok": True, "record": record}
