import { z } from 'zod'
import type { HumanLabel } from './types'

const KEY = 'agent-trace-viewer:labels:v1'
const schema = z.array(
  z.object({ traceId: z.string(), label: z.enum(['pass', 'fail']), note: z.string(), labeledAt: z.string() }),
)

export function loadLabels(): HumanLabel[] {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return []
    const parsed = schema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : []
  } catch {
    return []
  }
}

export function saveLabels(labels: HumanLabel[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(labels))
  } catch {
    // storage full or blocked: labels stay in memory for this session
  }
}
