import { describe, expect, it } from 'vitest'
import { Result } from 'tsentials/result'
import { compareRowCounts } from './rehearsal'

// Input is `psql -At` output of the per-table count query: "table|count" per line.
const ok = (before: string, after: string) => {
  const r = compareRowCounts(before, after)
  if (!r.ok) throw new Error(r.errors[0]?.description)
  return r.value
}

describe('compareRowCounts', () => {
  it('marks each table same / up / down / new / gone, sorted by name', () => {
    const rows = ok('media|568\nleads|12\nprojects|40\nold_t|3\n', 'projects|40\nmedia|570\nleads|11\nai_runs|0\n')
    expect(rows).toEqual([
      { table: 'ai_runs', before: null, after: 0, status: 'new' },
      { table: 'leads', before: 12, after: 11, status: 'down' },
      { table: 'media', before: 568, after: 570, status: 'up' },
      { table: 'old_t', before: 3, after: null, status: 'gone' },
      { table: 'projects', before: 40, after: 40, status: 'same' },
    ])
  })

  it('ignores blank lines', () => {
    expect(ok('\nmedia|1\n\n', 'media|1')).toEqual([{ table: 'media', before: 1, after: 1, status: 'same' }])
  })

  it('fails on a line that is not "table|count" instead of reporting a wrong count', () => {
    const r = compareRowCounts('media|1', 'ERROR: relation does not exist')
    expect(Result.isFailure(r)).toBe(true)
    if (Result.isFailure(r)) expect(r.errors[0]?.code).toBe('Rehearsal.BadCountLine')
  })
})
