import { WIZARDS } from '@/components/admin/kolay/prepared'
import { type AdminViews, viewHref } from '@/components/admin/kolay/tabs'

/**
 * "Önizle" for a run an agent tool started (#308): the run's wizard screen, which shows the preview once it is ready
 * (guide, project, category text). A kind whose wizard view is not registered points to Hazırlananlar.
 */
export function runPreview(kind: string, runId: number, views: AdminViews, admin: string): string | null {
  const wizard = Object.hasOwn(WIZARDS, kind) ? viewHref(views, [WIZARDS[kind]![0]], admin) : undefined
  return wizard ? `${wizard}?run=${runId}` : (viewHref(views, ['hazirlananlar'], admin) ?? null)
}

/** "Formda aç": the record's edit screen. */
export const formLink = (collection: string, id: number, admin: string) => `${admin}/collections/${collection}/${id}`
