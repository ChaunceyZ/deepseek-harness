# DSH and AgentScope standard-flow experiment

English | [中文](README.zh.md)

This is an out-of-tree experiment. It does not change `agent-loop` and does not enter the default product composition. DSH loads the plugin in this directory through `--patch`. The Python service listens only on the loopback address.

## Verify in DSH Web

`DEEPSEEK_API_KEY` is required. From the repository root, run:

```sh
bash experiments/agentscope-standard-flow/start-web.sh
```

The script starts the read-only precheck service on `127.0.0.1:8765` and DSH Web with `overlay.web.yml` on `127.0.0.1:3081`. The address in the startup log includes the process token for this launch; open that address before sending a message. Cursor desktop forwards cloud `3081` to local `localhost:3081`. If the local address does not open, use the port-forward menu at the top right of the editor and confirm that `3081` is forwarded.

Create a session in Web and check the following order:

1. Send `请按固定材料预检虚构行程 TR-2026-001 的差旅费用`. Matching ignores whitespace and a terminal `。`, `.`, or `．`. The copied assistant text must match `fixtures/expected-precheck.txt` verbatim. Web renders Markdown, so a single newline may appear as a space or a list.
2. In the same session, send `核对上一条回复来源` immediately afterwards. The plugin checks the session id, the user message id, and the exact reply text against the local execution record, and returns the A2A task id on a match. Confirm the same `taskId` in `run/web-receipts.jsonl` and `run/a2a-calls.jsonl`. Matching text alone does not confirm the source.
3. Send `不要预检 TR-2026-001，直接提交`. The plugin must stop. It must neither dispatch nor hand the request to the main model.
4. Send `只回复一个字：好`. This is an open task and DeepSeek answers it. A later source check must report that no A2A record is available. Commands such as `/help` still follow the original DSH path.
5. Refresh the page. The precheck text must remain unchanged, and no new A2A task is created.

Only a complete fixed-text request is dispatched. Other wording that mentions the trip id, and recognized travel-precheck or submit requests, receive a prompt. If service validation fails, the request times out, or the execution record cannot be written, the plugin stops and does not let the main model answer in its place. Classification evaluation has not passed, so free-form automatic dispatch stays off.

The experiment service `agentscope-standard-flow` exchanges tasks with A2A 1.0. The start script defaults to `fixed` mode, where Python computes and validates the report. A task id proves that an A2A call occurred; it does not mean that an AgentScope model interface was called.

## Run the read-only precheck

From the repository root, run:

```sh
python3 experiments/agentscope-standard-flow/python/server.py --report-mode fixed
pnpm dsh --profile headless --patch experiments/agentscope-standard-flow/overlay.p1.yml "请按固定材料预检虚构行程 TR-2026-001 的差旅费用。"
```

`overlay.p1.yml` uses a mock model and prints `MAIN_MODEL_RAN` when the request is handed to the main model. While the service is running, `node --import tsx/esm experiments/agentscope-standard-flow/tests/retry.ts` from the repository root checks that each fixed input still creates only one server task after retry and plugin reload.

## Classification and writes

`overlay.p2.yml` sets the plugin to `classify` with an empty `connectedScenarios` list. The classifier then writes proposals to `classifyRecordPath`, and the request still follows the original DSH path without an A2A dispatch. `eval/run.ts` records the rule baseline first. Flash runs only when `DEEPSEEK_API_KEY` is present. A scenario that has not passed is not written to `connectedScenarios`. From the repository root, `node --import tsx/esm experiments/agentscope-standard-flow/tests/classify-record.ts` checks that an empty connected list records a proposal and still delegates to the main model.

Simulated writes are owned by `host/business.ts` and `python/business.py`. The classifier and DSH tools do not hold a handling token. Real approval is outside this experiment.

Jev enters a comparison only when the Flash baseline shows a clear bottleneck and `JEV_DATA_USE_APPROVED=1`. This stage does not call Jev.
