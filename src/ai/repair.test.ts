import { describe, expect, it } from 'vitest'
import { Result } from 'tsentials/result'
import { z } from 'zod'

import { repairJson } from './repair'

const schema = z.object({ title: z.string().min(1), tags: z.array(z.string()).optional() })

describe('repairJson', () => {
  // Expected values are written by hand from what a model actually meant to send.
  it.each([
    ['fenced with a language', '```json\n{"title":"Iroko deck"}\n```', { title: 'Iroko deck' }],
    [
      'fenced without closing fence (cut off)',
      '```\n{"title":"Iroko deck"}',
      { title: 'Iroko deck' },
    ],
    [
      'prose around the object',
      'İşte sonuç: {"title":"Iroko deck"} umarım işinize yarar',
      { title: 'Iroko deck' },
    ],
    ['trailing comma in object', '{"title":"Iroko deck",}', { title: 'Iroko deck' }],
    [
      'trailing comma in array',
      '{"title":"Iroko deck","tags":["teak","deck",]}',
      { title: 'Iroko deck', tags: ['teak', 'deck'] },
    ],
    ['comma-bracket text inside a string is kept', '{"title":"a, ]b,}"}', { title: 'a, ]b,}' }],
    [
      'cut off after a comma',
      '{"title":"Iroko deck","tags":["teak",',
      { title: 'Iroko deck', tags: ['teak'] },
    ],
    ['cut off after a key', '{"title":"Iroko deck","tags":', { title: 'Iroko deck' }],
    ['escaped quote in a closed string', '{"title":"12\\" deck"', { title: '12" deck' }],
  ])('%s', (_name, text, expected) => {
    const r = repairJson(text, schema)
    expect(Result.isSuccess(r) && r.value).toEqual(expected)
  })

  it.each([
    ['valid JSON, wrong shape', '{"nope":1}', 'AI.RepairSchemaMismatch'],
    ['valid JSON, empty title', '{"title":""}', 'AI.RepairSchemaMismatch'],
    ['no JSON at all', 'Üzgünüm, yardımcı olamam.', 'AI.RepairInvalidJson'],
    ['broken beyond repair', '{"title" "x"}', 'AI.RepairInvalidJson'],
    // A value cut off mid-string is partial content, not a missing bracket: never accept it.
    ['cut off inside a string', '{"title":"Iroko de', 'AI.RepairInvalidJson'],
    ['cut off inside an array string', '{"title":"Iroko deck","tags":["teak","de', 'AI.RepairInvalidJson'],
    ['cut off after an escaped quote', '{"title":"12\\" deck', 'AI.RepairInvalidJson'],
  ])('%s fails with %s', (_name, text, code) => {
    const r = repairJson(text, schema)
    expect(Result.isFailure(r) && r.errors[0]?.code).toBe(code)
  })
})
