import { z } from 'zod'

export const STEP_TYPES = ['llm', 'tool_call', 'tool_result', 'final'] as const
export type StepType = (typeof STEP_TYPES)[number]

export const stepSchema = z.object({
  type: z.enum(STEP_TYPES),
  /** ms since the run started; optional because some trace sources have no timing */
  startMs: z.number().nonnegative().optional(),
  durationMs: z.number().nonnegative().optional(),
  text: z.string().optional(),
  tool: z.string().optional(),
  callId: z.string().optional(),
  input: z.unknown().optional(),
  output: z.unknown().optional(),
  isError: z.boolean().optional(),
  tokens: z.object({ input: z.number().nonnegative(), output: z.number().nonnegative() }).optional(),
})
export type Step = z.infer<typeof stepSchema>

/** A tool definition in the Anthropic Messages API shape. */
export const toolDefSchema = z.object({
  name: z.string(),
  description: z.string().optional(),
  input_schema: z.record(z.string(), z.unknown()),
})
export type ToolDef = z.infer<typeof toolDefSchema>

export const traceSchema = z.object({
  id: z.string().min(1),
  task: z.string(),
  model: z.string().optional(),
  steps: z.array(stepSchema),
  tools: z.array(toolDefSchema).optional(),
})
export type Trace = z.infer<typeof traceSchema>

export type Severity = 'error' | 'warning' | 'info'

export interface Finding {
  rule: string
  severity: Severity
  message: string
  /** index into trace.steps, when the finding is about one step */
  step?: number
}

export type Label = 'pass' | 'fail'

export interface HumanLabel {
  traceId: string
  label: Label
  note: string
  labeledAt: string
}
