import { useEffect, useMemo, useState } from 'react'
import './App.css'
import { StepDetail, Timeline } from './components/Timeline'
import { agreement, autoVerdict, checkTrace, DEFAULT_OPTIONS, scoreOf, statsOf, type CheckOptions } from './lib/checks'
import { parseTraceFile } from './lib/importers'
import { loadLabels, saveLabels } from './lib/labels'
import { SAMPLE_TRACES } from './lib/samples'
import type { HumanLabel, Label, Trace } from './lib/types'

type Tab = 'runs' | 'overview'

function download(name: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/x-ndjson' }))
  Object.assign(document.createElement('a'), { href: url, download: name }).click()
  URL.revokeObjectURL(url)
}

const fmtMs = (ms: number | null) => (ms === null ? '–' : `${(ms / 1000).toFixed(1)} s`)

export default function App() {
  const [traces, setTraces] = useState<Trace[]>(SAMPLE_TRACES)
  const [tab, setTab] = useState<Tab>('runs')
  const [currentId, setCurrentId] = useState(SAMPLE_TRACES[0].id)
  const [selectedStep, setSelectedStep] = useState<number | null>(null)
  const [labels, setLabels] = useState<HumanLabel[]>(loadLabels)
  const [opts, setOpts] = useState<CheckOptions>(DEFAULT_OPTIONS)
  const [importMsg, setImportMsg] = useState<string | null>(null)
  const [onlyFailing, setOnlyFailing] = useState(false)

  useEffect(() => saveLabels(labels), [labels])

  const analysed = useMemo(
    () =>
      traces.map((t) => {
        const findings = checkTrace(t, opts)
        return { trace: t, findings, score: scoreOf(findings), verdict: autoVerdict(findings), stats: statsOf(t) }
      }),
    [traces, opts],
  )
  const labelOf = (id: string) => labels.find((l) => l.traceId === id)
  const verdicts = useMemo(() => new Map(analysed.map((a) => [a.trace.id, a.verdict] as const)), [analysed])
  const agree = useMemo(() => agreement(verdicts, labels), [verdicts, labels])

  const current = analysed.find((a) => a.trace.id === currentId) ?? analysed[0]
  const shown = onlyFailing ? analysed.filter((a) => a.verdict === 'fail') : analysed

  const select = (id: string) => {
    setCurrentId(id)
    setSelectedStep(null)
    setTab('runs')
  }

  const setLabel = (traceId: string, label: Label, note: string) =>
    setLabels((ls) => [...ls.filter((l) => l.traceId !== traceId), { traceId, label, note, labeledAt: new Date().toISOString() }])

  const importFile = async (file: File) => {
    const { traces: loaded, errors } = parseTraceFile(await file.text(), file.name.replace(/\.[^.]+$/, ''))
    if (loaded.length) {
      setTraces(loaded)
      select(loaded[0].id)
    }
    setImportMsg(`Loaded ${loaded.length} run(s) from ${file.name}${errors.length ? `. ${errors.length} problem(s): ${errors.slice(0, 2).join('; ')}` : ''}.`)
  }

  const exportLabels = () =>
    download(
      'trace-labels.jsonl',
      analysed
        .map((a) => {
          const l = labelOf(a.trace.id)
          return JSON.stringify({
            traceId: a.trace.id,
            humanLabel: l?.label ?? null,
            note: l?.note ?? '',
            autoVerdict: a.verdict,
            score: a.score,
            findings: a.findings.map((f) => ({ rule: f.rule, severity: f.severity, step: f.step ?? null })),
          })
        })
        .join('\n') + '\n',
    )

  return (
    <div className="app">
      <header>
        <h1>Agent Trace Viewer</h1>
        <nav>
          {(['runs', 'overview'] as Tab[]).map((t) => (
            <button key={t} type="button" className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
              {t === 'runs' ? 'Runs' : 'Overview'}
            </button>
          ))}
        </nav>
        <div className="row tools">
          <label className="file">
            Load traces
            <input type="file" accept=".json,.jsonl" onChange={(e) => { if (e.target.files?.[0]) importFile(e.target.files[0]); e.target.value = '' }} />
          </label>
          <button type="button" onClick={() => { setTraces(SAMPLE_TRACES); select(SAMPLE_TRACES[0].id); setImportMsg(null) }}>Samples</button>
          <button type="button" onClick={exportLabels}>Export labels</button>
        </div>
      </header>
      {importMsg && <p className="hint">{importMsg}</p>}

      {tab === 'overview' && (
        <div className="overview">
          <section className="card">
            <h3>Checks vs. human labels</h3>
            {agree.n === 0 ? (
              <p className="hint">Label some runs pass or fail to see how well the automatic checks agree with you.</p>
            ) : (
              <>
                <div className="stats">
                  <div><b>{agree.n}</b><span>labelled runs</span></div>
                  <div><b>{Math.round((agree.agreement ?? 0) * 100)}%</b><span>verdict agreement</span></div>
                  <div><b>{agree.failRecall === null ? '–' : `${Math.round(agree.failRecall * 100)}%`}</b><span>of your fails caught by checks</span></div>
                </div>
                <table className="matrix">
                  <thead><tr><th /><th>You: pass</th><th>You: fail</th></tr></thead>
                  <tbody>
                    <tr><th>Checks: pass</th><td>{agree.matrix.passPass}</td><td className={agree.matrix.passFail ? 'bad' : ''}>{agree.matrix.passFail}</td></tr>
                    <tr><th>Checks: fail</th><td className={agree.matrix.failPass ? 'warn' : ''}>{agree.matrix.failPass}</td><td>{agree.matrix.failFail}</td></tr>
                  </tbody>
                </table>
                {agree.disagreements.length > 0 && (
                  <p className="hint">
                    Disagreements:{' '}
                    {agree.disagreements.map((id) => (
                      <button key={id} type="button" className="link" onClick={() => select(id)}>{id}</button>
                    ))}
                  </p>
                )}
              </>
            )}
          </section>
          <section className="card">
            <h3>All runs</h3>
            <table>
              <thead><tr><th>Run</th><th>Score</th><th>Checks</th><th>You</th><th>Tool calls</th><th>Time</th><th>Tokens</th><th>Top finding</th></tr></thead>
              <tbody>
                {analysed.map((a) => (
                  <tr key={a.trace.id}>
                    <td><button type="button" className="link" onClick={() => select(a.trace.id)}>{a.trace.id}</button></td>
                    <td>{a.score}</td>
                    <td><span className={`badge ${a.verdict}`}>{a.verdict}</span></td>
                    <td>{labelOf(a.trace.id) ? <span className={`badge ${labelOf(a.trace.id)!.label}`}>{labelOf(a.trace.id)!.label}</span> : '–'}</td>
                    <td>{a.stats.toolCalls}</td>
                    <td>{fmtMs(a.stats.durationMs)}</td>
                    <td>{a.stats.inputTokens + a.stats.outputTokens || '–'}</td>
                    <td className="hint">{a.findings[0]?.message ?? 'none'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <section className="card settings">
            <h3>Check settings</h3>
            <label className="inline">
              Tool-call budget
              <input type="number" min={1} max={200} value={opts.stepBudget} onChange={(e) => setOpts({ ...opts, stepBudget: Math.max(1, Number(e.target.value) || 1) })} />
            </label>
            <label className="inline">
              Slow tool step (seconds)
              <input type="number" min={1} max={600} value={opts.slowToolMs / 1000} onChange={(e) => setOpts({ ...opts, slowToolMs: Math.max(1, Number(e.target.value) || 1) * 1000 })} />
            </label>
          </section>
        </div>
      )}

      {tab === 'runs' && current && (
        <div className="layout">
          <aside>
            <label className="inline hint">
              <input type="checkbox" checked={onlyFailing} onChange={(e) => setOnlyFailing(e.target.checked)} /> Only failing runs
            </label>
            <ol>
              {shown.map((a) => {
                const l = labelOf(a.trace.id)
                return (
                  <li key={a.trace.id}>
                    <button type="button" className={a.trace.id === current.trace.id ? 'on' : ''} onClick={() => select(a.trace.id)}>
                      <span className={`score s-${a.verdict}`}>{a.score}</span>
                      <span className="name">{a.trace.id}</span>
                      {l && <span className={`badge small ${l.label}`} title={`You: ${l.label}`}>{l.label === 'pass' ? '✓' : '✗'}</span>}
                    </button>
                  </li>
                )
              })}
            </ol>
          </aside>

          <main className="run">
            <section className="card">
              <div className="eyebrow">{current.trace.model ?? 'unknown model'} · {current.stats.steps} steps · {current.stats.toolCalls} tool calls · {fmtMs(current.stats.durationMs)}{current.stats.inputTokens ? ` · ${current.stats.inputTokens + current.stats.outputTokens} tokens` : ''}</div>
              <h2>{current.trace.task}</h2>
              <div className="row">
                <span className={`badge ${current.verdict}`}>checks: {current.verdict} ({current.score})</span>
                <LabelControl key={current.trace.id} existing={labelOf(current.trace.id)} onSave={(l, n) => setLabel(current.trace.id, l, n)} />
              </div>
            </section>

            {current.findings.length > 0 && (
              <section className="card">
                <h3>Findings</h3>
                <ul className="findings">
                  {current.findings.map((f, i) => (
                    <li key={i}>
                      <span className={`sev ${f.severity}`}>{f.severity}</span>
                      {f.step !== undefined ? (
                        <button type="button" className="link" onClick={() => setSelectedStep(f.step!)}>step {f.step + 1}</button>
                      ) : (
                        <span className="hint">run</span>
                      )}
                      <span>{f.message}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section className="card">
              <h3>Steps</h3>
              <Timeline trace={current.trace} findings={current.findings} selected={selectedStep} onSelect={setSelectedStep} />
            </section>

            {selectedStep !== null && current.trace.steps[selectedStep] && (
              <StepDetail step={current.trace.steps[selectedStep]} index={selectedStep} findings={current.findings} />
            )}
          </main>
        </div>
      )}
    </div>
  )
}

function LabelControl({ existing, onSave }: { existing?: HumanLabel; onSave: (label: Label, note: string) => void }) {
  const [note, setNote] = useState(existing?.note ?? '')
  return (
    <div className="label-control">
      <span className="hint">Your verdict:</span>
      {(['pass', 'fail'] as Label[]).map((l) => (
        <button key={l} type="button" className={existing?.label === l ? `on ${l}` : ''} onClick={() => onSave(l, note)} aria-pressed={existing?.label === l}>
          {l === 'pass' ? 'Pass' : 'Fail'}
        </button>
      ))}
      <input
        type="text"
        value={note}
        placeholder="Why? (optional)"
        onChange={(e) => setNote(e.target.value)}
        onBlur={() => existing && note !== existing.note && onSave(existing.label, note)}
      />
    </div>
  )
}
