// AI sihirbaz işleri (#296): pure rules for an `ai-runs` record, kept apart from Payload.
import { Err } from 'tsentials/errors'
import { Result } from 'tsentials/result'

import { positiveId } from '@/ai/guard'
import { MAX_NOTES, MAX_NOTES_CHARS } from '@/ai/draft/draft'
import type { WizardGuide } from '@/ai/prompts/wizardGuide'

/** #296: the wizard job's own queue, so a run never waits behind a bulk of photo jobs (src/jobs/kick.ts JOB_QUEUES). */
export const WIZARD_QUEUE = 'ai-wizard'

export type GuideRunInput = { topic: string; notes: string[]; mediaIds: number[] }

const MAX_TOPIC = 200
export const MAX_WIZARD_PHOTOS = 24

/** Optional wizard notes, one per line (dictation is fine); list markers are dropped. */
export function wizardNotes(value: unknown): Result<string[]> {
  const raw = typeof value === 'string' ? value : ''
  if (raw.length > MAX_NOTES_CHARS) return Result.failure(Err.validation('Draft.NotesTooLong', `notes over ${MAX_NOTES_CHARS}`))
  const notes = raw
    .split('\n')
    .map((l) => l.replace(/^\s*[-*•]\s*/, '').trim())
    .filter(Boolean)
  if (notes.length > MAX_NOTES) return Result.failure(Err.validation('Draft.NotesTooLong', `notes over ${MAX_NOTES} lines`))
  return Result.success(notes)
}

/** POST /api/ai/runs body for a guide: a topic, optional notes (one per line, dictation is fine) and optional photo ids. */
export function parseGuideRunInput(body: unknown): Result<GuideRunInput> {
  const b = (body ?? {}) as { topic?: unknown; notes?: unknown; mediaIds?: unknown }
  const topic = typeof b.topic === 'string' ? b.topic.trim() : ''
  if (!topic) return Result.failure(Err.validation('Wizard.TopicRequired', 'topic is empty'))
  if (topic.length > MAX_TOPIC) return Result.failure(Err.validation('Wizard.TopicTooLong', `topic over ${MAX_TOPIC}`))
  const notes = wizardNotes(b.notes)
  if (!notes.ok) return Result.failure(notes.errors[0]!)
  const ids = b.mediaIds === undefined ? [] : Array.isArray(b.mediaIds) ? b.mediaIds.map(positiveId) : [undefined]
  if (ids.length > MAX_WIZARD_PHOTOS || ids.some((id) => id === undefined)) return Result.failure(Err.validation('Wizard.BadRequest', 'bad mediaIds'))
  return Result.success({ topic, notes: notes.value, mediaIds: ids as number[] })
}

/** `base`, or `base-2`, `base-3`… whichever is not taken yet (docs/PLAN.md §15.5: a taken slug must not fail the draft). */
export function freeSlug(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base
  let n = 2
  while (taken.has(`${base}-${n}`)) n++
  return `${base}-${n}`
}

// Every wizard kind shares these, so none names a guide (#302).
const GENERAL = 'Hazırlanamadı. Sihirbazı yeniden başlatın.'
// Editor screens say "yapay zekâ", not "AI" (surface brief, copy rules); the budget sentence is the brief's own.
const MESSAGES: Record<string, string> = {
  'AI.BudgetExceeded': 'Bu ay için yapay zekâ bütçesi doldu. Fotoğraf yükleme ve elle düzenleme çalışmaya devam eder.',
  'AI.BudgetInsufficient': 'Bu iş aylık yapay zekâ bütçesinin kalanını aşabilir. Notları kısaltın ya da yöneticiden bütçeyi artırmasını isteyin.',
  'AI.PaymentRequired': 'Yapay zekâ hizmetinin kredisi bitti. Yöneticiye haber verin.',
  'AI.AllModelsFailed': 'Yapay zekâ şu an cevap vermedi. Biraz sonra sihirbazı yeniden başlatın.',
  'AI.NoModels': 'Bu iş için model ayarlı değil. Yöneticiye haber verin.',
  'Run.Stuck': 'Hazırlık yarıda kaldı (sunucu yeniden başladı). Sihirbazı yeniden başlatın.',
}

/**
 * #297: why "Taslağı kaydet" failed. Only an unexpected error says "try again"; a refused update (403) or a rejected
 * value (400) would fail the same way next time.
 */
