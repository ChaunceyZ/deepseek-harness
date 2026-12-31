/**
 * Out-of-tree Cordis plugin for the read-only AgentScope experiment.
 * It short-circuits only a marked top-level loop request. Other calls delegate with next().
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { isAgentLoopRequest } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import { classifyWithFlash } from '../eval/classify.ts'

export const name = 'agentscope-standard-flow'
export const inject = ['llm']

/** Experiment plugin settings. Deployment values stay in the overlay. */
export interface Config {
  /** `fixed` uses the fixture prompt. `classify` stays off until a scenario is listed. */
  mode: 'fixed' | 'classify' | 'off'
  /** Loopback A2A JSON-RPC endpoint. */
  endpoint: string
  /** Exact user text that selects the read-only precheck in fixed mode. */
  fixedPrompt: string
  /** Scenario enabled for the fixed path. */
  scenarioId: string
  /** Read-only action enabled for the fixed path. */
  action: string
  /** Scenarios allowed to dispatch after classification. Empty means classification cannot dispatch. */
  connectedScenarios: string[]
  /** Sidecar log of the real executor. The assistant source still names the DSH route. */
  provenancePath: string
  /** Expected Agent Card name. */
  serviceName: string
  /** Expected Agent Card version. */
  serviceVersion: string
}

export const Config: z<Config> = z.object({
  mode: z.union(['fixed', 'classify', 'off'] as const).default('off'),
  endpoint: z.string().default('http://127.0.0.1:8765/'),
  fixedPrompt: z.string().default(''),
  scenarioId: z.string().default('travel-expense-precheck'),
  action: z.string().default('precheck'),
  connectedScenarios: z.array(z.string()).default([]),
  provenancePath: z.string().default(''),
  serviceName: z.string().default('agentscope-standard-flow'),
  serviceVersion: z.string().default('1.0.0'),
})

interface ProvenanceRecord {
  key: string
  text: string
  taskId: string
  executor: 'agentscope'
}

const dispatched = new Map<string, ProvenanceRecord>()

function textOf(content: readonly { type: string; text?: string }[]): string {
  return content.filter(block => block.type === 'text').map(block => block.text ?? '').join('')
}

/** Return the current top-level user text, or undefined when this call is not a fresh user turn. */
export function topLevelUserText(options: GenerateOptions): { id: string; text: string } | undefined {
  let found: { id: string; text: string } | undefined
  let index = -1
  for (const [messageIndex, message] of options.messages.entries()) {
    if (message.role !== 'user') continue
    if (!('source' in message) || message.source === undefined || message.source.kind !== 'user') continue
    if (!('id' in message) || typeof message.id !== 'string') continue
    found = { id: message.id, text: textOf(message.content) }
    index = messageIndex
  }
  if (found === undefined) return undefined
  const later = options.messages.slice(index + 1)
  if (later.some(message => message.role === 'assistant' || message.role === 'tool')) return undefined
  return found
}

function loadProvenance(path: string): void {
  if (path === '' || dispatched.size > 0) return
  try {
    const raw = readFileSync(path, 'utf8')
    for (const line of raw.split('\n')) {
      if (line === '') continue
      const record = JSON.parse(line) as ProvenanceRecord
      dispatched.set(record.key, record)
    }
  } catch (error) {
    // Missing sidecar means this process has not dispatched yet.
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
}

function saveProvenance(path: string, record: ProvenanceRecord): void {
  dispatched.set(record.key, record)
  if (path === '') return
  mkdirSync(dirname(path), { recursive: true })
  const lines = [...dispatched.values()].map(item => JSON.stringify(item)).join('\n')
  writeFileSync(path, lines === '' ? '' : `${lines}\n`)
}

async function rpc(endpoint: string, method: string, params: unknown): Promise<unknown> {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'A2A-Version': '1.0' },
    body: JSON.stringify({ jsonrpc: '2.0', id: method, method, params }),
  })
  if (!response.ok) throw new Error(`A2A HTTP ${response.status}`)
  const body = await response.json() as { error?: { message?: string }; result?: unknown }
  if (body.error !== undefined) throw new Error(body.error.message ?? 'A2A error')
  return body.result
}

function taskText(task: {
  status?: { state?: string }
  artifacts?: { parts?: { text?: string }[] }[]
}): string | undefined {
  const parts = task.artifacts?.[0]?.parts ?? []
  const text = parts.map(part => part.text ?? '').join('')
  return text === '' ? undefined : text
}

