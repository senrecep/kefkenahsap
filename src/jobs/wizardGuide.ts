import type { TaskConfig } from 'payload'
import { SystemDateTimeProvider } from 'tsentials/time'

import { runGuideJob } from '@/ai/wizard/runGuide'

/** #296: the guide wizard in the background (20–60 s): the run record carries the state, the page may close. */
export const wizardGuideTask: TaskConfig<'wizardGuide'> = {
  slug: 'wizardGuide',
  // No retry: a second attempt would reserve and pay again. A failure is on the run record ("Hazırlanamadı").
  retries: 0,
  inputSchema: [{ name: 'runId', type: 'text', required: true }],
  outputSchema: [{ name: 'result', type: 'text' }],
  handler: async ({ input, req }) => {
    const r = await runGuideJob(req.payload, Number(input.runId), SystemDateTimeProvider)
    return { output: { result: r.ok ? ('guideId' in r.value ? `ok:guides:${r.value.guideId}` : `skipped:${r.value.skipped}`) : r.errors[0]!.code } }
  },
}
