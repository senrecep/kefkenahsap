import { Err } from 'tsentials/errors'
import { safeJsonParse } from 'tsentials/json'
import { Result } from 'tsentials/result'
import type { z } from 'zod'

/**
 * Best-effort fix of a model's almost-JSON (decision 53, PLAN §8 repair pass): drops code fences and text around the
 * value, trailing commas, and closes missing brackets (dangling comma or key, open brackets). A value cut off inside a
 * string is partial content, not a missing bracket, so it is left unparseable and the chain moves on.
 */
function closeJson(text: string): string {
  const start = text.search(/[{[]/)
  if (start < 0) return text
  let out = ''
  const stack: string[] = []
  let inString = false
  let escaped = false
  for (const ch of text.slice(start)) {
    if (inString) {
      out += ch
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') inString = true
    else if (ch === '{' || ch === '[') stack.push(ch === '{' ? '}' : ']')
    else if (ch === '}' || ch === ']') {
      out = out.replace(/,\s*$/, '')
      stack.pop()
      if (!stack.length) return out + ch // the value is complete: ignore whatever follows (closing fence, prose)
    }
    out += ch
  }
  if (inString) return text
  // Cut off after a key or a comma: drop the dangling part so the closed value parses.
  out = out.replace(/,?\s*"(?:[^"\\]|\\.)*"\s*:\s*$/, '').replace(/,\s*$/, '')
  return out + stack.reverse().join('')
}

export function repairJson<S extends z.ZodType>(text: string, schema: S): Result<z.infer<S>> {
  return Result.then(
    Result.mapError(safeJsonParse(closeJson(text)), () => [
      Err.validation('AI.RepairInvalidJson', 'Model answer is not repairable JSON'),
    ]),
    (json) => {
      const parsed = schema.safeParse(json)
      return parsed.success
        ? Result.success(parsed.data as z.infer<S>)
        : Result.failure(
            Err.validation(
              'AI.RepairSchemaMismatch',
              `Repaired JSON does not match the schema: ${parsed.error.message.slice(0, 200)}`,
            ),
          )
    },
  )
}
