import { describe, expect, it } from 'vitest'
import { agreement, autoVerdict, checkTrace, scoreOf, stableStringify, statsOf } from './checks'
import { parseTraceFile } from './importers'
import { SAMPLE_TRACES } from './samples'
import { validate } from './schema'
import type { HumanLabel, Label, Trace } from './types'

const byId = (id: string) => SAMPLE_TRACES.find((t) => t.id === id)!
const rules = (t: Trace) => checkTrace(t).map((f) => f.rule)

describe('stableStringify', () => {
  it('ignores key order', () => {
    expect(stableStringify({ b: 1, a: { d: [1, 2], c: null } })).toBe(stableStringify({ a: { c: null, d: [1, 2] }, b: 1 }))
  })
})

describe('validate (tool input schema)', () => {
  const schema = {
    type: 'object',
    properties: { n: { type: 'integer', minimum: 1 }, tags: { type: 'array', items: { type: 'string' } }, mode: { enum: ['a', 'b'] } },
    required: ['n'],
    additionalProperties: false,
  }
  it('accepts valid input', () => expect(validate({ n: 2, tags: ['x'], mode: 'a' }, schema)).toEqual([]))
  it('reports each problem with a path', () => {
    expect(validate({ n: 0.5, tags: ['x', 3], mode: 'c', extra: true }, schema)).toEqual([
      'input.n should be integer, got number',
      'input.tags[1] should be string, got integer',
      'input.mode must be one of "a", "b"',
      'input.extra is not an allowed field',
    ])
    expect(validate({}, schema)).toEqual(['input.n is required'])
  })
})

describe('checkTrace on the samples', () => {
  it('passes the clean run', () => {
    const f = checkTrace(byId('travel-booking-ok'))
    expect(f).toEqual([])
    expect(autoVerdict(f)).toBe('pass')
    expect(scoreOf(f)).toBe(100)
  })

  it('detects a loop of identical calls', () => {
    const f = checkTrace(byId('research-loop'))
    const loop = f.find((x) => x.rule === 'repeated-call')!
    expect(loop.severity).toBe('error')
    expect(loop.message).toContain('4 times')
    expect(autoVerdict(f)).toBe('fail')
  })

  it('catches a success claim after an unrecovered error', () => {
    expect(rules(byId('email-false-success'))).toEqual(['unrecovered-error', 'false-success', 'tool-error'])
  })

  it('flags schema-invalid input but credits the recovery', () => {
    const r = rules(byId('flight-bad-arguments'))
    expect(r).toContain('invalid-input')
    expect(r).toContain('tool-error')
    expect(r).not.toContain('unrecovered-error')
    expect(r).toContain('slow-step')
  })

  it('finds unanswered calls, unknown tools and the missing answer', () => {
    expect(rules(byId('weather-no-answer')).sort()).toEqual(['no-final', 'unanswered-call', 'unanswered-call', 'unknown-tool'])
  })

  it('imports a Messages API conversation', () => {
    const t = byId('messages-format-import')
    expect(t.task).toBe('Is it raining in Kolkata?')
    expect(t.steps.map((s) => s.type)).toEqual(['llm', 'tool_call', 'tool_result', 'final'])
    expect(checkTrace(t)).toEqual([])
    expect(statsOf(t)).toMatchObject({ toolCalls: 1, durationMs: null, inputTokens: 1360, outputTokens: 70 })
  })
})

describe('more checks', () => {
  const base: Trace = { id: 'x', task: 't', steps: [] }
  it('budget, empty final and steps after the final', () => {
    const calls = Array.from({ length: 4 }, (_, i) => [
      { type: 'tool_call' as const, tool: 'web_search', callId: `c${i}`, input: { query: `q${i}` } },
      { type: 'tool_result' as const, callId: `c${i}`, output: 'ok' },
    ]).flat()
    const t: Trace = { ...base, steps: [...calls, { type: 'final', text: ' ' }, { type: 'llm', text: 'oops' }] }
    const f = checkTrace(t, { stepBudget: 3, slowToolMs: 5000 })
    expect(f.map((x) => x.rule).sort()).toEqual(['empty-final', 'step-budget', 'steps-after-final'])
  })

  it('reports results for calls that never happened', () => {
    expect(rules({ ...base, steps: [{ type: 'tool_result', callId: 'zz', output: 1 }, { type: 'final', text: 'a' }] })).toEqual(['orphan-result'])
  })
})

describe('parseTraceFile', () => {
  it('reads native, wrapped, JSONL and messages formats', () => {
    const t = { id: 'a', task: 't', steps: [{ type: 'final', text: 'hi' }] }
    expect(parseTraceFile(JSON.stringify(t)).traces).toHaveLength(1)
    expect(parseTraceFile(JSON.stringify({ traces: [t, { ...t, id: 'b' }] })).traces.map((x) => x.id)).toEqual(['a', 'b'])
    const jsonl = parseTraceFile(`${JSON.stringify(t)}\n\n${JSON.stringify(t)}\n{bad`)
    expect(jsonl.traces.map((x) => x.id)).toEqual(['a', 'a-2'])
    expect(jsonl.errors).toEqual(['Line 4: not valid JSON'])
    const msgs = parseTraceFile(JSON.stringify([{ role: 'user', content: 'q' }, { role: 'assistant', content: 'a' }]), 'chat')
    expect(msgs.traces[0]).toMatchObject({ id: 'chat-1', task: 'q', steps: [{ type: 'final', text: 'a' }] })
  })

  it('explains what is wrong with a bad item', () => {
    const { traces, errors } = parseTraceFile(JSON.stringify([{ id: 'a', task: 't', steps: [{ type: 'oops' }] }]))
    expect(traces).toEqual([])
    expect(errors[0]).toMatch(/^Item 1: not a trace/)
  })
})

describe('agreement', () => {
  it('compares automatic verdicts with human labels', () => {
    const verdicts = new Map<string, Label>(SAMPLE_TRACES.map((t) => [t.id, autoVerdict(checkTrace(t))]))
    const label = (traceId: string, l: Label): HumanLabel => ({ traceId, label: l, note: '', labeledAt: '' })
    const a = agreement(verdicts, [
      label('travel-booking-ok', 'pass'),
      label('research-loop', 'fail'),
      label('flight-bad-arguments', 'pass'), // checks fail it on the bad first call; a human may accept the recovery
      label('unknown-id', 'fail'),
    ])
    expect(a.n).toBe(3)
    expect(a.matrix).toEqual({ passPass: 1, passFail: 0, failPass: 1, failFail: 1 })
    expect(a.agreement).toBeCloseTo(2 / 3)
    expect(a.failRecall).toBe(1)
    expect(a.disagreements).toEqual(['flight-bad-arguments'])
  })
})
