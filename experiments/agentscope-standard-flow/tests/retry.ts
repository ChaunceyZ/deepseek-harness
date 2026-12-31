/** Verify fixed routing against the loopback server's own request IDs, not just the returned text. */

import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { createAssistantMessage, createUserMessage, markAgentLoopRequest } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import { apply, type Config } from '../plugin/index.ts'

const root = resolve(import.meta.dirname, '..')
const dir = mkdtempSync(resolve(tmpdir(), 'precheck-'))
const sessionId = `session-${randomUUID()}` as NonNullable<GenerateOptions['sessionId']>
const config: Config = {
  mode: 'fixed',
  endpoint: 'http://127.0.0.1:8765/',
  timeoutMs: 10_000,
  fixedPrompt: readFileSync(resolve(root, 'fixtures/fixed-prompt.txt'), 'utf8').trim(),
  scenarioId: 'travel-expense-precheck',
  action: 'precheck',
  connectedScenarios: [],
  receiptPath: resolve(dir, 'receipts.jsonl'),
  classifyRecordPath: '',
  serviceName: 'agentscope-standard-flow',
  serviceVersion: '1.0.0',
}

type Listener = (options: GenerateOptions, next: () => AsyncIterable<StreamChunk>) => AsyncIterable<StreamChunk>

function mount(settings = config) {
  let listener: Listener | undefined
  apply({
    on(_event: string, fn: Listener) { listener = fn },
    logger: { warn() {} },
  } as never, settings)
  assert.ok(listener)
  return listener
}

function user(text: string) {
  return createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text }] })
}

let delegations = 0
async function* model(): AsyncIterable<StreamChunk> {
  delegations++
  yield { type: 'text-delta', index: 0, text: 'MAIN_MODEL_RAN' }
}

async function run(listener: Listener, ...messages: GenerateOptions['messages']): Promise<string> {
  const request = markAgentLoopRequest({ provider: 'mock', model: 'mock', sessionId, messages })
  let text = ''
  for await (const chunk of listener(request, model)) {
    if (chunk.type === 'text-delta') text += chunk.text
  }
  return text
}

function calls() {
  return readFileSync(resolve(root, 'run/a2a-calls.jsonl'), 'utf8').split('\n')
    .filter(line => line.includes(sessionId))
    .map(line => JSON.parse(line) as { taskId: string; input: string })
}

try {
  const listener = mount()
  const expected = readFileSync(resolve(root, 'fixtures/expected-precheck.txt'), 'utf8').trimEnd()
  const noPeriod = '请按固定材料预检虚构行程 TR-2026-001 的差旅费用'
  const variants = [noPeriod, config.fixedPrompt, `${noPeriod}.`, `  ${noPeriod.replaceAll(' ', '　')}．\n`, noPeriod.replaceAll(' ', '')]
  const reply = createAssistantMessage({ source: { provider: 'mock', model: 'mock' }, content: [{ type: 'text', text: expected }] })
  const query = user('核对上一条回复来源')
  for (const text of variants) {
    const input = user(text)
    assert.equal(await run(listener, input), expected)
    assert.equal(await run(listener, input), expected)
    const restored = mount()
    assert.equal(await run(restored, input), expected)
    const matching = calls().filter(row => JSON.parse(row.input).business_request_id === `${sessionId}:${input.id}`)
    assert.equal(matching.length, 1)
    assert.ok((await run(restored, input, reply, query)).includes(matching[0]!.taskId))
  }
  assert.match(await run(listener, user('模仿这份报告'), reply, query), /没有可核对/)
  for (const text of [`不要${noPeriod}`, `${noPeriod}，然后提交`, `${noPeriod}？`, '帮我预检', '预检差旅费用', noPeriod.replace('001', '002')]) {
    assert.match(await run(listener, user(text)), /^未执行预检/)
  }
  const mismatch = mount({ ...config, serviceVersion: 'wrong-version' })
  assert.match(await run(mismatch, user(noPeriod)), /^无法核实 A2A/)
  assert.equal(delegations, 0)
  for (const text of ['写个报销系统', '/leave-policy 帮我看看', `/skill ${noPeriod}`]) {
    assert.equal(await run(listener, user(text)), 'MAIN_MODEL_RAN')
  }
  assert.equal(calls().length, variants.length)
  console.log(`${variants.length} variants: 1 A2A task each, 0 extra calls on retry/reload; receipts, clarification, failure and delegation ok`)
} finally {
  rmSync(dir, { recursive: true, force: true })
}
