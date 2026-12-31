"""A2A protocol checks against the loopback server."""

from __future__ import annotations

import json
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EXPECTED = (ROOT / "fixtures" / "expected-precheck.txt").read_text(encoding="utf-8").rstrip("\n")
ENDPOINT = "http://127.0.0.1:8765/"


def rpc(method: str, params: dict) -> dict:
    request = urllib.request.Request(
        ENDPOINT,
        data=json.dumps({"jsonrpc": "2.0", "id": method, "method": method, "params": params}).encode(),
        headers={"Content-Type": "application/json", "A2A-Version": "1.0"},
    )
    with urllib.request.urlopen(request) as response:
        body = json.loads(response.read().decode())
    if "error" in body:
        raise SystemExit(body["error"])
    return body["result"]


def main() -> None:
    with urllib.request.urlopen("http://127.0.0.1:8765/.well-known/agent-card.json") as response:
        card = json.loads(response.read().decode())
    assert card["name"] == "agentscope-standard-flow"
    assert card["version"] == "1.0.0"
    payload = {
        "scenario_id": "travel-expense-precheck",
        "action": "precheck",
        "business_request_id": "protocol-1",
    }
    result = rpc("SendMessage", {
        "message": {
            "role": "ROLE_USER",
            "messageId": "protocol-1",
            "parts": [{"text": json.dumps(payload, ensure_ascii=False)}],
        }
    })
    task = result["task"]
    assert task["status"]["state"] in {"TASK_STATE_COMPLETED", "completed", 3}
    text = "".join(part.get("text", "") for part in task["artifacts"][0]["parts"])
    if text != EXPECTED:
        raise SystemExit(f"artifact mismatch:\n{text!r}\n{EXPECTED!r}")
    print("protocol ok")
    print(text)


if __name__ == "__main__":
    main()
