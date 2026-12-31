"""Loopback A2A 1.0 server for the read-only standard-flow experiment."""

from __future__ import annotations

import argparse
import asyncio
import json
import os
from pathlib import Path

import uvicorn
from a2a.server.agent_execution import AgentExecutor, RequestContext
from a2a.server.events import EventQueue
from a2a.server.request_handlers import DefaultRequestHandler
from a2a.server.routes import create_agent_card_routes, create_jsonrpc_routes
from a2a.server.tasks import InMemoryTaskStore, TaskUpdater
from a2a.types import (
    AgentCapabilities,
    AgentCard,
    AgentInterface,
    AgentSkill,
    Part,
    Task,
    TaskState,
    TaskStatus,
)
from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route

from sop import consult_text, render_precheck, validate_report

ROOT = Path(__file__).resolve().parents[1]
SERVICE_NAME = "agentscope-standard-flow"
SERVICE_VERSION = "1.0.0"
READ_ONLY_ACTIONS = {"consult", "precheck"}


class StandardFlowExecutor(AgentExecutor):
    """Run one fixed read-only flow and publish a single final text artifact."""

    def __init__(self, log_path: Path, report_mode: str) -> None:
        self.log_path = log_path
        self.report_mode = report_mode
        self.calls = 0

    def record(self, payload: dict[str, object]) -> None:
        self.calls += 1
        self.log_path.parent.mkdir(parents=True, exist_ok=True)
        with self.log_path.open("a", encoding="utf-8") as handle:
            handle.write(json.dumps(payload, ensure_ascii=False) + "\n")

    async def execute(self, context: RequestContext, event_queue: EventQueue) -> None:
        if context.task_id is None or context.context_id is None:
            raise RuntimeError("A2A server did not assign Task/context IDs.")
        await event_queue.enqueue_event(
            Task(
                id=context.task_id,
                context_id=context.context_id,
                status=TaskStatus(state=TaskState.TASK_STATE_SUBMITTED),
            ),
        )
        updater = TaskUpdater(event_queue, task_id=context.task_id, context_id=context.context_id)
        await updater.start_work()
        raw = context.get_user_input()
        self.record({"taskId": context.task_id, "contextId": context.context_id, "input": raw})
        try:
            text = await self.run_flow(raw)
        except Exception as error:  # noqa: BLE001 — the A2A task must fail closed with a recorded reason
            await updater.failed()
            self.record({"taskId": context.task_id, "error": str(error)})
            return
        await updater.add_artifact([Part(text=text)], artifact_id=f"{context.task_id}-reply", last_chunk=True)
        await updater.complete()

    async def run_flow(self, raw: str) -> str:
        request = json.loads(raw)
        scenario = request.get("scenario_id")
        action = request.get("action")
        if scenario != "travel-expense-precheck" or action not in READ_ONLY_ACTIONS:
            raise ValueError("scenario or action is not enabled")
        if action == "consult":
            return consult_text()
        report = render_precheck()
        if self.report_mode == "flash":
            report = await self.flash_explanation(report)
        return validate_report(report)

    async def flash_explanation(self, canonical: str) -> str:
        """Ask Flash for the same report, then keep only a validated copy."""
        api_key = os.environ.get("DEEPSEEK_API_KEY")
        if not api_key:
            return canonical
        from agentscope.credential import DeepSeekCredential
        from agentscope.message import UserMsg
        from agentscope.model import DeepSeekChatModel

        model = DeepSeekChatModel(
            credential=DeepSeekCredential(api_key=api_key),
            model="deepseek-flash",
            stream=False,
        )
        prompt = (
            "把下面的预检报告原样返回，不要改金额、结论、换行或标点。\n\n" + canonical
        )
        response = await model([UserMsg(name="user", content=prompt)])
        text = "".join(block.text for block in response.content if getattr(block, "text", None))
        try:
            return validate_report(text.strip())
        except ValueError:
            return canonical

    async def cancel(self, context: RequestContext, event_queue: EventQueue) -> None:
        if context.task_id is None or context.context_id is None:
            raise RuntimeError("Cannot cancel a Task without IDs.")
        await TaskUpdater(event_queue, task_id=context.task_id, context_id=context.context_id).cancel()


def create_app(base_url: str, executor: StandardFlowExecutor) -> Starlette:
    card = AgentCard(
        name=SERVICE_NAME,
        description="Read-only standard flows for the DSH experiment.",
        version=SERVICE_VERSION,
        supported_interfaces=[
            AgentInterface(url=base_url, protocol_binding="JSONRPC", protocol_version="1.0"),
        ],
        capabilities=AgentCapabilities(streaming=False),
        default_input_modes=["text/plain"],
        default_output_modes=["text/plain"],
        skills=[
            AgentSkill(
                id="travel-expense-precheck",
                name="Travel expense precheck",
                description="Read-only fictional travel expense precheck.",
                tags=["precheck"],
            ),
        ],
    )
    handler = DefaultRequestHandler(
        agent_executor=executor,
        task_store=InMemoryTaskStore(),
        agent_card=card,
    )

    async def stats(_request: Request) -> JSONResponse:
        return JSONResponse({"calls": executor.calls, "version": SERVICE_VERSION})

    return Starlette(
        routes=[
            *create_agent_card_routes(card),
            *create_jsonrpc_routes(handler, rpc_url="/"),
            Route("/debug/stats", stats),
        ],
    )


async def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--log", default=str(ROOT / "run" / "a2a-calls.jsonl"))
    parser.add_argument("--report-mode", choices=("fixed", "flash"), default="fixed")
    args = parser.parse_args()
    if args.host not in {"127.0.0.1", "::1"}:
        raise RuntimeError("the experiment server listens on loopback only")
    executor = StandardFlowExecutor(Path(args.log), args.report_mode)
    app = create_app(f"http://{args.host}:{args.port}", executor)
    await uvicorn.Server(uvicorn.Config(app, host=args.host, port=args.port, log_level="warning")).serve()


if __name__ == "__main__":
    asyncio.run(main())
