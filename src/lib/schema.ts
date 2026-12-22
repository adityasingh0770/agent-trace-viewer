/**
 * A small validator for the JSON Schema subset used in tool definitions:
 * type, properties, required, additionalProperties: false, enum, items, minimum/maximum.
 * Returns human-readable problems; an empty list means the input is valid.
 */
type Schema = Record<string, unknown>

const typeOf = (v: unknown): string => {
  if (v === null) return 'null'
  if (Array.isArray(v)) return 'array'
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number'
  return typeof v
}

const matchesType = (v: unknown, t: string) => {
  const actual = typeOf(v)
  return actual === t || (t === 'number' && actual === 'integer')
}

export function validate(value: unknown, schema: Schema, path = 'input'): string[] {
  const problems: string[] = []
  const t = schema.type
  if (typeof t === 'string' && !matchesType(value, t)) return [`${path} should be ${t}, got ${typeOf(value)}`]
  if (Array.isArray(t) && !t.some((x) => typeof x === 'string' && matchesType(value, x)))
    return [`${path} should be one of ${t.join('/')}, got ${typeOf(value)}`]

  if (Array.isArray(schema.enum) && !schema.enum.some((e) => JSON.stringify(e) === JSON.stringify(value)))
    problems.push(`${path} must be one of ${schema.enum.map((e) => JSON.stringify(e)).join(', ')}`)

  if (typeof value === 'number') {
    if (typeof schema.minimum === 'number' && value < schema.minimum) problems.push(`${path} must be ≥ ${schema.minimum}`)
    if (typeof schema.maximum === 'number' && value > schema.maximum) problems.push(`${path} must be ≤ ${schema.maximum}`)
  }

  if (typeOf(value) === 'object') {
    const obj = value as Record<string, unknown>
    const props = (schema.properties ?? {}) as Record<string, Schema>
    for (const key of (schema.required as string[] | undefined) ?? [])
      if (!(key in obj)) problems.push(`${path}.${key} is required`)
    for (const [key, v] of Object.entries(obj)) {
      if (props[key]) problems.push(...validate(v, props[key], `${path}.${key}`))
      else if (schema.additionalProperties === false) problems.push(`${path}.${key} is not an allowed field`)
    }
  }

  if (Array.isArray(value) && schema.items && typeof schema.items === 'object')
    value.forEach((v, i) => problems.push(...validate(v, schema.items as Schema, `${path}[${i}]`)))

  return problems
}
