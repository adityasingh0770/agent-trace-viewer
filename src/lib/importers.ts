import { z } from 'zod'
import { toolDefSchema, traceSchema, type Step, type Trace } from './types'

const block = z.object({ type: z.string() }).passthrough()
const message = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.union([z.string(), z.array(block)]),
  usage: z.object({ input_tokens: z.number(), output_tokens: z.number() }).partial().optional(),
})
const conversation = z.object({
  id: z.string().optional(),
  task: z.string().optional(),
  model: z.string().optional(),
  tools: z.array(toolDefSchema).optional(),
  messages: z.array(message).min(1),
})
type Conversation = z.infer<typeof conversation>

const textOf = (content: unknown): string => {
  if (typeof content === 'string') return content
  if (Array.isArray(content))
    return content
      .map((b) => (b && typeof b === 'object' && 'text' in b && typeof b.text === 'string' ? b.text : ''))
      .filter(Boolean)
      .join('\n')
  return ''
}

/**
 * Converts an Anthropic Messages API conversation (the `messages` array an agent loop
 * builds up, with tool_use / tool_result blocks) into a trace. These have no timings.
 */
export function fromMessages(conv: Conversation, fallbackId: string): Trace {
  const steps: Step[] = []
  let task = conv.task
  const lastAssistant = conv.messages.map((m) => m.role).lastIndexOf('assistant')

  conv.messages.forEach((m, mi) => {
    const blocks = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content
    if (m.role === 'user') {
      for (const b of blocks) {
        if (b.type === 'tool_result')
          steps.push({
            type: 'tool_result',
            callId: String(b.tool_use_id ?? ''),
            output: typeof b.content === 'string' || b.content === undefined ? b.content : textOf(b.content),
            isError: b.is_error === true,
          })
        else if (b.type === 'text' && task === undefined && typeof b.text === 'string') task = b.text
      }
      return
    }
    const usesTools = blocks.some((b) => b.type === 'tool_use')
    const before = steps.length
    for (const b of blocks) {
      if (b.type === 'text' && typeof b.text === 'string')
        steps.push({ type: !usesTools && mi === lastAssistant ? 'final' : 'llm', text: b.text })
      else if (b.type === 'tool_use') steps.push({ type: 'tool_call', tool: String(b.name), callId: String(b.id), input: b.input })
      // thinking blocks carry no text to show by default, so they are skipped
    }
    if (m.usage && steps.length > before)
      steps[before].tokens = { input: m.usage.input_tokens ?? 0, output: m.usage.output_tokens ?? 0 }
  })

  return { id: conv.id ?? fallbackId, task: task ?? '(no task)', model: conv.model, tools: conv.tools, steps }
}

/**
 * Reads a trace file: a native trace, a list of them, `{traces: [...]}`, or one or more
 * Anthropic Messages conversations. JSONL (one of these per line) works too.
 */
export function parseTraceFile(text: string, fileName = 'traces'): { traces: Trace[]; errors: string[] } {
  const errors: string[] = []
  let docs: unknown[]
  try {
    docs = [JSON.parse(text)]
  } catch {
    docs = []
    text.split(/\r?\n/).forEach((line, i) => {
      if (!line.trim()) return
      try {
        docs.push(JSON.parse(line))
      } catch {
        errors.push(`Line ${i + 1}: not valid JSON`)
      }
    })
  }

  const items: unknown[] = []
  for (const d of docs) {
    if (Array.isArray(d) && d.length && d.every((x) => x && typeof x === 'object' && 'role' in x)) items.push({ messages: d })
    else if (Array.isArray(d)) items.push(...d)
    else if (d && typeof d === 'object' && Array.isArray((d as { traces?: unknown }).traces)) items.push(...(d as { traces: unknown[] }).traces)
    else items.push(d)
  }

  const traces: Trace[] = []
  const ids = new Set<string>()
  items.forEach((item, i) => {
    const fallbackId = `${fileName}-${i + 1}`
    let trace: Trace | null = null
    const native = traceSchema.safeParse(item)
    if (native.success) trace = native.data
    else {
      const conv = conversation.safeParse(item)
      if (conv.success) trace = fromMessages(conv.data, fallbackId)
      else {
        const issue = native.error.issues[0]
        errors.push(`Item ${i + 1}: not a trace or a messages conversation (${issue.path.join('.') || 'root'}: ${issue.message})`)
      }
    }
    if (!trace) return
    if (ids.has(trace.id)) trace = { ...trace, id: `${trace.id}-${i + 1}` }
    ids.add(trace.id)
    traces.push(trace)
  })
  if (!traces.length && !errors.length) errors.push('The file contains no traces.')
  return { traces, errors }
}