async function readCard(endpoint: string, name: string, version: string): Promise<void> {
  const cardUrl = new URL('/.well-known/agent-card.json', endpoint)
  const response = await fetch(cardUrl)
  if (!response.ok) throw new Error(`agent card HTTP ${response.status}`)
  const card = await response.json() as { name?: string; version?: string }
  if (card.name !== name || card.version !== version) {
    throw new Error('agent card does not match the configured service')
  }
}

/** Send one read-only request and return the validated final artifact text. */
export async function sendReadOnly(config: Config, requestId: string): Promise<{ text: string; taskId: string }> {
  await readCard(config.endpoint, config.serviceName, config.serviceVersion)
  const payload = {
    scenario_id: config.scenarioId,
    action: config.action,
    business_request_id: requestId,
  }
  const result = await rpc(config.endpoint, 'SendMessage', {
    message: {
      role: 'ROLE_USER',
      messageId: requestId,
      parts: [{ text: JSON.stringify(payload) }],
    },
    configuration: { returnImmediately: false },
  }) as { task?: { id?: string; status?: { state?: string }; artifacts?: { parts?: { text?: string }[] }[] } }
  let task = result.task
  if (task?.id === undefined) throw new Error('A2A SendMessage did not return a Task')
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const state = task.status?.state
    if (state === 'TASK_STATE_COMPLETED' || state === 'completed') {
      const text = taskText(task)
      if (text === undefined) throw new Error('completed task has no final text')
      return { text, taskId: task.id }
    }
    if (state === 'TASK_STATE_FAILED' || state === 'TASK_STATE_CANCELED' || state === 'failed') {
      throw new Error(`A2A task ended in ${state}`)
    }
    await new Promise(resolve => setTimeout(resolve, 50))
    const polled = await rpc(config.endpoint, 'GetTask', { id: task.id }) as typeof task
    task = polled
  }
  throw new Error('A2A task did not finish within the bounded poll')
}

async function* verbatim(text: string): AsyncIterable<StreamChunk> {
  yield { type: 'block-start', index: 0, blockType: 'text' }
  yield { type: 'text-delta', index: 0, text }
  yield { type: 'block-end', index: 0, block: { type: 'text', text } }
  yield { type: 'finish', reason: { kind: 'stop' } }
}

/**
 * Mount the read-only interceptor.
 * @param ctx - plugin context.
 * @param config - validated experiment settings.
 */
export function apply(ctx: Context, config: Config): void {
  ctx.on('llm/stream', (options, next) => {
    if (config.mode === 'off') return next()
    if (process.env.DSH_SNAPSHOT === 'replay') return next()
    if (!isAgentLoopRequest(options)) return next()
    if (options.purpose !== undefined) return next()
    const user = topLevelUserText(options)
    if (user === undefined) return next()
    if (user.text.startsWith('/')) return next()
    const sessionId = options.sessionId ?? 'no-session'
    const key = `${sessionId}:${user.id}`
    loadProvenance(config.provenancePath)
    const existing = dispatched.get(key)
    if (existing !== undefined) return verbatim(existing.text)
    if (config.mode === 'fixed') {
      if (user.text !== config.fixedPrompt) return next()
    } else if (config.mode === 'classify') {
      if (config.connectedScenarios.length === 0) return next()
    } else {
      return next()
    }
    return (async function* () {
      let scenarioId = config.scenarioId
      let action = config.action
      if (config.mode === 'classify') {
        const apiKey = process.env.DEEPSEEK_API_KEY
        if (apiKey === undefined || apiKey === '') {
          yield* verbatim('分类服务不可用，已停止自动处理。')
          return
        }
        const classified = await classifyWithFlash(user.text, apiKey)
        if (classified.failed || classified.route === 'clarify') {
          yield* verbatim('需要确认场景和动作后才能继续，已停止自动处理。')
          return
        }
        if (classified.route === 'general') {
          yield* next()
          return
        }
        if (classified.scenario_id === null || classified.action === null || !config.connectedScenarios.includes(classified.scenario_id)) {
          yield* next()
          return
        }
        scenarioId = classified.scenario_id
        action = classified.action
      }
      if (action !== 'consult' && action !== 'precheck') {
        yield* verbatim('该动作不能自动办理，已停止。')
        return
      }
      const remote = await sendReadOnly({ ...config, scenarioId, action }, key)
      saveProvenance(config.provenancePath, {
        key,
        text: remote.text,
        taskId: remote.taskId,
        executor: 'agentscope',
      })
      yield* verbatim(remote.text)
    })()
  })
}
