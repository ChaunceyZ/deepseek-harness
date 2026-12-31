/**
 * Out-of-tree Cordis plugin for the read-only AgentScope experiment.
 * It short-circuits only a marked top-level loop request. Other calls delegate with next().
 */

import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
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
  /** `fixed` uses the fixture prompt. `classify` records proposals until a scenario is listed. */
  mode: 'fixed' | 'classify' | 'off'
  /** Loopback A2A JSON-RPC endpoint. */
  endpoint: string
  /** Total budget for the service card, dispatch and status queries. */
  timeoutMs: number
  /** Reference phrase for the fixed trial, ignoring whitespace and terminal full stops. */
  fixedPrompt: string
  /** Scenario enabled for the fixed path. */
  scenarioId: string
  /** Read-only action enabled for the fixed path. */
  action: string
  /** Scenarios allowed to dispatch after classification. Empty means classification cannot dispatch. */
  connectedScenarios: string[]
  /** Sidecar log of the real executor. The assistant source still names the DSH route. */
  receiptPath: string
  /** Sidecar log of classification proposals. Empty disables recording. */
  classifyRecordPath: string
  /** Expected Agent Card name. */
  serviceName: string
  /** Expected Agent Card version. */
  serviceVersion: string
}

export const Config: z<Config> = z.object({
  mode: z.union(['fixed', 'classify', 'off'] as const).default('off'),
  endpoint: z.string().default('http://127.0.0.1:8765/'),
  timeoutMs: z.number().step(1).min(1).max(2 ** 31 - 1).default(10_000),
  fixedPrompt: z.string().default(''),
  scenarioId: z.string().default('travel-expense-precheck'),
  action: z.string().default('precheck'),
  connectedScenarios: z.array(z.string()).default([]),
  receiptPath: z.string().default(''),
  classifyRecordPath: z.string().default(''),
  serviceName: z.string().default('agentscope-standard-flow'),
  serviceVersion: z.string().default('1.0.0'),
})

interface Receipt {
  key: string
  text: string
  taskId: string
  executor: 'agentscope'
}

function textOf(content: readonly { type: string; text?: string }[]): string {
  return content.filter(block => block.type === 'text').map(block => block.text ?? '').join('')
}

function fixedPhrase(text: string): string {
  return text.replace(/\s+/gu, '').replace(/[。．.]+$/u, '')
}

// Only the complete fixture phrase authorizes dispatch. A trip reference or a
// related precheck request alone can stop delegation, never authorize it.
function needsClarification(text: string): boolean {
  if (/TR[-‐‑–—－]?\d{4}[-‐‑–—－]?\d+/iu.test(text)) return true
  if (/^(?:请)?(?:帮我)?预检$/u.test(text)) return true
  return /差旅|报销|固定材料/u.test(text) && /预检|预审|合规|提交|撤销/u.test(text)
}

function userBefore(options: GenerateOptions, end: number) {
  for (let index = end - 1; index >= 0; index--) {
    const message = options.messages[index]!
    if (message.role === 'assistant' || message.role === 'tool') return undefined
    if (message.role !== 'user') continue
    if (!('source' in message) || message.source === undefined || message.source.kind !== 'user') continue
    if (!('id' in message) || typeof message.id !== 'string') continue
    return { id: message.id, text: textOf(message.content), index, textOnly: message.content.every(block => block.type === 'text') }
  }
}

/**
 * @param options - Marked loop request, including any trailing context messages.
 * @returns The latest admitted user input, or undefined for a continuation.
 */
export function topLevelUserText(options: GenerateOptions) {
  return userBefore(options, options.messages.length)
}

