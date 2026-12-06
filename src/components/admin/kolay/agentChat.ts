import { RESULT_CLOSE, RESULT_OPEN } from '@/ai/agent/markers'
import type { AgentTool } from '@/lib/agent/actions'
import type { CardDetails, Target, TargetResult } from '@/lib/agent/confirm'
import { ACTION_TTL_MS } from '@/lib/agent/ttl'
import { UNDO_DRAFT_TOOLS, undoIds } from '@/lib/agent/undoable'
import type { UIMessage } from 'ai'

/**
 * #310: the chat's pure side. Tool parts arrive as the model got them (JSON between the result markers); everything a
 * card shows comes from there, as the server read it, never from the model's own text.
 */
export type Card = { id: number; tool: AgentTool; args: unknown; targets: Target[]; details: CardDetails }
export type ToolView = { kind: 'card'; card: Card } | { kind: 'links'; preview?: string; form?: string; undo?: number } | { kind: 'note'; text: string } | { kind: 'none' }

const parse = (output: unknown): Record<string, unknown> | undefined => {
  if (typeof output !== 'string' || !output.startsWith(RESULT_OPEN) || !output.endsWith(RESULT_CLOSE)) return undefined
  try {
    const v = JSON.parse(output.slice(RESULT_OPEN.length, -RESULT_CLOSE.length)) as unknown
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}
// Only the admin's own pages: a path, never another site.
const adminHref = (v: unknown) => (typeof v === 'string' && v.startsWith('/') && !v.startsWith('//') ? v : undefined)

export function toolView(toolName: string, output: unknown): ToolView {
  const r = parse(output)
  if (!r) return { kind: 'none' }
  if (typeof r.hata === 'string') return { kind: 'note', text: r.hata }
  const k = r.kart as { id?: unknown; islem?: unknown; girdi?: unknown; hedefler?: unknown; ayrintilar?: unknown } | undefined
  if (k && typeof k.id === 'number' && k.islem === toolName && Array.isArray(k.hedefler))
    return { kind: 'card', card: { id: k.id, tool: toolName as AgentTool, args: k.girdi, targets: k.hedefler as Target[], details: (k.ayrintilar ?? {}) as CardDetails } }
  const preview = adminHref(r.preview)
  const form = adminHref(r.form)
  // #384: a guide/project draft the agent started can be undone by its audit row (the draft goes to the trash).
  const undo = (UNDO_DRAFT_TOOLS as readonly string[]).includes(toolName) && typeof r.islem === 'number' ? r.islem : undefined
  return preview || form ? { kind: 'links', ...(preview ? { preview } : {}), ...(form ? { form } : {}), ...(undo ? { undo } : {}) } : { kind: 'none' }
}

/** #384: the card ids in a saved chat's tool outputs, to read their current status when it is reopened. */
export const cardIds = (messages: UIMessage[]): number[] =>
  messages.flatMap((m) =>
    m.parts.flatMap((p) => {
      if (!p.type.startsWith('tool-') || !('output' in p)) return []
      const v = toolView(p.type.slice('tool-'.length), p.output)
      return v.kind === 'card' ? [v.card.id] : []
    }),
  )

export type CardState =
  | { kind: 'open'; until?: number }
  | { kind: 'busy' }
  | { kind: 'done'; text: string; errors: string[]; undo: boolean }
  | { kind: 'cancelled' }
  | { kind: 'expired'; note?: string }
  | { kind: 'error'; note: string }
export type StoredCard = { status: string; expiresAt: string; result?: unknown }

/** The receipt after "Evet"; #384: `undo` = "Geri al" has something to reverse. */
export const doneState = (card: Card, result: { status: string; targets: TargetResult[] }): CardState => ({ kind: 'done', ...receiptText(card, result), undo: undoIds(card.tool, result.targets).length > 0 })

/** #384: a card of a reopened chat as the server last saw it: done → its receipt, still pending → open until its expiry, else passive. */
export function restoredCard(card: Card, row: StoredCard | undefined, nowMs: number): CardState {
  const targets = (row?.result as { targets?: TargetResult[] } | null | undefined)?.targets
  if ((row?.status === 'executed' || row?.status === 'failed') && targets) return doneState(card, { status: row.status, targets })
  const until = row ? Date.parse(row.expiresAt) : NaN
  return row?.status === 'pending' && until > nowMs ? { kind: 'open', until } : { kind: 'expired' }
}

const NOUN: Record<string, string> = { media: 'fotoğraf', projects: 'proje', guides: 'yazı', pages: 'sayfa', categories: 'kategori', tags: 'etiket', references: 'referans' }
const nounOf = (card: Card) => NOUN[(card.args as { collection?: string } | undefined)?.collection ?? 'media'] ?? 'kayıt'
const count = (card: Card) => card.targets.length
const MEDIA_TEXT: Record<string, string> = { title: 'Başlık', alt: 'Tarif', caption: 'Açıklama' }

type Copy = { title: string; consequence: string; yes: string; danger: boolean; lines: string[] }
type Verb = { title: (n: number, noun: string, card: Card) => string; done: (n: number, noun: string, card: Card) => string; yes: string; consequence?: (card: Card) => string; lines?: (card: Card) => string[] }
const tagName = (card: Card) => String((card.args as { name?: unknown } | undefined)?.name ?? '')

const VERBS: Record<AgentTool, Verb> = {
  trashDocs: { title: (n, w) => `${n} ${w} çöp kutusuna taşınsın mı?`, done: (n, w) => `${n} ${w} çöp kutusuna taşındı`, yes: 'Evet, çöpe at', consequence: () => 'Çöp kutusuna gider, 7 gün içinde geri alabilirsiniz.' },
  restoreFromTrash: {
    title: (n, w) => `${n} ${w} geri yüklensin mi?`,
    done: (n, w) => `${n} ${w} geri yüklendi`,
    yes: 'Evet, geri yükle',
    consequence: (c) => {
      const live = c.targets.filter((t) => t.goesLive).length
      return live ? `${live} kayıt yeniden sitede görünecek.` : 'Kayıtlar çöp kutusundan çıkar, sitede görünmez.'
    },
  },
  publish: { title: (n, w) => `${n} ${w} yayınlansın mı?`, done: (n, w) => `${n} ${w} yayınlandı`, yes: 'Evet, yayınla', consequence: () => 'Sitede herkes görecek.' },
  unpublish: { title: (n, w) => `${n} ${w} yayından kaldırılsın mı?`, done: (n, w) => `${n} ${w} yayından kaldırıldı`, yes: 'Evet, yayından kaldır', consequence: () => 'Sitede artık görünmez; taslak olarak kalır.' },
  approveMedia: { title: (n) => `${n} fotoğraf onaylansın mı?`, done: (n) => `${n} fotoğraf onaylandı`, yes: 'Evet, onayla', consequence: () => 'Sitede herkes görecek.' },
  setCategory: {
    title: (n) => `${n} fotoğrafın kategorisi değişsin mi?`,
    done: (n) => `${n} fotoğrafın kategorisi değişti`,
    yes: 'Evet, değiştir',
    lines: (c) => (c.details.category ? [`Yeni kategori: ${c.details.category.title}`] : []),
  },
  addTags: {
    title: (n) => `${n} fotoğrafa etiket eklensin mi?`,
    done: (n) => `${n} fotoğrafa etiket eklendi`,
    yes: 'Evet, ekle',
    consequence: () => 'Fotoğrafların mevcut etiketleri kalır.',
    lines: (c) => (c.details.tags?.length ? [`Eklenecek etiketler: ${c.details.tags.map((t) => t.title).join(', ')}`] : []),
  },
  updateMediaFields: {
    title: (n) => `${n} fotoğrafın yazıları değişsin mi?`,
    done: (n) => `${n} fotoğrafın yazıları değişti`,
    yes: 'Evet, değiştir',
    // The server keeps only these three fields (TOOL_ARGS.updateMediaFields); the card shows what will be written.
    lines: (c) =>
      Object.entries((c.args as { data?: Record<string, unknown> } | undefined)?.data ?? {})
        .filter(([k, v]) => MEDIA_TEXT[k] && typeof v === 'string')
        .map(([k, v]) => `${MEDIA_TEXT[k]}: ${v}`),
  },
  createTag: { title: (_n, _w, c) => `«${tagName(c)}» etiketi oluşturulsun mu?`, done: (_n, _w, c) => `«${tagName(c)}» etiketi oluşturuldu`, yes: 'Evet, oluştur' },
}

export function cardCopy(card: Card): Copy {
  const v = VERBS[card.tool]
  return { title: v.title(count(card), nounOf(card), card), consequence: v.consequence?.(card) ?? '', yes: v.yes, danger: card.tool === 'trashDocs', lines: v.lines?.(card) ?? [] }
}

/** After "Evet": what was done, and each failed target by its title with the server's Turkish reason. */
export function receiptText(card: Card, result: { status: string; targets: TargetResult[] }): { text: string; errors: string[] } {
  const ok = result.targets.filter((t) => t.ok).length
  const failed = result.targets.filter((t) => !t.ok)
  const title = (id: number) => card.targets.find((t) => t.id === id)?.title || `#${id}`
  const done = VERBS[card.tool].done(ok, nounOf(card), card)
  return {
    text: failed.length ? `${ok ? `${done}; ` : ''}${failed.length} kayıt yapılamadı` : done,
    errors: failed.map((t) => (card.tool === 'createTag' ? (t.error ?? 'İşlem tamamlanamadı.') : `${title(t.id)}: ${t.error ?? 'İşlem tamamlanamadı.'}`)),
  }
}

/** A phone clock can be minutes off the server's: the card counts its 10 minutes from when it arrived. */
export const cardDeadline = (receivedAtMs: number) => receivedAtMs + ACTION_TTL_MS

const NETWORK = 'Asistana ulaşılamadı. İnternet bağlantınızı kontrol edip tekrar deneyin.'
// The agent endpoint's own stream error text (toUIMessageStreamResponse onError).
const STREAM_ERROR = 'Asistan şu an yanıt veremiyor. Biraz sonra tekrar deneyin.'

/** useChat's error: a refused request carries the endpoint's `{ error }` body as its message (createUIApiCallError). */
export function chatErrorText(err: Error | undefined): string {
  const m = err?.message ?? ''
  if (m === STREAM_ERROR) return m
  try {
    const body = JSON.parse(m) as { error?: unknown }
    if (typeof body?.error === 'string' && body.error) return body.error
  } catch {
    // not a JSON body: a network failure or an SDK message, never shown as is
  }
  return NETWORK
}

/** The finish metadata's `stoppedBy` (budget or agent cap reached between steps). */
export function stoppedText(code: unknown): string | undefined {
  if (typeof code !== 'string' || !code) return undefined
  if (code.startsWith('AI.AgentCap')) return 'Yanıt yarıda kaldı: asistanın bu ayki harcama tavanı doldu.'
  if (code === 'AI.BudgetExceeded') return 'Yanıt yarıda kaldı: bu ayki yapay zekâ bütçesi doldu.'
  return 'Yanıt yarıda kaldı: bu ayki yapay zekâ bütçesi yetmedi.'
}

const ACTIVITY: Record<string, string> = {
  searchMedia: 'Fotoğraflara bakıyorum…',
  getDoc: 'Kayda bakıyorum…',
  whereUsed: 'Kullanıldığı yerlere bakıyorum…',
  listCategories: 'Kategorilere bakıyorum…',
  listTags: 'Etiketlere bakıyorum…',
  listTrash: 'Çöp kutusuna bakıyorum…',
  createGuideDraft: 'Yazı taslağını başlatıyorum…',
  createProjectDraft: 'Proje taslağını başlatıyorum…',
  draftCategoryText: 'Kategori metnini başlatıyorum…',
  updateFields: 'Taslağı güncelliyorum…',
}
export const activityText = (toolName: string) => ACTIVITY[toolName] ?? (Object.hasOwn(VERBS, toolName) ? 'Onay kartını hazırlıyorum…' : 'Çalışıyorum…')
