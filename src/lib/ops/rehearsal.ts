import { Result } from 'tsentials/result'
import { Err } from 'tsentials/errors'

// Migration rehearsal (#263): row counts per table before and after `bun run migrate` on a restored dump.
export type RowCount = { table: string; before: number | null; after: number | null; status: 'same' | 'up' | 'down' | 'new' | 'gone' }

const parse = (text: string): Result<Map<string, number>> => {
  const counts = new Map<string, number>()
  for (const line of text.split('\n').filter((l) => l.trim())) {
    const m = /^([^|]+)\|(\d+)$/.exec(line.trim())
    if (!m) return Result.failure(Err.validation('Rehearsal.BadCountLine', `Not a "table|count" line: ${line}`))
    counts.set(m[1]!, Number(m[2]))
  }
  return Result.success(counts)
}

const status = (b: number | null, a: number | null): RowCount['status'] =>
  b === null ? 'new' : a === null ? 'gone' : a === b ? 'same' : a > b ? 'up' : 'down'

export const compareRowCounts = (beforeText: string, afterText: string): Result<RowCount[]> =>
  Result.map(Result.combine(parse(beforeText), parse(afterText)), ([before, after]) =>
    [...new Set([...before.keys(), ...after.keys()])].sort().map((table) => {
      const b = before.get(table) ?? null
      const a = after.get(table) ?? null
      return { table, before: b, after: a, status: status(b, a) }
    }),
  )
