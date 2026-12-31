# DSH 与 AgentScope 标准流程实验

这是仓库外实验，不改 `agent-loop`，也不进入默认产品组合。DSH 通过 `--patch` 加载本目录插件。Python 服务只监听回环地址。

## 在 DSH Web 验证

需要 `DEEPSEEK_API_KEY`。从仓库根目录运行：

```sh
bash experiments/agentscope-standard-flow/start-web.sh
```

脚本在 `127.0.0.1:8765` 启动只读预检服务，并在 `127.0.0.1:3081` 启动加载了 `overlay.web.yml` 的 DSH Web。启动日志里的地址带本次进程 token，打开该地址后再发消息。Cursor 桌面端会把云端 `3081` 转到本机 `localhost:3081`；若本机打不开，用编辑器右上角的端口转发菜单确认 `3081` 已转发。

在 Web 里按下面四步核对：

1. 发送固定输入 `请按固定材料预检虚构行程 TR-2026-001 的差旅费用。`。复制助手消息后粘贴，正文必须与 `fixtures/expected-precheck.txt` 逐字相同。Web 会按 Markdown 渲染助手正文，单换行可能显示成空格或列表，以复制出的原文为准。
2. 发送 `只回复一个字：好`。这是开放任务，应由 DeepSeek 正常回答，不能返回预检正文。`写个报销系统` 也会走原路径，但会进入较长的自主执行。
3. 发送 `/help`。以 `/` 开头的输入继续走 DSH 原路径，不能返回预检正文。
4. 刷新页面。第 1 步的预检正文应原样还在，且 AgentScope 调用次数不增加。

分类评测没有通过，因此自然语言不会自动派发到 AgentScope。只有上面的固定输入会走标准流程。

## 运行只读预检

从仓库根目录运行：

```sh
python3 experiments/agentscope-standard-flow/python/server.py --report-mode fixed
pnpm dsh --profile headless --patch experiments/agentscope-standard-flow/overlay.p1.yml "请按固定材料预检虚构行程 TR-2026-001 的差旅费用。"
```

固定输入的助手正文必须与 `fixtures/expected-precheck.txt` 逐字相同。其他输入继续走 DSH 原路径。`overlay.p1.yml` 使用 mock 模型，用来证明拦截发生；Web 验证使用真实模型。

## 分类与写入

`eval/run.ts` 先记录规则基线。只有存在 `DEEPSEEK_API_KEY` 时才调用 Flash。未通过的场景不会写入 `connectedScenarios`。

模拟写入由 `host/business.ts` 和 `python/business.py` 持有。分类器和 DSH 工具不持有办理令牌。真实审批不在本实验内。

Jev 只在 Flash 基线出现明确瓶颈且 `JEV_DATA_USE_APPROVED=1` 时才进入对照。当前阶段不调用 Jev。
