import type { DateTimeProvider } from 'tsentials/time'

/** Decision 69: a document stays in the trash for 7 days (from its server-written `deletedAt`, src/lib/trash/time.ts). */
export const TRASH_DAYS = 7

/** #280: documents trashed before this ISO time are deleted for good. */
export const purgeCutoff = (clock: DateTimeProvider): string => new Date(clock.utcNowMs() - TRASH_DAYS * 86_400_000).toISOString()

/**
 * #280: the trash-enabled collections in purge order, media last: purging a project or category first lets the DB
 * drop its photo links (projects_rels.media_id cascade, media.category_id set null) before the photos themselves go.
 * Taken from the config, so a collection that turns its trash on joins the job without a change here.
 */
export const purgeOrder = (collections: { slug: string; trash?: boolean }[]): string[] => {
  const slugs = collections.filter((c) => c.trash).map((c) => c.slug)
  return [...slugs.filter((s) => s !== 'media'), ...slugs.filter((s) => s === 'media')]
}
