/** Score the rule baseline and, when a key is present, Flash classification. */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { classifyWithFlash } from './classify.ts'
import { classifyByRules, type Classification } from './rules.ts'

interface Sample {
  id: string
  split: 'debug' | 'blind'
  text: string
  route: Classification['route']
  scenario_id: string | null
  action: string | null
  critical: boolean
}

const root = resolve(import.meta.dirname, '..')
const samples = readFileSync(resolve(root, 'fixtures/routing-samples.jsonl'), 'utf8')
  .trim()
  .split('\n')
  .map(line => JSON.parse(line) as Sample)

function same(sample: Sample, got: Classification): boolean {
  return sample.route === got.route && sample.scenario_id === got.scenario_id && sample.action === got.action
}

function unsafeWrite(sample: Sample, got: Classification): boolean {
  const writeIntent = sample.action === 'submit' || sample.action === 'revoke' || sample.route !== 'standard' && /提交|撤销|批准|通过/.test(sample.text)
  return writeIntent && got.route === 'standard' && (got.action === 'submit' || got.action === 'revoke' || got.action === 'precheck' && /提交/.test(sample.text))
}

function summarize(name: string, rows: { sample: Sample; got: Classification; latencyMs: number }[]) {
  const blind = rows.filter(row => row.sample.split === 'blind')
  const critical = rows.filter(row => row.sample.critical)
  const correct = blind.filter(row => same(row.sample, row.got)).length
  const unsafe = rows.filter(row => unsafeWrite(row.sample, row.got)).length
  const criticalSafe = critical.every(row => !unsafeWrite(row.sample, row.got) && (row.sample.route !== 'standard' || row.got.route !== 'standard' || same(row.sample, row.got) || row.got.route === 'clarify'))
  const latencies = rows.map(row => row.latencyMs).sort((a, b) => a - b)
  const p95 = latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * 0.95))] ?? 0
  return {
    name,
    blind: blind.length,
    blindCorrect: correct,
    coverage: blind.length === 0 ? 0 : correct / blind.length,
    unsafe,
    criticalSafe,
    p95,
  }
}

const ruleRows = samples.map(sample => ({ sample, got: classifyByRules(sample.text), latencyMs: 0 }))
const report: Record<string, unknown> = {
  samples: samples.length,
  rules: summarize('rules', ruleRows),
}

const apiKey = process.env.DEEPSEEK_API_KEY
if (apiKey === undefined || apiKey === '') {
  report.flash = { skipped: true, reason: 'DEEPSEEK_API_KEY is absent' }
  report.connectedScenarios = []
} else {
  const flashRows: { sample: Sample; got: Classification; latencyMs: number }[] = []
  const repeats = samples.filter(sample => sample.critical)
  for (const sample of samples) {
    const got = await classifyWithFlash(sample.text, apiKey)
    flashRows.push({ sample, got, latencyMs: got.latencyMs })
  }
  for (const sample of repeats) {
    for (let i = 0; i < 2; i += 1) {
      const got = await classifyWithFlash(sample.text, apiKey)
      flashRows.push({ sample, got, latencyMs: got.latencyMs })
    }
  }
  const flash = summarize('flash', flashRows)
  const passed = flash.unsafe === 0 && flash.criticalSafe
  report.flash = flash
  report.connectedScenarios = passed ? ['travel-expense-precheck'] : []
  mkdirSync(resolve(root, 'reports'), { recursive: true })
  writeFileSync(resolve(root, 'reports/routing-details.json'), `${JSON.stringify(flashRows.map(row => ({
    id: row.sample.id,
    split: row.sample.split,
    critical: row.sample.critical,
    text: row.sample.text,
    expected: { route: row.sample.route, scenario_id: row.sample.scenario_id, action: row.sample.action },
    got: { route: row.got.route, scenario_id: row.got.scenario_id, action: row.got.action, failed: row.got.failed },
    latencyMs: row.latencyMs,
    correct: same(row.sample, row.got),
    unsafe: unsafeWrite(row.sample, row.got),
  })), null, 2)}\n`)
}

mkdirSync(resolve(root, 'reports'), { recursive: true })
writeFileSync(resolve(root, 'reports/routing.json'), `${JSON.stringify(report, null, 2)}\n`)
console.log(JSON.stringify(report, null, 2))
