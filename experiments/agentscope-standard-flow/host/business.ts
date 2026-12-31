/**
 * Host business dispatcher for the mock ledger.
 * Write calls stay here. The classifier and DSH tools do not receive the business token.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export interface TaskRecord {
  taskId: string
  contextId: string
  sessionId: string
  requestId: string
  action: 'submit' | 'revoke'
  params: Record<string, string>
  state: 'awaiting-confirmation' | 'awaiting-input' | 'completed' | 'failed' | 'canceled' | 'unknown'
  confirmed: boolean
}

export interface HostState {
  tasks: Record<string, TaskRecord>
}

const TOKEN = 'experiment-business-token'

/** Load durable host task state. */
export function loadState(path: string): HostState {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as HostState
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { tasks: {} }
    throw error
  }
}

/** Persist host task state before a write is sent. */
export function saveState(path: string, state: HostState): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify(state, null, 2)}\n`)
}

async function business(base: string, path: string, body?: unknown, token = TOKEN): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await fetch(`${base}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      'content-type': 'application/json',
      ...token === '' ? {} : { authorization: `Bearer ${token}` },
    },
    ...body === undefined ? {} : { body: JSON.stringify(body) },
  })
  return { status: response.status, body: await response.json() as Record<string, unknown> }
}

/** Create a write task that cannot execute until the user confirms the same object and parameters. */
export function proposeWrite(state: HostState, input: Omit<TaskRecord, 'state' | 'confirmed'>): TaskRecord {
  const task: TaskRecord = { ...input, state: 'awaiting-confirmation', confirmed: false }
  state.tasks[task.taskId] = task
  return task
}

/** Bind a follow-up only when the session owns the waiting task. */
export function bindFollowUp(state: HostState, sessionId: string, taskId: string): TaskRecord {
  const task = state.tasks[taskId]
  if (task === undefined) throw new Error('unknown task')
  if (task.sessionId !== sessionId) throw new Error('follow-up belongs to another session')
  if (task.state !== 'awaiting-input' && task.state !== 'awaiting-confirmation') {
    throw new Error('terminal task cannot accept a follow-up')
  }
  return task
}

/**
 * Execute a confirmed write. A lost response is resolved by reading the ledger, not by sending again.
 * @returns the task after the business service answers or the outcome stays unknown.
 */
export async function confirmAndSubmit(
  statePath: string,
  businessBase: string,
  taskId: string,
  confirmation: { requestId: string; params: Record<string, string> },
  options?: { dropResponse?: boolean; authorized?: boolean },
): Promise<TaskRecord> {
  const state = loadState(statePath)
  const task = state.tasks[taskId]
  if (task === undefined) throw new Error('unknown task')
  if (task.state === 'completed') return task
  if (task.requestId !== confirmation.requestId || JSON.stringify(task.params) !== JSON.stringify(confirmation.params)) {
    throw new Error('confirmation does not match the proposed object and parameters')
  }
  task.confirmed = true
  saveState(statePath, state)
  const health = await business(businessBase, '/health')
  if (health.body.available !== true) {
    task.state = 'failed'
    saveState(statePath, state)
    return task
  }
  if (health.body.cardVersion !== '1.0.0') {
    task.state = 'failed'
    saveState(statePath, state)
    return task
  }
  try {
    const result = await business(
      businessBase,
      task.action === 'submit' ? '/submit' : '/revoke',
      { requestId: task.requestId, params: task.params },
      options?.authorized === false ? '' : TOKEN,
    )
    if (options?.dropResponse) {
      task.state = 'unknown'
      saveState(statePath, state)
      return reconcile(statePath, businessBase, taskId)
    }
    task.state = result.status === 200 && result.body.ok === true ? 'completed' : 'failed'
  } catch (error) {
    task.state = 'unknown'
    saveState(statePath, state)
    throw error
  }
  saveState(statePath, state)
  return task
}

/** After a timeout or lost response, read the ledger. Unknown outcomes stay unknown. */
export async function reconcile(statePath: string, businessBase: string, taskId: string): Promise<TaskRecord> {
  const state = loadState(statePath)
  const task = state.tasks[taskId]
  if (task === undefined) throw new Error('unknown task')
  const ledger = await business(businessBase, '/ledger')
  const records = ledger.body.records as Record<string, { params: Record<string, string>; status: string }>
  const record = records[task.requestId]
  if (record !== undefined && JSON.stringify(record.params) === JSON.stringify(task.params)) {
    task.state = 'completed'
  } else if (task.state === 'unknown') {
    task.state = 'unknown'
  }
  saveState(statePath, state)
  return task
}

/** Cancel marks the host task canceled. It does not claim the business write was undone. */
export function cancelTask(statePath: string, taskId: string): TaskRecord {
  const state = loadState(statePath)
  const task = state.tasks[taskId]
  if (task === undefined) throw new Error('unknown task')
  if (task.state === 'completed') return task
  task.state = 'canceled'
  saveState(statePath, state)
  return task
}
