import type { TaskConfig } from 'payload'
import { SystemDateTimeProvider } from 'tsentials/time'

import { runCategoryJob } from '@/ai/wizard/runCategory'

/** #302: the category text wizard in the background; the text waits on the run until "Taslağı kaydet". */
export const draftCategoryTask: TaskConfig<'draftCategory'> = {
  slug: 'draftCategory',
  // No retry: a second attempt would reserve and pay again. A failure is on the run record ("Hazırlanamadı").
  retries: 0,
  inputSchema: [{ name: 'runId', type: 'text', required: true }],
  outputSchema: [{ name: 'result', type: 'text' }],
  handler: async ({ input, req }) => {
    const r = await runCategoryJob(req.payload, Number(input.runId), SystemDateTimeProvider)
    return { output: { result: r.ok ? ('categoryId' in r.value ? `ok:categories:${r.value.categoryId}` : `skipped:${r.value.skipped}`) : r.errors[0]!.code } }
  },
}
