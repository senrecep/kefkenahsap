import type { Payload } from 'payload'
import { Err } from 'tsentials/errors'
import { Result } from 'tsentials/result'

import { routing } from '@/i18n/routing'
import { autoTranslateTargets } from './doc'

/**
 * Owner, 2026-12-03 (#382): tags created before decision 102 have only a Turkish name. Queues one translateDoc job per
 * live tag that lacks a name in a served locale and has no unfinished job yet; the job itself keeps any hand-written
 * name (provenance), so nothing is overwritten. A re-run queues nothing new, except a tag whose AI name another tag
 * already has: the job leaves that locale empty, so every run queues it again (one more AI call). Only the panel switch
 * is checked here: the API key lives in the app, whose job reports a missing one.
 */
export async function queueTagBackfill(payload: Payload, { dryRun }: { dryRun: boolean }): Promise<Result<{ targets: string[]; queued: number[] }>> {
  const settings = await payload.findGlobal({ slug: 'aiSettings', depth: 0 })
  if (settings.enabled === false) return Result.failure(Err.validation('Translate.AiOff', 'AI is switched off in the panel'))
  const targets = await autoTranslateTargets(payload)
  const { docs } = await payload.find({ collection: 'tags', locale: 'all', select: { name: true }, pagination: false, depth: 0 })
  const open = await payload.find({ collection: 'payload-jobs', where: { and: [{ taskSlug: { equals: 'translateDoc' } }, { completedAt: { exists: false } }, { hasError: { not_equals: true } }] }, pagination: false, depth: 0 })
  const pending = new Set(open.docs.map((j) => j.input as { collection?: string; id?: string }).filter((i) => i.collection === 'tags').map((i) => i.id))
  const queued: number[] = []
  for (const doc of docs) {
    const name = (doc.name ?? {}) as unknown as Partial<Record<string, string | null>>
    if (!name[routing.defaultLocale] || !targets.some((l) => !name[l]) || pending.has(String(doc.id))) continue
    if (!dryRun) await payload.jobs.queue({ task: 'translateDoc', input: { collection: 'tags', id: String(doc.id) } })
    queued.push(doc.id)
  }
  return Result.success({ targets, queued })
}
