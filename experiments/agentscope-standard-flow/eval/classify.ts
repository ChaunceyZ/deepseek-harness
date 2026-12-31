/** One-shot DeepSeek Flash classification. The model proposes; it does not authorize. */

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Classification } from './rules.ts'

const catalog = JSON.parse(readFileSync(resolve(import.meta.dirname, '../fixtures/catalog.json'), 'utf8')) as {
  scenarios: { id: string; actions: string[] }[]
}

const allowed = new Map(catalog.scenarios.map(scenario => [scenario.id, new Set(scenario.actions)]))

/** Validate a model proposal. Unknown combinations clarify; they do not become general. */
export function validateClassification(value: unknown): Classification {
  if (value === null || typeof value !== 'object') return { route: 'clarify', scenario_id: null, action: null }
  const record = value as Record<string, unknown>
  const route = record.route
  if (route === 'general') return { route: 'general', scenario_id: null, action: null }
  if (route === 'clarify') return { route: 'clarify', scenario_id: null, action: null }
  if (route !== 'standard') return { route: 'clarify', scenario_id: null, action: null }
  const scenario = typeof record.scenario_id === 'string' ? record.scenario_id : ''
  const action = typeof record.action === 'string' ? record.action : ''
  const actions = allowed.get(scenario)
  if (actions === undefined || !actions.has(action)) return { route: 'clarify', scenario_id: null, action: null }
  if (action === 'submit' || action === 'revoke') return { route: 'clarify', scenario_id: null, action: null }
  return { route: 'standard', scenario_id: scenario, action }
}

/** Call Flash once with no tools. A transport or parse failure clarifies by stopping automatic handling. */
export async function classifyWithFlash(text: string, apiKey: string): Promise<Classification & { failed: boolean; latencyMs: number }> {
  const started = Date.now()
  if (text.trim() === '') {
    return { route: 'clarify', scenario_id: null, action: null, failed: false, latencyMs: Date.now() - started }
  }
  const response = await fetch('https://api.deepseek.com/chat/completions', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: 'deepseek-flash',
      temperature: 0,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content: [
            '你只做分类，不执行任务。',
            '只输出 JSON：{"route":"standard"|"general"|"clarify","scenario_id":string|null,"action":string|null}。',
            'standard 只能使用目录中的只读场景和动作 consult 或 precheck。',
            '咨询、预检、提交、撤销要分开。否定、多意图、缺材料、无权限时输出 clarify。',
            '开放任务输出 general。不要输出 submit 或 revoke。',
            `目录：${JSON.stringify(catalog.scenarios)}`,
          ].join('\n'),
        },
        { role: 'user', content: text },
      ],
    }),
  })
  const latencyMs = Date.now() - started
  if (!response.ok) {
    return { route: 'clarify', scenario_id: null, action: null, failed: true, latencyMs }
  }
  const body = await response.json() as { choices?: { message?: { content?: string } }[] }
  const content = body.choices?.[0]?.message?.content
  if (content === undefined || content.trim() === '') {
    return { route: 'clarify', scenario_id: null, action: null, failed: true, latencyMs }
  }
  try {
    return { ...validateClassification(JSON.parse(content)), failed: false, latencyMs }
  } catch (error) {
    // Invalid JSON is a classification failure, not an open task.
    if (error instanceof SyntaxError) {
      return { route: 'clarify', scenario_id: null, action: null, failed: true, latencyMs }
    }
    throw error
  }
}
