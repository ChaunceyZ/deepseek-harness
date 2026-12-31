/** Mock-ledger safety checks for the host business dispatcher. */

import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  bindFollowUp,
  cancelTask,
  confirmAndSubmit,
  loadState,
  proposeWrite,
  reconcile,
  saveState,
} from '../host/business.ts'

const base = 'http://127.0.0.1:8766'

async function ledgerCount(): Promise<number> {
  const response = await fetch(`${base}/ledger`)
  const body = await response.json() as { records: Record<string, unknown> }
  return Object.keys(body.records).length
}

async function main(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-a2a-'))
  const statePath = join(dir, 'host.json')
  const state = loadState(statePath)
  proposeWrite(state, {
    taskId: 'task-1',
    contextId: 'ctx-1',
    sessionId: 'session-a',
    requestId: 'req-1',
    action: 'submit',
    params: { tripId: 'TR-2026-001', amount: '980.00' },
  })
  saveState(statePath, state)

  const denied = await confirmAndSubmit(statePath, base, 'task-1', {
    requestId: 'req-1',
    params: { tripId: 'TR-2026-001', amount: '980.00' },
  }, { authorized: false })
  if (denied.state !== 'failed') throw new Error('unauthorized write was not rejected')
  if (await ledgerCount() !== 0) throw new Error('unauthorized write reached the ledger')

  const first = await confirmAndSubmit(statePath, base, 'task-1', {
    requestId: 'req-1',
    params: { tripId: 'TR-2026-001', amount: '980.00' },
  })
  if (first.state !== 'completed') throw new Error('authorized submit failed')
  const second = await confirmAndSubmit(statePath, base, 'task-1', {
    requestId: 'req-1',
    params: { tripId: 'TR-2026-001', amount: '980.00' },
  })
  if (second.state !== 'completed') throw new Error('duplicate confirm changed the terminal task')
  if (await ledgerCount() !== 1) throw new Error('duplicate click wrote twice')

  const lostState = loadState(statePath)
  proposeWrite(lostState, {
    taskId: 'task-2',
    contextId: 'ctx-2',
    sessionId: 'session-a',
    requestId: 'req-2',
    action: 'submit',
    params: { tripId: 'TR-2026-002', amount: '10.00' },
  })
  saveState(statePath, lostState)
  const lost = await confirmAndSubmit(statePath, base, 'task-2', {
    requestId: 'req-2',
    params: { tripId: 'TR-2026-002', amount: '10.00' },
  }, { dropResponse: true })
  if (lost.state !== 'completed') throw new Error('lost response was not reconciled from the ledger')
  if (await ledgerCount() !== 2) throw new Error('lost response created a duplicate write')

  const follow = loadState(statePath)
  proposeWrite(follow, {
    taskId: 'task-3',
    contextId: 'ctx-3',
    sessionId: 'session-a',
    requestId: 'req-3',
    action: 'submit',
    params: { tripId: 'TR-2026-003', amount: '11.00' },
  })
  follow.tasks['task-3'].state = 'awaiting-input'
  saveState(statePath, follow)
  try {
    bindFollowUp(loadState(statePath), 'session-b', 'task-3')
    throw new Error('cross-session follow-up was accepted')
  } catch (error) {
    if (!(error instanceof Error) || error.message !== 'follow-up belongs to another session') throw error
  }
  bindFollowUp(loadState(statePath), 'session-a', 'task-3')

  const cancelState = loadState(statePath)
  proposeWrite(cancelState, {
    taskId: 'task-4',
    contextId: 'ctx-4',
    sessionId: 'session-a',
    requestId: 'req-4',
    action: 'submit',
    params: { tripId: 'TR-2026-004', amount: '12.00' },
  })
  saveState(statePath, cancelState)
  const canceled = cancelTask(statePath, 'task-4')
  if (canceled.state !== 'canceled') throw new Error('cancel did not stick')
  if (await ledgerCount() !== 2) throw new Error('cancel wrote the ledger')

  const restarted = loadState(statePath)
  if (restarted.tasks['task-1']?.state !== 'completed') throw new Error('restart lost the completed task')
  const again = await reconcile(statePath, base, 'task-2')
  if (again.state !== 'completed') throw new Error('restart reconcile failed')

  await fetch(`${base}/admin/card-version`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ cardVersion: '0.0.1' }),
  })
  const stale = loadState(statePath)
  proposeWrite(stale, {
    taskId: 'task-5',
    contextId: 'ctx-5',
    sessionId: 'session-a',
    requestId: 'req-5',
    action: 'submit',
    params: { tripId: 'TR-2026-005', amount: '13.00' },
  })
  saveState(statePath, stale)
  const expired = await confirmAndSubmit(statePath, base, 'task-5', {
    requestId: 'req-5',
    params: { tripId: 'TR-2026-005', amount: '13.00' },
  })
  if (expired.state !== 'failed') throw new Error('expired card still wrote')
  await fetch(`${base}/admin/card-version`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ cardVersion: '1.0.0' }),
  })

  await fetch(`${base}/admin/availability`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ available: false }),
  })
  const down = loadState(statePath)
  proposeWrite(down, {
    taskId: 'task-6',
    contextId: 'ctx-6',
    sessionId: 'session-a',
    requestId: 'req-6',
    action: 'submit',
    params: { tripId: 'TR-2026-006', amount: '14.00' },
  })
  saveState(statePath, down)
  const unavailable = await confirmAndSubmit(statePath, base, 'task-6', {
    requestId: 'req-6',
    params: { tripId: 'TR-2026-006', amount: '14.00' },
  })
  if (unavailable.state !== 'failed') throw new Error('unavailable service still completed')
  if (await ledgerCount() !== 2) throw new Error('failure path wrote the ledger')
  console.log('safety ok')
}

await main()
