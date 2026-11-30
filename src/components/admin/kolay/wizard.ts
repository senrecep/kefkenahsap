// #297: pure helpers for the guide wizard screen (client side).

export type WizardDraft = { topic: string; notes: string; mediaIds: number[] }
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export const DRAFT_KEY = 'kp-yeni-yazi'
const EMPTY: WizardDraft = { topic: '', notes: '', mediaIds: [] }

/** The unsent wizard input (PLAN §15.3: localStorage, try/catch), so a dropped session or a reload loses nothing. */
export function readDraft(store: Store): WizardDraft {
  try {
    const d = JSON.parse(store.getItem(DRAFT_KEY) ?? 'null') as Partial<Record<keyof WizardDraft, unknown>> | null
    if (!d || typeof d !== 'object') return EMPTY
    return {
      topic: typeof d.topic === 'string' ? d.topic : '',
      notes: typeof d.notes === 'string' ? d.notes : '',
      mediaIds: Array.isArray(d.mediaIds) ? d.mediaIds.filter((id): id is number => Number.isSafeInteger(id) && (id as number) > 0) : [],
    }
  } catch {
    return EMPTY
  }
}

export function writeDraft(store: Store, d: WizardDraft): void {
  try {
    if (!d.topic.trim() && !d.notes.trim() && d.mediaIds.length === 0) store.removeItem(DRAFT_KEY)
    else store.setItem(DRAFT_KEY, JSON.stringify(d))
  } catch {
    // Private window or blocked storage: the wizard still works, it just forgets on reload.
  }
}

/** Keeps only the saved photo ids still on screen: a hidden pick could be neither seen nor unticked, yet it would be sent. */
export const shownOnly = (d: WizardDraft, shown: readonly { id: number }[]): WizardDraft => ({ ...d, mediaIds: d.mediaIds.filter((id) => shown.some((p) => p.id === id)) })

/** The "preparing" line's fill from elapsed time (surface brief §4: looks determinate, never claims a percentage). */
export const progressShare = (elapsedMs: number) => Math.min(0.9, Math.max(0, elapsedMs / 60_000))

/** PLAN §15.3: the admin always sees the cost, the editor only once 80% of the month's budget is used. */
export const showCost = (role: string | undefined, usedPct: number | null) => role === 'admin' || (usedPct != null && usedPct >= 80)

const usd = new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 4 })
export const costText = (costUsd: number | null | undefined) => (costUsd == null ? null : `Bu yazının yapay zekâ maliyeti: ${usd.format(costUsd)} $`)
