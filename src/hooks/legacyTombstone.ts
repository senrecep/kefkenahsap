import type { CollectionBeforeChangeHook, CollectionBeforeDeleteHook, PayloadRequest } from 'payload'

import { stemOf } from '@/lib/media/seoName'
import type { Media } from '@/payload-types'

// #279 (decisions 71, 88, 94): an old WP photo leaves a tombstone before its file can go (trash, or the admin's direct
// delete for good, which skips beforeChange). Every write passes `req`: a failed tombstone aborts the delete with it.

const idOf = (v: Media['category']) => (typeof v === 'object' && v ? v.id : (v ?? null))

async function writeTombstone(req: PayloadRequest, doc: Pick<Media, 'seedKey' | 'filename' | 'seoFilename' | 'seoRetiredStems' | 'category'>) {
  const category = idOf(doc.category)
  const cat = category ? await req.payload.findByID({ collection: 'categories', id: category, locale: 'tr', depth: 0, disableErrors: true, select: { slug: true }, req }) : null
  const stems = [...new Set([...(doc.filename ? [stemOf(doc.filename)] : []), ...((doc.seoRetiredStems as string[] | null) ?? [])])]
  const data = { seedKey: doc.seedKey!, stems, seoFilename: doc.seoFilename ?? null, category: cat ? category : null, categorySlug: cat?.slug ?? null }
  const { docs } = await req.payload.find({ collection: 'legacy-tombstones', where: { seedKey: { equals: doc.seedKey } }, limit: 1, depth: 0, req })
  if (docs[0]) await req.payload.update({ collection: 'legacy-tombstones', id: docs[0].id, data, req })
  else await req.payload.create({ collection: 'legacy-tombstones', data, req })
}

/** Runs after serverTrashTime: trash (null → time) writes the tombstone, restore (time → null) removes it. */
export const tombstoneOnTrash: CollectionBeforeChangeHook = async ({ data, originalDoc, operation, req }) => {
  const seedKey = (originalDoc as Media | undefined)?.seedKey
  if (operation !== 'update' || !seedKey || data.deletedAt === undefined) return data
  if (!originalDoc.deletedAt && data.deletedAt) await writeTombstone(req, { ...originalDoc, ...data, seedKey })
  else if (originalDoc.deletedAt && data.deletedAt === null) await req.payload.delete({ collection: 'legacy-tombstones', where: { seedKey: { equals: seedKey } }, req })
  return data
}

/** Delete for good: the tombstone the trash wrote stays; a photo deleted without the trash gets one now. */
export const tombstoneOnDelete: CollectionBeforeDeleteHook = async ({ id, req }) => {
  const doc = await req.payload.findByID({ collection: 'media', id, trash: true, depth: 0, disableErrors: true, req })
  if (!doc?.seedKey) return
  const { totalDocs } = await req.payload.count({ collection: 'legacy-tombstones', where: { seedKey: { equals: doc.seedKey } }, req })
  if (!totalDocs) await writeTombstone(req, doc)
}
