import { type AdminViews, viewHref } from './tabs'

export type PreparedRun = { id: number; kind?: string; status: string; input?: unknown; resultRef?: string | null; error?: string | null; createdAt: string }
export type PreparedItem = { id: number; topic: string; when: string; href: string | null; error: string | null }
export type PreparedGroup = { key: 'ready' | 'busy' | 'failed'; title: string; items: PreparedItem[] }

const rtf = new Intl.RelativeTimeFormat('tr', { numeric: 'auto' })
const STEPS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['day', 86_400_000],
  ['hour', 3_600_000],
  ['minute', 60_000],
]

/** "5 dakika önce", "2 saat önce" (surface brief: relative dates, digits). */
export function ago(iso: string, nowMs: number): string {
  const diff = nowMs - Date.parse(iso)
  for (const [unit, ms] of STEPS) if (diff >= ms) return rtf.format(-Math.floor(diff / ms), unit)
  return 'şimdi'
}

const GROUPS: [PreparedGroup['key'], string, string[]][] = [
  ['ready', 'Hazır', ['ready']],
  ['busy', 'Hazırlanıyor', ['running', 'queued']],
  ['failed', 'Hazırlanamadı', ['failed']],
]

// Each run kind's wizard view and the topic shown when its input has none (#302: category texts).
const WIZARDS: Record<string, [view: string, fallback: string]> = {
  wizardGuide: ['yeni-yazi', 'Yeni yazı'],
  draftCategory: ['kategori-metni', 'Kategori metni'],
}

/**
 * #296: the "Hazırlananlar" screen, runs in the order given (newest first). An item returns to its wizard on that run
 * once its wizard screen is registered (`yeni-yazi` #297, `kategori-metni` #302); until then only a saved draft links,
 * to its form.
 */
export function preparedGroups(runs: PreparedRun[], views: AdminViews, nowMs: number, admin = '/admin'): PreparedGroup[] {
  const projectWizard = viewHref(views, ['yeni-proje'], admin)
  const item = (r: PreparedRun): PreparedItem => {
    const [view, fallback] = WIZARDS[r.kind ?? 'wizardGuide'] ?? WIZARDS.wizardGuide!
    const wizard = viewHref(views, [view], admin)
    const [collection, docId] = r.resultRef?.split(':') ?? []
    const form = r.status === 'ready' && collection && docId ? `${admin}/collections/${collection}/${docId}` : null
    // #299/#301: a project run returns to the project wizard once registered; until then a ready one opens its form.
    if (r.kind === 'draftProject')
      return { id: r.id, topic: 'Fotoğraflardan proje', when: ago(r.createdAt, nowMs), href: projectWizard ? `${projectWizard}?run=${r.id}` : form, error: r.status === 'failed' ? (r.error ?? null) : null }
    const topic = (r.input as { topic?: unknown } | null)?.topic
    return {
      id: r.id,
      topic: typeof topic === 'string' && topic ? topic : fallback,
      when: ago(r.createdAt, nowMs),
      href: wizard ? `${wizard}?run=${r.id}` : form,
      error: r.status === 'failed' ? (r.error ?? null) : null,
    }
  }
  return GROUPS.map(([key, title, statuses]) => ({ key, title, items: runs.filter((r) => statuses.includes(r.status)).map(item) })).filter((g) => g.items.length)
}
