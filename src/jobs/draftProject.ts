import type { TaskConfig } from 'payload'
import { SystemDateTimeProvider } from 'tsentials/time'

import { runProjectJob } from '@/ai/project/runProject'

/** #299: "Fotoğraflardan proje" in the background; the run record carries the state, the page may close. */
export const draftProjectTask: TaskConfig<'draftProject'> = {
  slug: 'draftProject',
  // No retry: a second attempt would reserve and pay again. A failure is on the run record ("Hazırlanamadı").
  retries: 0,
  inputSchema: [{ name: 'runId', type: 'text', required: true }],
  outputSchema: [{ name: 'result', type: 'text' }],
  handler: async ({ input, req }) => {
    const r = await runProjectJob(req.payload, Number(input.runId), SystemDateTimeProvider)
    return { output: { result: r.ok ? ('projectId' in r.value ? `ok:projects:${r.value.projectId}` : `skipped:${r.value.skipped}`) : r.errors[0]!.code } }
  },
}
