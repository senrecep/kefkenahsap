import type { TaskConfig } from 'payload'

import { syncDocLocales } from '@/ai/translate/doc'

/** #303: queued when a document's Turkish text changes (src/hooks/autoTranslate.ts); drafts the other locales. */
export const translateDocTask: TaskConfig<'translateDoc'> = {
  slug: 'translateDoc',
  retries: 1,
  inputSchema: [
    { name: 'collection', type: 'text', required: true },
    { name: 'id', type: 'text', required: true },
  ],
  outputSchema: [{ name: 'result', type: 'text' }],
  // One run per document at a time: two runs would both write the same locales and provenance. A duplicate queued job
  // is harmless; it reads its work from the provenance and finds nothing to do.
  concurrency: ({ input }) => `doc:${input.collection}:${input.id}`,
  handler: async ({ input, req }) => {
    const r = await syncDocLocales({ payload: req.payload, req, collection: input.collection, id: input.id })
    // Refusals (budget, model failure, document deleted, not translatable) are the job's result, not a job failure.
    return { output: { result: r.ok ? `ok:${r.value.locales.join(',') || 'none'}${r.value.stale.length ? ` stale:${r.value.stale.join(',')}` : ''}` : r.errors[0]!.code } }
  },
}
