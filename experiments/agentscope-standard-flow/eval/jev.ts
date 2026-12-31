/** Jev stays unevaluated unless Flash shows a bottleneck and extra-service data use is approved. */

import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const report = JSON.parse(readFileSync(resolve(root, 'reports/routing.json'), 'utf8')) as {
  flash?: { skipped?: boolean; p95?: number; coverage?: number; unsafe?: number }
}

const approved = process.env.JEV_DATA_USE_APPROVED === '1'
const flash = report.flash
const bottleneck = flash !== undefined && flash.skipped !== true && ((flash.p95 ?? 0) > 4000 || (flash.coverage ?? 1) < 0.4)
const decision = {
  evaluated: false,
  reason: flash?.skipped === true
    ? 'Flash baseline did not run, so no bottleneck is established.'
    : !bottleneck
      ? 'Flash baseline has no clear cost, latency, or coverage bottleneck.'
      : !approved
        ? 'Extra-service data use is not approved.'
        : 'Jev comparison is approved and a bottleneck is present, but this run does not call Jev without a configured endpoint.',
  bottleneck,
  approved,
}

if (bottleneck && approved && process.env.JEV_ENDPOINT) {
  decision.evaluated = false
  decision.reason = 'Jev endpoint is configured, but the comparison client is intentionally not enabled in this experiment stage.'
}

writeFileSync(resolve(root, 'reports/jev.json'), `${JSON.stringify(decision, null, 2)}\n`)
console.log(JSON.stringify(decision, null, 2))
