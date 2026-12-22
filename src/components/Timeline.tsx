import { stableStringify } from '../lib/checks'
import type { Finding, Step, Trace } from '../lib/types'

const TYPE_LABEL: Record<Step['type'], string> = { llm: 'LLM', tool_call: 'Call', tool_result: 'Result', final: 'Final' }

function summary(s: Step): string {
  if (s.type === 'tool_call') return `${s.tool}(${stableStringify(s.input ?? {})})`
  if (s.type === 'tool_result') return typeof s.output === 'string' ? s.output : stableStringify(s.output)
  return s.text ?? ''
}

export function Timeline({
  trace,
  findings,
  selected,
  onSelect,
}: {
  trace: Trace
  findings: Finding[]
  selected: number | null
  onSelect: (i: number) => void
}) {
  const total = Math.max(1, ...trace.steps.map((s) => (s.startMs ?? 0) + (s.durationMs ?? 0)))
  const timed = trace.steps.some((s) => s.startMs !== undefined)
  const worst = new Map<number, Finding['severity']>()
  for (const f of findings)
    if (f.step !== undefined && (!worst.has(f.step) || f.severity === 'error')) worst.set(f.step, f.severity)

  return (
    <ol className="timeline">
      {trace.steps.map((s, i) => {
        const sev = worst.get(i)
        return (
          <li key={i}>
            <button
              type="button"
              className={`step ${s.type}${selected === i ? ' on' : ''}${sev ? ` flag-${sev}` : ''}${s.isError ? ' is-error' : ''}`}
              onClick={() => onSelect(i)}
              aria-pressed={selected === i}
            >
              <span className="idx">{i + 1}</span>
              <span className={`type t-${s.type}`}>{TYPE_LABEL[s.type]}</span>
              <span className="text">{summary(s)}</span>
              {timed && (
                <span className="bar" aria-hidden>
                  <span
                    style={{
                      left: `${((s.startMs ?? 0) / total) * 100}%`,
                      width: `max(2px, ${((s.durationMs ?? 0) / total) * 100}%)`,
                    }}
                  />
                </span>
              )}
              <span className="ms">{s.durationMs !== undefined ? `${(s.durationMs / 1000).toFixed(1)} s` : ''}</span>
            </button>
          </li>
        )
      })}
    </ol>
  )
}

export function StepDetail({ step, index, findings }: { step: Step; index: number; findings: Finding[] }) {
  const mine = findings.filter((f) => f.step === index)
  const field = (label: string, v: unknown) =>
    v === undefined ? null : (
      <div>
        <div className="eyebrow">{label}</div>
        <pre>{typeof v === 'string' ? v : JSON.stringify(v, null, 2)}</pre>
      </div>
    )
  return (
    <div className="card detail">
      <h3>
        Step {index + 1}: {TYPE_LABEL[step.type]}
        {step.tool ? ` · ${step.tool}` : ''}
        {step.isError ? <span className="sev error"> error</span> : null}
      </h3>
      {mine.map((f, i) => (
        <p key={i} className={`note ${f.severity}`}>
          <span className={`sev ${f.severity}`}>{f.severity}</span> {f.message}
        </p>
      ))}
      <div className="meta">
        {step.callId && <span>call id {step.callId}</span>}
        {step.startMs !== undefined && <span>starts at {(step.startMs / 1000).toFixed(1)} s</span>}
        {step.tokens && <span>{step.tokens.input} in / {step.tokens.output} out tokens</span>}
      </div>
      {field('Text', step.text)}
      {field('Input', step.input)}
      {field('Output', step.output)}
    </div>
  )
}
