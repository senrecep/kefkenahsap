import type { Payload, TypedUser } from 'payload'
import type { DateTimeProvider } from 'tsentials/time'

import { aiAvailable } from '@/ai/models'
import { monthUsage, summarizeUsage } from '@/ai/usage'
import { aiStalled, mediaWhere } from '@/lib/media/galeri'

import type { HomeCounts } from './home'

/**
 * #291: the editor home counters, read as `user`. Pending uses the Fotoğraflar pill's `where`, failed the photo badge's own
 * rule (aiStalled), so the cards never disagree with the screen they open. Trashed photos are left out (Payload's default).
 */
export async function homeCounts(payload: Payload, user: TypedUser, clock: DateTimeProvider): Promise<HomeCounts> {
  const as = { overrideAccess: false, user } as const
  const pendingWhere = mediaWhere({ filter: 'pending' })
  const [pending, leads, settings] = await Promise.all([
    payload.count({ collection: 'media', where: pendingWhere, ...as }),
    payload.count({ collection: 'leads', where: { status: { equals: 'new' } }, ...as }),
    payload.findGlobal({ slug: 'aiSettings', depth: 0, select: { enabled: true } }),
  ])
  const aiEnabled = aiAvailable(settings.enabled)
  // shortcut: reads every pending photo's AI fields (a few hundred at most); move the rule into SQL if the backlog grows.
  const waiting = aiEnabled
    ? await payload.find({
        collection: 'media',
        where: pendingWhere,
        locale: 'tr',
        depth: 0,
        pagination: false,
        select: { status: true, alt: true, aiSuggestion: true, aiFailure: true, updatedAt: true },
        ...as,
      })
    : { docs: [] }
  const now = clock.utcNowMs()
  return { pending: pending.totalDocs, leads: leads.totalDocs, failed: waiting.docs.filter((d) => aiStalled(d, now, aiEnabled)).length }
}

/** #291: share of this month's AI budget used (null = no limit). Server-side read: the editor cannot read ai-usage itself. */
export async function budgetUsedPct(payload: Payload, clock: DateTimeProvider): Promise<number | null> {
  const [rows, settings] = await Promise.all([
    monthUsage(payload, undefined, clock),
    payload.findGlobal({ slug: 'aiSettings', depth: 0, select: { monthlyBudgetUsd: true } }),
  ])
  return summarizeUsage(rows, settings.monthlyBudgetUsd).usedPct
}
