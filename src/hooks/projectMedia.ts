import type { CollectionAfterChangeHook } from 'payload'

type Rel = number | { id: number } | null | undefined
const relId = (r: Rel) => (typeof r === 'object' && r ? r.id : r) ?? undefined

/**
 * #301 (karar 91: `projects.gallery` and `media.project` stay two links): when a project is published, its gallery
 * and cover photos that belong to no project yet point at it. A photo already linked to another project keeps its
 * link, and nothing is unlinked; changing a link stays a hand edit in the photo panel. Draft saves do nothing, so the
 * wizard's draft leaves `media.project` empty (#299). Runs in the publish transaction: a shallow copy of `req` keeps the
 * transaction while the nested update's locale and `context` stay off the project save still running (as in readMain).
 */
export const linkMediaOnPublish: CollectionAfterChangeHook = async ({ data, doc, req }) => {
  if (data._status === 'draft' || doc._status !== 'published') return doc
  const ids = [...new Set([...((doc.gallery ?? []) as Rel[]), doc.cover as Rel].map(relId).filter((id): id is number => id !== undefined))]
  if (!ids.length) return doc
  const { errors } = await req.payload.update({
    collection: 'media',
    where: { and: [{ id: { in: ids } }, { project: { exists: false } }] },
    data: { project: doc.id },
    depth: 0,
    overrideAccess: true,
    req: { ...req },
    context: { skipAi: true },
  })
  // Non-fatal: the project is live; a refused photo (e.g. publishGate) stays unlinked until a hand edit.
  if (errors.length) req.payload.logger.warn({ project: doc.id, failed: errors.map((e) => e.id) }, 'project publish: some photos were not linked')
  return doc
}