export function saveErrorOf(e: unknown, guideId: number) {
  const status = (e as { status?: number } | null)?.status
  const detail = String((e as Error)?.message ?? e).slice(0, 300)
  if (status === 404) return Err.notFound('Run.DraftGone', `guide ${guideId}`)
  if (status === 403) return Err.forbidden('Run.SaveForbidden', detail)
  if (status === 400) return Err.validation('Run.SaveInvalid', detail)
  return Err.unexpected('Run.SaveFailed', detail)
}

const PROJECT_MESSAGES: Record<string, string> = {
  'AI.BudgetInsufficient': 'Bu proje aylık yapay zekâ bütçesinin kalanını aşabilir. Anlatımı kısaltın ya da yöneticiden bütçeyi artırmasını isteyin.',
}

/** The text a failed run shows the editor; the error's description goes to the log only. */
export const runErrorMessage = (code: string, kind?: unknown) =>
  kind === 'draftProject' ? (PROJECT_MESSAGES[code] ?? MESSAGES[code] ?? 'Proje hazırlanamadı. Sihirbazı yeniden başlatın.') : (MESSAGES[code] ?? GENERAL)

/** The admin reads every run, an editor only their own (GET /api/ai/runs/:id answers 403 otherwise). */
export function canReadRun(user: { id: number | string; role?: string } | null | undefined, run: { user?: number | { id: number } | null }): boolean {
  if (!user?.role) return false
  if (user.role === 'admin') return true
  const owner = typeof run.user === 'object' && run.user ? run.user.id : run.user
  return owner != null && owner === user.id
}

/** Guide create data from the model output, field by field: nothing else it returns (e.g. `_status`) gets through. */
export function guideDraftData(output: WizardGuide, a: { slug: string; body: unknown }) {
  return {
    title: output.title,
    slug: a.slug,
    excerpt: output.excerpt,
    body: a.body,
    faq: output.faq.map(({ q, a }) => ({ q, a })),
    seo: { title: output.seo.title, description: output.seo.description },
    ...(output.coverMediaId !== null ? { cover: output.coverMediaId } : {}),
    relatedCategories: output.relatedCategoryIds,
  }
}

/** Refusals of a wizard start or save, in the editor's words (the endpoint and the agent's draft tools, #308). */
export const WIZARD_MESSAGES: Record<string, { status: number; message: string }> = {
  'Wizard.TopicRequired': { status: 400, message: 'Yazının konusunu birkaç kelimeyle yazın.' },
  'Wizard.TopicTooLong': { status: 400, message: 'Konu en çok 200 karakter olabilir. Ayrıntıları notlara yazın.' },
  'Wizard.BadRequest': { status: 400, message: 'Seçilen fotoğraflar okunamadı. Sayfayı yenileyip yeniden seçin.' },
  'Wizard.NarrationRequired': { status: 400, message: 'İşi birkaç cümleyle anlatın.' },
  'Wizard.NarrationTooLong': { status: 400, message: 'Anlatım en çok 4.000 karakter olabilir. Kısaltıp yeniden deneyin.' },
  'Wizard.PhotosRequired': { status: 400, message: 'Projeye en az bir fotoğraf seçin.' },
  'Wizard.BadFact': { status: 400, message: 'Künyede hatalı bir değer var. Yılı 1980–2100 arasında, alanı birimiyle yazın.' },
  'Wizard.CategoryRequired': { status: 400, message: 'Bir kategori seçin.' },
  // #302: "Metin", not "Yazı": a category text and a project are not guides.
  'Run.NotReady': { status: 409, message: 'Metin hâlâ hazırlanıyor ya da hazırlanamadı. Hazır olunca kaydedebilirsiniz.' },
  'Run.AlreadySaved': { status: 409, message: 'Bu metin zaten taslak olarak kaydedildi.' },
  'Run.NotFound': { status: 404, message: 'Bu hazırlık bulunamadı.' },
  'Run.Forbidden': { status: 403, message: 'Bu hazırlığı yalnızca başlatan kişi görebilir.' },
  'Run.DraftGone': { status: 404, message: 'Bu yazının taslağı silinmiş. Sihirbazı yeniden başlatın.' },
  'Run.SaveForbidden': { status: 403, message: 'Bu taslağı kaydetme yetkiniz yok. Yöneticiye haber verin.' },
  'Run.SaveInvalid': { status: 400, message: 'Taslakta eksik ya da hatalı bir alan var. «Formda aç»a dokunup düzeltin.' },
  'Run.SaveFailed': { status: 500, message: 'Taslak kaydedilemedi. Biraz sonra yeniden «Taslağı kaydet»e dokunun.' },
}