function loadReceipts(path: string): Map<string, Receipt> {
  const dispatched = new Map<string, Receipt>()
  if (path === '') return dispatched
  try {
    const raw = readFileSync(path, 'utf8')
    for (const line of raw.split('\n')) {
      if (line === '') continue
      const record = JSON.parse(line) as Receipt
      if (record.executor !== 'agentscope' || typeof record.key !== 'string' || typeof record.text !== 'string'
        || typeof record.taskId !== 'string' || !record.taskId) throw new Error('Invalid A2A receipt')
      dispatched.set(record.key, record)
    }
  } catch (error) {
    // Missing sidecar means this process has not dispatched yet.
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  return dispatched
}

function previousReceipt(options: GenerateOptions, index: number, records: ReadonlyMap<string, Receipt>): string {
  const replyIndex = options.messages.findLastIndex((m, i) => i < index && m.role === 'assistant')
  const previous = userBefore(options, replyIndex)
  const reply = options.messages[replyIndex]
  if (previous && reply?.role === 'assistant' && options.sessionId) {
    const record = records.get(`${options.sessionId}:${previous.id}`)
    if (record && record.text === textOf(reply.content)) {
      return `上一条回复来自 A2A 预检服务（agentscope-standard-flow）。\n\n任务 ID：\`${record.taskId}\``
    }
  }
  return '上一条回复没有可核对的 A2A 执行记录，不能确认来自预检服务。'
}

async function rpc(endpoint: string, method: string, params: unknown, signal: AbortSignal): Promise<unknown> {
  const response = await fetch(endpoint, {
    signal,
    redirect: 'error',
    method: 'POST',
    headers: { 'content-type': 'application/json', 'A2A-Version': '1.0' },
    body: JSON.stringify({ jsonrpc: '2.0', id: method, method, params }),
  })
  if (!response.ok) throw new Error(`A2A HTTP ${response.status}`)
  const body = await response.json() as { error?: { message?: string }; result?: unknown }
  if (body.error !== undefined) throw new Error(body.error.message ?? 'A2A error')
  return body.result
}

interface Task {
  id?: string
  status?: { state?: string }
  artifacts?: { parts?: { text?: string }[] }[]
}

function taskText(task: Task): string | undefined {
  if (!Array.isArray(task.artifacts) || task.artifacts.length !== 1) return undefined
  const parts = task.artifacts[0]?.parts
  if (!Array.isArray(parts) || parts.some(part => typeof part.text !== 'string')) return undefined
  const text = parts.map(part => part.text).join('')
  return text.trim() === '' ? undefined : text
}

async function readCard(endpoint: string, name: string, version: string, signal: AbortSignal): Promise<void> {
  const cardUrl = new URL('/.well-known/agent-card.json', endpoint)
  const response = await fetch(cardUrl, { signal, redirect: 'error' })
  if (!response.ok) throw new Error(`agent card HTTP ${response.status}`)
  const card = await response.json() as { name?: string; version?: string }
  if (card.name !== name || card.version !== version) {
    throw new Error('agent card does not match the configured service')
  }
}

/**
 * @param config - Read-only flow and expected loopback service.
 * @param requestId - Session and admitted message identity.
 * @param cancellation - Cancellation of the originating turn.
 * @returns The completed task ID and its final artifact, without rewriting.
 */
export async function sendReadOnly(config: Config, requestId: string, cancellation?: AbortSignal): Promise<{ text: string; taskId: string }> {
  const deadline = AbortSignal.timeout(config.timeoutMs)
  const signal = cancellation ? AbortSignal.any([cancellation, deadline]) : deadline
  await readCard(config.endpoint, config.serviceName, config.serviceVersion, signal)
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
  }, signal) as { task?: Task }
  const taskId = result.task?.id
  if (!result.task || typeof taskId !== 'string' || !taskId) throw new Error('A2A SendMessage did not return a Task')
  let task = result.task
  for (let attempt = 0; attempt < 8; attempt += 1) {
    if (task.id !== taskId) throw new Error('A2A returned a different Task')
    const state = task.status?.state
    if (state === 'TASK_STATE_COMPLETED' || state === 'completed') {
      const text = taskText(task)
      if (text === undefined) throw new Error('completed task has no final text')
      return { text, taskId }
    }
    if (state === 'TASK_STATE_FAILED' || state === 'TASK_STATE_CANCELED' || state === 'failed') {
      throw new Error(`A2A task ended in ${state}`)
    }
    await new Promise(resolve => setTimeout(resolve, 50))
    task = await rpc(config.endpoint, 'GetTask', { id: taskId }, signal) as Task
  }
  throw new Error('A2A task did not finish within the bounded poll')
}

async function* recordProposal(
  ctx: Context,
  config: Config,
  key: string,
  text: string,
  next: () => AsyncIterable<StreamChunk>,
): AsyncIterable<StreamChunk> {
  const apiKey = process.env.DEEPSEEK_API_KEY
  const classified = apiKey === undefined || apiKey === ''
    ? { route: 'clarify' as const, scenario_id: null, action: null, failed: true, latencyMs: 0 }
    : await classifyWithFlash(text, apiKey)
  if (config.classifyRecordPath) {
    mkdirSync(dirname(config.classifyRecordPath), { recursive: true })
    appendFileSync(config.classifyRecordPath, `${JSON.stringify({
      key,
      text,
      route: classified.route,
      scenario_id: classified.scenario_id,
      action: classified.action,
      failed: classified.failed,
      latencyMs: classified.latencyMs,
    })}\n`, { mode: 0o600 })
  }
  if (classified.failed) ctx.logger.warn('classification proposal failed for %s', key)
  yield* next()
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
  if (config.mode === 'off') return
  const dispatched = loadReceipts(config.receiptPath)
  const prompt = fixedPhrase(config.fixedPrompt)
  ctx.on('llm/stream', (options, next) => {
    if (process.env.DSH_SNAPSHOT === 'replay') return next()
    if (!isAgentLoopRequest(options)) return next()
    if (options.purpose !== undefined) return next()
    const user = topLevelUserText(options)
    if (user === undefined) return next()
    if (user.text.trimStart().startsWith('/')) return next()
    const sessionId = options.sessionId ?? 'no-session'
    const key = `${sessionId}:${user.id}`
    const existing = dispatched.get(key)
    if (existing !== undefined) return verbatim(existing.text)
    if (config.mode === 'fixed') {
      const phrase = fixedPhrase(user.text)
      if (phrase === '核对上一条回复来源') return verbatim(previousReceipt(options, user.index, dispatched))
      if (!prompt || phrase !== prompt || !user.textOnly) {
        if (phrase !== prompt && !needsClarification(phrase)) return next()
        return verbatim(`未执行预检，也未提交。此实验只支持固定材料的只读预检。如需预检，请单独发送：\n\n${config.fixedPrompt}`)
      }
    } else if (config.mode === 'classify') {
      if (config.connectedScenarios.length === 0) {
        return recordProposal(ctx, config, key, user.text, next)
      }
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
      let record: Receipt
      try {
        const remote = await sendReadOnly({ ...config, scenarioId, action }, key, options.signal)
        record = { key, ...remote, executor: 'agentscope' }
        if (config.receiptPath) {
          mkdirSync(dirname(config.receiptPath), { recursive: true })
          appendFileSync(config.receiptPath, `${JSON.stringify(record)}\n`, { mode: 0o600 })
        }
      } catch (error) {
        options.signal?.throwIfAborted()
        ctx.logger.warn('A2A request or receipt failed: %o', error)
        yield* verbatim('无法核实 A2A 预检结果，已停止处理。请检查预检服务和执行记录。')
        return
      }
      dispatched.set(key, record)
      yield* verbatim(record.text)
    })()
  })
}
