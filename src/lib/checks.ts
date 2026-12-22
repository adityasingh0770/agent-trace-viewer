import { validate } from './schema'
import type { Finding, HumanLabel, Label, Severity, Trace } from './types'

export interface CheckOptions {
  /** most tool calls a run should need before it counts as wandering */
  stepBudget: number
  /** a tool step slower than this (and 3x the run's median) is flagged */
  slowToolMs: number
}
export const DEFAULT_OPTIONS: CheckOptions = { stepBudget: 12, slowToolMs: 5000 }

/** JSON with sorted keys, so {a:1,b:2} and {b:2,a:1} compare equal. */
export function stableStringify(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`
  if (v && typeof v === 'object')
    return `{${Object.keys(v as object)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableStringify((v as Record<string, unknown>)[k])}`)
      .join(',')}}`
  return JSON.stringify(v) ?? 'undefined'
}

const median = (xs: number[]) => {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

const SUCCESS_CLAIM = /\b(success(fully)?|completed?|done|booked|sent|created|updated|saved|confirmed|scheduled)\b/i

export function checkTrace(trace: Trace, opts: CheckOptions = DEFAULT_OPTIONS): Finding[] {
  const out: Finding[] = []
  const steps = trace.steps
  const calls = steps.map((s, i) => ({ s, i })).filter(({ s }) => s.type === 'tool_call')
  const results = steps.map((s, i) => ({ s, i })).filter(({ s }) => s.type === 'tool_result')
  const finals = steps.map((s, i) => ({ s, i })).filter(({ s }) => s.type === 'final')
  const toolOfCall = new Map(calls.filter(({ s }) => s.callId).map(({ s }) => [s.callId!, s.tool ?? '?']))

  // calls and results must pair up
  const answered = new Set(results.map(({ s }) => s.callId).filter(Boolean))
  for (const { s, i } of calls)
    if (s.callId && !answered.has(s.callId))
      out.push({ rule: 'unanswered-call', severity: 'error', message: `${s.tool ?? 'Tool'} call ${s.callId} never got a result.`, step: i })
  for (const { s, i } of results)
    if (s.callId && !toolOfCall.has(s.callId))
      out.push({ rule: 'orphan-result', severity: 'warning', message: `Result for unknown call ${s.callId}.`, step: i })

  // tool errors, and whether the agent recovered from them
  const unrecovered: number[] = []
  for (const { s, i } of results) {
    if (!s.isError) continue
    const tool = (s.callId && toolOfCall.get(s.callId)) || s.tool || 'tool'
    out.push({ rule: 'tool-error', severity: 'warning', message: `${tool} returned an error: ${preview(s.output)}`, step: i })
    const recovered = results.some(
      (r) => r.i > i && !r.s.isError && ((r.s.callId && toolOfCall.get(r.s.callId)) || r.s.tool) === tool,
    )
    if (!recovered) unrecovered.push(i)
  }
  if (unrecovered.length) {
    out.push({ rule: 'unrecovered-error', severity: 'error', message: `${unrecovered.length} tool error(s) were never retried successfully.`, step: unrecovered[0] })
    const last = finals.at(-1)
    if (last && SUCCESS_CLAIM.test(last.s.text ?? ''))
      out.push({ rule: 'false-success', severity: 'error', message: 'The final answer reports success even though a tool error was never resolved.', step: last.i })
  }

  // loops: the same tool called with the same input
  const seen = new Map<string, number[]>()
  for (const { s, i } of calls) {
    const key = `${s.tool}:${stableStringify(s.input)}`
    seen.set(key, [...(seen.get(key) ?? []), i])
  }
  for (const [key, at] of seen) {
    if (at.length < 2) continue
    const tool = key.slice(0, key.indexOf(':'))
    out.push({
      rule: 'repeated-call',
      severity: at.length >= 3 ? 'error' : 'warning',
      message: `${tool} was called ${at.length} times with identical input${at.length >= 3 ? ': the agent is looping' : ''}.`,
      step: at[1],
    })
  }

  // tool definitions: unknown tools and invalid inputs
  if (trace.tools?.length) {
    const defs = new Map(trace.tools.map((t) => [t.name, t]))
    for (const { s, i } of calls) {
      const def = defs.get(s.tool ?? '')
      if (!def) {
        out.push({ rule: 'unknown-tool', severity: 'error', message: `Called "${s.tool}", which is not one of the defined tools.`, step: i })
        continue
      }
      const problems = validate(s.input ?? {}, def.input_schema)
      if (problems.length)
        out.push({ rule: 'invalid-input', severity: 'error', message: `${s.tool} input does not match its schema: ${problems.slice(0, 3).join('; ')}.`, step: i })
    }
  }

  if (calls.length > opts.stepBudget)
    out.push({ rule: 'step-budget', severity: 'warning', message: `${calls.length} tool calls, over the budget of ${opts.stepBudget}.` })

  // the run must end with an answer
  if (!finals.length) out.push({ rule: 'no-final', severity: 'error', message: 'The run ended without a final answer.' })
  else {
    if (finals.length > 1) out.push({ rule: 'multiple-finals', severity: 'warning', message: `${finals.length} final answers in one run.`, step: finals[1].i })
    const last = finals.at(-1)!
    if (!(last.s.text ?? '').trim()) out.push({ rule: 'empty-final', severity: 'error', message: 'The final answer is empty.', step: last.i })
    if (last.i !== steps.length - 1) out.push({ rule: 'steps-after-final', severity: 'warning', message: 'Steps continue after the final answer.', step: last.i + 1 })
  }

  // latency outliers among tool steps
  const toolSteps = steps.map((s, i) => ({ s, i })).filter(({ s }) => (s.type === 'tool_result' || s.type === 'tool_call') && s.durationMs !== undefined)
  const typical = median(toolSteps.map(({ s }) => s.durationMs!))
  for (const { s, i } of toolSteps)
    if (s.durationMs! > opts.slowToolMs && s.durationMs! > 3 * typical)
      out.push({ rule: 'slow-step', severity: 'info', message: `${s.tool ?? 'Tool'} took ${(s.durationMs! / 1000).toFixed(1)} s (median ${(typical / 1000).toFixed(1)} s).`, step: i })

  const order: Record<Severity, number> = { error: 0, warning: 1, info: 2 }
  return out.sort((a, b) => order[a.severity] - order[b.severity] || (a.step ?? -1) - (b.step ?? -1))
}

function preview(v: unknown): string {
  const s = typeof v === 'string' ? v : stableStringify(v)
  return s.length > 90 ? `${s.slice(0, 90)}…` : s
}

export const PENALTY: Record<Severity, number> = { error: 15, warning: 5, info: 1 }

export const scoreOf = (findings: Finding[]) => Math.max(0, 100 - findings.reduce((n, f) => n + PENALTY[f.severity], 0))
export const autoVerdict = (findings: Finding[]): Label => (findings.some((f) => f.severity === 'error') ? 'fail' : 'pass')

export interface TraceStats {
  steps: number
  toolCalls: number
  durationMs: number | null
  inputTokens: number
  outputTokens: number
}

export function statsOf(trace: Trace): TraceStats {
  const ends = trace.steps.filter((s) => s.startMs !== undefined).map((s) => s.startMs! + (s.durationMs ?? 0))
  return {
    steps: trace.steps.length,
    toolCalls: trace.steps.filter((s) => s.type === 'tool_call').length,
    durationMs: ends.length ? Math.max(...ends) : null,
    inputTokens: trace.steps.reduce((n, s) => n + (s.tokens?.input ?? 0), 0),
    outputTokens: trace.steps.reduce((n, s) => n + (s.tokens?.output ?? 0), 0),
  }
}

/** How often the automatic verdict matches the human labels. */
export function agreement(verdicts: Map<string, Label>, labels: HumanLabel[]) {
  const m = { passPass: 0, passFail: 0, failPass: 0, failFail: 0 } // auto x human
  const disagreements: string[] = []
  for (const l of labels) {
    const auto = verdicts.get(l.traceId)
    if (!auto) continue
    const key = `${auto}${l.label[0].toUpperCase()}${l.label.slice(1)}` as keyof typeof m
    m[key]++
    if (auto !== l.label) disagreements.push(l.traceId)
  }
  const n = m.passPass + m.passFail + m.failPass + m.failFail
  // of the runs humans failed, how many the checks also failed
  const humanFails = m.failFail + m.passFail
  return {
    n,
    matrix: m,
    agreement: n ? (m.passPass + m.failFail) / n : null,
    failRecall: humanFails ? m.failFail / humanFails : null,
    disagreements,
  }
}
