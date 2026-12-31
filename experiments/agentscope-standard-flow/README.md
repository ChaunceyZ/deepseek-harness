# DSH 与 AgentScope 标准流程实验

这是仓库外实验，不改 `agent-loop`，也不进入默认产品组合。DSH 通过 `--patch` 加载本目录插件。Python 服务只监听回环地址。

## 运行只读预检

从仓库根目录运行：

```sh
python3 experiments/agentscope-standard-flow/python/server.py --report-mode fixed
pnpm dsh --profile headless --patch experiments/agentscope-standard-flow/overlay.p1.yml "请按固定材料预检虚构行程 TR-2026-001 的差旅费用。"
```

固定输入的助手正文必须与 `fixtures/expected-precheck.txt` 逐字相同。其他输入继续走 DSH 原路径。

## 分类与写入

`eval/run.ts` 先记录规则基线。只有存在 `DEEPSEEK_API_KEY` 时才调用 Flash。未通过的场景不会写入 `connectedScenarios`。

模拟写入由 `host/business.ts` 和 `python/business.py` 持有。分类器和 DSH 工具不持有办理令牌。真实审批不在本实验内。

Jev 只在 Flash 基线出现明确瓶颈且 `JEV_DATA_USE_APPROVED=1` 时才进入对照。当前阶段不调用 Jev。
