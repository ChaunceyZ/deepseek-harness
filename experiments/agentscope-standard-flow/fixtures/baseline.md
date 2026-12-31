# 普通 DSH 对照

输入：`请按固定材料预检虚构行程 TR-2026-001 的差旅费用。`

未加载实验插件时，助手正文是主模型输出。本次无密钥对照使用 mock 路由，正文为 `MAIN_MODEL_RAN`。加载只读插件后，同一输入的正文是 `expected-precheck.txt`，且 AgentScope 调用次数增加 1。

真实 `deepseek-flash` 对照需要 `DEEPSEEK_API_KEY`。当前环境没有该密钥，因此没有记录真实模型的自主规划结果。
