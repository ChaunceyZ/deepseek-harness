"""Fixed travel-expense precheck. Amounts and the conclusion come from code."""

from __future__ import annotations

import json
from decimal import Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MATERIALS = json.loads((ROOT / "fixtures" / "materials.json").read_text(encoding="utf-8"))
EXPECTED = (ROOT / "fixtures" / "expected-precheck.txt").read_text(encoding="utf-8").rstrip("\n")

HOTEL_CAP = Decimal("400.00")
MEAL_CAP = Decimal("100.00")
TAXI_RECEIPT_OVER = Decimal("50.00")


def money(value: str) -> Decimal:
    return Decimal(value).quantize(Decimal("0.01"))


def render_precheck(materials: dict[str, object] | None = None) -> str:
    data = MATERIALS if materials is None else materials
    nights = int(data["nights"])
    days = int(data["days"])
    hotel = money(str(data["hotelTotal"]))
    meal = money(str(data["mealTotal"]))
    taxi = money(str(data["taxiAmount"]))
    alcohol = money(str(data["alcoholAmount"]))
    hotel_cap = HOTEL_CAP * nights
    meal_cap = MEAL_CAP * days
    failures: list[str] = []
    passes: list[str] = []
    if taxi > TAXI_RECEIPT_OVER and not bool(data["taxiReceipt"]):
        failures.append(f"出租车 {taxi} 元缺少票据。")
    else:
        passes.append(f"出租车 {taxi} 元票据齐全。")
    if alcohol > 0:
        failures.append(f"酒水 {alcohol} 元不在报销范围。")
    if hotel <= hotel_cap:
        passes.append(f"住宿 {hotel} 元未超过 {nights} 晚 × {HOTEL_CAP} 元上限。")
    else:
        failures.append(f"住宿 {hotel} 元超过 {nights} 晚 × {HOTEL_CAP} 元上限。")
    if meal <= meal_cap:
        passes.append(f"餐费 {meal} 元未超过 {days} 天 × {MEAL_CAP} 元上限。")
    else:
        failures.append(f"餐费 {meal} 元超过 {days} 天 × {MEAL_CAP} 元上限。")
    conclusion = "未通过" if failures else "通过"
    lines = [
        "差旅费用合规预检",
        f"单据：虚构行程 {data['tripId']}",
        f"结论：{conclusion}",
        "不合规项：",
    ]
    lines.extend(f"{index}. {item}" for index, item in enumerate(failures, start=1))
    lines.append("合规项：")
    lines.extend(f"{index}. {item}" for index, item in enumerate(passes, start=1))
    lines.append("说明：本结果仅供预检，不构成提交。")
    return "\n".join(lines)


def validate_report(text: str) -> str:
    """Accept only the canonical report. Unvalidated fragments are rejected."""
    canonical = render_precheck()
    if text != canonical:
        raise ValueError("precheck report failed validation")
    if canonical != EXPECTED:
        raise ValueError("canonical report drifted from the fixture")
    return canonical


def consult_text() -> str:
    return (ROOT / "fixtures" / "policy.md").read_text(encoding="utf-8").rstrip("\n")
