/** A repeated loop request for the same user message must not call A2A again. */

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { markAgentLoopRequest } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import { apply, type Config } from '../plugin/index.ts'

const root = resolve(import.meta.dirname, '..')
const config: Config = {
  mode: 'fixed',
  endpoint: 'http://127.0.0.1:8765/',
  fixedPrompt: readFileSync(resolve(root, 'fixtures/fixed-prompt.txt'), 'utf8').trim(),
  scenarioId: 'travel-expense-precheck',
  action: 'precheck',
  connectedScenarios: [],
  provenancePath: resolve(root, 'run/retry-provenance.jsonl'),
  serviceName: 'agentscope-standard-flow',
  serviceVersion: '1.0.0',
}

let listener: ((options: GenerateOptions, next: () => AsyncIterable<StreamChunk>) => AsyncIterable<StreamChunk>) | undefined
apply({
  on(_event: string, fn: typeof listener) {
    listener = fn
  },
} as never, config)
if (listener === undefined) throw new Error('plugin did not register llm/stream')

const request = markAgentLoopRequest({
  provider: 'mock',
  model: 'mock',
  sessionId: 'session-retry' as GenerateOptions['sessionId'],
  messages: [{
    id: 'msg-retry',
    role: 'user',
    source: { kind: 'user' },
    content: [{ type: 'text', text: config.fixedPrompt }],
  }],
} as GenerateOptions)

async function collect(stream: AsyncIterable<StreamChunk>): Promise<string> {
  let text = ''
  for await (const chunk of stream) {
    if (chunk.type === 'text-delta') text += chunk.text
  }
  return text
}

function callCount(): number {
  return readFileSync(resolve(root, 'run/a2a-calls.jsonl'), 'utf8').trim().split('\n').filter(Boolean).length
}

const before = callCount()
const first = await collect(listener(request, async function* () { yield { type: 'finish', reason: { kind: 'stop' } } }))
const second = await collect(listener(request, async function* () { yield { type: 'finish', reason: { kind: 'stop' } } }))
const after = callCount()
const expected = readFileSync(resolve(root, 'fixtures/expected-precheck.txt'), 'utf8').replace(/\n$/, '')
if (first !== expected || second !== expected) throw new Error('retry text mismatch')
if (after !== before + 1) throw new Error(`retry dispatched again: ${before} -> ${after}`)
console.log('retry ok')
