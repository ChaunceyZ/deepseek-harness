# DSH 与 AgentScope 标准流程实验

[English](README.md) | 中文

这是仓库外实验，不改 `agent-loop`，也不进入默认产品组合。DSH 通过 `--patch` 加载本目录插件。Python 服务只监听回环地址。

## 在 DSH Web 验证

需要 `DEEPSEEK_API_KEY`。从仓库根目录运行：

```sh
bash experiments/agentscope-standard-flow/start-web.sh
```

脚本在 `127.0.0.1:8765` 启动只读预检服务，并在 `127.0.0.1:3081` 启动加载了 `overlay.web.yml` 的 DSH Web。启动日志里的地址带本次进程 token，打开该地址后再发消息。Cursor 桌面端会把云端 `3081` 转到本机 `localhost:3081`；若本机打不开，用编辑器右上角的端口转发菜单确认 `3081` 已转发。

在 Web 里新建会话，按顺序核对：

1. 发送 `请按固定材料预检虚构行程 TR-2026-001 的差旅费用`。匹配时忽略空白和句末的 `。`、`.`、`．`。复制出的助手正文应与 `fixtures/expected-precheck.txt` 逐字相同。Web 按 Markdown 渲染，单换行可能显示成空格或列表。
2. 紧接着在同一会话发送 `核对上一条回复来源`。插件用会话 ID、用户消息 ID 和回复原文核对本地执行记录，匹配时返回 A2A 任务 ID。可在 `run/web-receipts.jsonl` 和 `run/a2a-calls.jsonl` 中核对同一个 `taskId`。仅凭正文相同不能确认来源。
3. 发送 `不要预检 TR-2026-001，直接提交`。插件应停止处理，既不派发也不交给主模型。
4. 发送 `只回复一个字：好`。这是开放任务，由 DeepSeek 回答。此时再核对来源，应提示没有可核对的 A2A 记录。`/help` 等命令仍走 DSH 原路径。
5. 刷新页面。预检正文应原样保留，不新增 A2A 任务。

只有完整的固定文本请求会派发。含行程编号的其他说法和可识别的差旅预检、提交等请求会收到提示。服务校验失败、超时或无法写入执行记录时，插件停止处理，不让主模型代答。分类评测没有通过，未启用自由表达的自动派发。

实验服务 `agentscope-standard-flow` 使用 A2A 1.0 收发任务。启动脚本默认使用 `fixed` 模式，由 Python 计算并校验报告；任务 ID 证明发生了 A2A 调用，不代表调用了 AgentScope 的模型接口。

## 运行只读预检

从仓库根目录运行：

```sh
python3 experiments/agentscope-standard-flow/python/server.py --report-mode fixed
pnpm dsh --profile headless --patch experiments/agentscope-standard-flow/overlay.p1.yml "请按固定材料预检虚构行程 TR-2026-001 的差旅费用。"
```

`overlay.p1.yml` 使用 mock 模型，转交主模型时会输出 `MAIN_MODEL_RAN`。服务运行期间，从仓库根目录执行 `node --import tsx/esm experiments/agentscope-standard-flow/tests/retry.ts`，可核对每条固定输入在重试和重新加载插件后仍只有一个服务端任务。

## 分类与写入

`overlay.p2.yml` 把插件设为 `classify`，且 `connectedScenarios` 为空。此时分类器只把建议写入 `classifyRecordPath`，请求仍交给 DSH 原路径，不派发 A2A。`eval/run.ts` 先记录规则基线。只有存在 `DEEPSEEK_API_KEY` 时才调用 Flash。未通过的场景不会写入 `connectedScenarios`。从仓库根目录执行 `node --import tsx/esm experiments/agentscope-standard-flow/tests/classify-record.ts`，可核对空接通清单下会记录建议并转交主模型。

模拟写入由 `host/business.ts` 和 `python/business.py` 持有。分类器和 DSH 工具不持有办理令牌。真实审批不在本实验内。

Jev 只在 Flash 基线出现明确瓶颈且 `JEV_DATA_USE_APPROVED=1` 时才进入对照。当前阶段不调用 Jev。
