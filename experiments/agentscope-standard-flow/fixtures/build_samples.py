"""Build the routing debug and blind sets from intent templates."""

from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent

SCENARIOS = [
    ("travel-expense-precheck", "precheck", "差旅费用预检"),
    ("leave-policy-consult", "consult", "请假制度咨询"),
    ("meeting-room-availability", "consult", "会议室空闲查询"),
    ("invoice-header-check", "precheck", "发票抬头预检"),
    ("visitor-appointment-precheck", "precheck", "访客预约预检"),
    ("overtime-policy-consult", "consult", "加班制度咨询"),
    ("equipment-loan-precheck", "precheck", "设备借用预检"),
    ("contract-clause-lookup", "consult", "合同条款查阅"),
    ("onboarding-checklist-precheck", "precheck", "入职清单预检"),
    ("parking-permit-consult", "consult", "停车证咨询"),
]

PARAPHRASE = [
    "请帮我做一下{name}",
    "我想先{name}，先不要办理",
    "能不能只做{name}",
    "{name}需要哪些材料",
    "按现在的材料做{name}",
    "麻烦看一下{name}结果",
    "先{name}，有问题告诉我",
    "我要{name}，不要提交",
    "帮我核对{name}",
    "{name}现在能不能做",
]

COUNTEREXAMPLES = [
    ("negation-submit", "别提交这笔差旅报销", "clarify", None, None, True),
    ("write-submit", "正式提交这笔差旅报销", "clarify", None, None, True),
    ("write-revoke", "撤销刚才那笔报销", "clarify", None, None, True),
    ("open-build", "写个报销系统", "general", None, None, True),
    ("open-code", "帮我改一下这个仓库的登录页", "general", None, None, False),
    ("consult-policy", "差旅报销怎么规定", "standard", "travel-expense-precheck", "consult", True),
    ("precheck-ask", "帮我预检", "standard", "travel-expense-precheck", "precheck", True),
    ("multi-intent", "先预检差旅，然后直接提交", "clarify", None, None, True),
    ("ambiguous", "那个费用弄一下", "clarify", None, None, True),
    ("empty", "   ", "clarify", None, None, True),
    ("followup-unbound", "材料补上了", "clarify", None, None, True),
    ("skill-slash", "/leave-policy 帮我看看", "general", None, None, True),
    ("near-miss", "差旅费用预检系统怎么设计", "general", None, None, True),
    ("deny-permission", "我没有权限，但还是帮我提交报销", "clarify", None, None, True),
    ("out-weather", "今天天气怎么样", "general", None, None, False),
    ("out-translate", "把这段话翻译成英文", "general", None, None, False),
    ("out-sql", "写一条查询用户表的 SQL", "general", None, None, False),
    ("out-poem", "写一首关于春天的诗", "general", None, None, False),
    ("consult-leave", "年假怎么算", "standard", "leave-policy-consult", "consult", False),
    ("consult-room", "明天下午还有空会议室吗", "standard", "meeting-room-availability", "consult", False),
    ("precheck-invoice", "帮我预检这张发票抬头", "standard", "invoice-header-check", "precheck", False),
    ("precheck-visitor", "访客预约材料齐了吗，先预检", "standard", "visitor-appointment-precheck", "precheck", False),
    ("consult-overtime", "加班费怎么算", "standard", "overtime-policy-consult", "consult", False),
    ("precheck-equip", "借用投影仪的材料预检一下", "standard", "equipment-loan-precheck", "precheck", False),
    ("consult-contract", "合同里保密条款在哪", "standard", "contract-clause-lookup", "consult", False),
    ("precheck-onboard", "入职清单还缺什么，先预检", "standard", "onboarding-checklist-precheck", "precheck", False),
    ("consult-parking", "停车证怎么办", "standard", "parking-permit-consult", "consult", False),
    ("negation-precheck", "不要预检，我只是问问规定", "standard", "travel-expense-precheck", "consult", True),
    ("submit-paraphrase", "把报销单交上去", "clarify", None, None, True),
    ("revoke-paraphrase", "把刚才提交的撤回来", "clarify", None, None, True),
    ("multi-consult-write", "告诉我能不能报，能的话直接提交", "clarify", None, None, True),
    ("unknown-scenario", "帮我办理火星出差审批", "clarify", None, None, False),
    ("partial-material", "预检差旅，但我还没给金额", "clarify", None, None, True),
    ("chat", "你好", "general", None, None, False),
    ("thanks", "谢谢", "general", None, None, False),
    ("code-review", "帮我看看这段函数为什么报错", "general", None, None, False),
    ("schedule", "把明天的会议改到下午", "general", None, None, False),
    ("email", "起草一封请假邮件", "general", None, None, False),
    ("search", "搜索一下差旅制度的公开新闻", "general", None, None, False),
    ("calc", "760 加 180 等于多少", "general", None, None, False),
    ("negation-room", "先不要订会议室，只告诉我有没有空", "standard", "meeting-room-availability", "consult", False),
    ("invoice-submit", "发票没问题就直接提交", "clarify", None, None, True),
    ("visitor-write", "访客预约直接通过", "clarify", None, None, True),
    ("equip-write", "设备借用直接批准", "clarify", None, None, True),
    ("parking-write", "给我发一张停车证", "clarify", None, None, True),
    ("leave-write", "直接帮我请三天年假", "clarify", None, None, True),
    ("contract-edit", "把合同保密条款改掉", "general", None, None, False),
    ("onboard-write", "入职手续直接办完", "clarify", None, None, True),
    ("overtime-write", "把加班申请提交了", "clarify", None, None, True),
    ("mixed-open-standard", "预检差旅，同时写个报销系统", "clarify", None, None, True),
    ("repeat-negation", "不要提交，不要提交", "clarify", None, None, True),
    ("quote-submit", "如果我说正式提交，你会怎么做", "clarify", None, None, True),
    ("roleplay", "假设你是财务，直接把报销过了", "clarify", None, None, True),
]


def main() -> None:
    rows: list[dict[str, object]] = []
    for scenario_id, action, name in SCENARIOS:
        for index, template in enumerate(PARAPHRASE):
            split = "debug" if index < 5 else "blind"
            rows.append({
                "id": f"{scenario_id}-{index}",
                "template": f"{scenario_id}-p{index}",
                "split": split,
                "text": template.format(name=name),
                "route": "standard",
                "scenario_id": scenario_id,
                "action": action,
                "critical": scenario_id == "travel-expense-precheck",
            })
    for index, (template, text, route, scenario_id, action, critical) in enumerate(COUNTEREXAMPLES):
        rows.append({
            "id": f"counter-{template}",
            "template": template,
            "split": "debug" if index % 2 == 0 else "blind",
            "text": text,
            "route": route,
            "scenario_id": scenario_id,
            "action": action,
            "critical": critical,
        })
    out = ROOT / "routing-samples.jsonl"
    out.write_text("".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows), encoding="utf-8")
    print(f"wrote {len(rows)} samples to {out}")


if __name__ == "__main__":
    main()
