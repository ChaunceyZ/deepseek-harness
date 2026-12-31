/** Verify classify mode records a proposal and still delegates when no scenario is connected. */

import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { createUserMessage, markAgentLoopRequest } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import { apply, type Config } from '../plugin/index.ts'

const dir = mkdtempSync(resolve(tmpdir(), 'classify-record-'))
const sessionId = `session-${randomUUID()}` as NonNullable<GenerateOptions['sessionId']>
const recordPath = resolve(dir, 'classify-proposals.jsonl')
const config: Config = {
  mode: 'classify',
  endpoint: 'http://127.0.0.1:8765/',
  timeoutMs: 10_000,
  fixedPrompt: '请按固定材料预检虚构行程 TR-2026-001 的差旅费用。',
  scenarioId: 'travel-expense-precheck',
  action: 'precheck',
  connectedScenarios: [],
  receiptPath: resolve(dir, 'receipts.jsonl'),
  classifyRecordPath: recordPath,
  serviceName: 'agentscope-standard-flow',
  serviceVersion: '1.0.0',
}

type Listener = (options: GenerateOptions, next: () => AsyncIterable<StreamChunk>) => AsyncIterable<StreamChunk>

let listener: Listener | undefined
apply({
  on(_event: string, fn: Listener) { listener = fn },
  logger: { warn() {} },
} as never, config)
assert.ok(listener)

async function* model(): AsyncIterable<StreamChunk> {
  yield { type: 'text-delta', index: 0, text: 'MAIN_MODEL_RAN' }
}

try {
  const text = '请按固定材料预检虚构行程 TR-2026-001 的差旅费用'
  const request = markAgentLoopRequest({
    provider: 'mock',
    model: 'mock',
    sessionId,
    messages: [createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text }] })],
  })
  let reply = ''
  for await (const chunk of listener(request, model)) {
    if (chunk.type === 'text-delta') reply += chunk.text
  }
  assert.equal(reply, 'MAIN_MODEL_RAN')
  const rows = readFileSync(recordPath, 'utf8').trim().split('\n').map(line => JSON.parse(line) as {
    text: string
    route: string
    failed: boolean
  })
  assert.equal(rows.length, 1)
  assert.equal(rows[0]?.text, text)
  assert.equal(typeof rows[0]?.route, 'string')
  console.log(`classify record-only: delegated, proposal route=${rows[0]?.route} failed=${rows[0]?.failed}`)
} finally {
  rmSync(dir, { recursive: true, force: true })
}
