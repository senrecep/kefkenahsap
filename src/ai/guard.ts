import type { Payload, PayloadRequest } from 'payload'
import { Err, type AppError } from 'tsentials/errors'
import { Result } from 'tsentials/result'
import { type DateTimeProvider, SystemDateTimeProvider } from 'tsentials/time'

import type { PostgresAdapter } from '@payloadcms/db-postgres'
import { roleOf } from '@/access'
import { checkBudget } from './budget'
import { AI_RATE_LIMIT, checkRateLimit, monthSpentUsd, usageUser } from './reserve'

/**
 * Every AI endpoint passes here first: signed-in staff, under the per-user rate limit, budget not already used up. Both
 * reads are only a quick refusal; the binding checks run in the reservation before the model call (reserveBudget).
 */
export async function aiGate(payload: Payload, req: PayloadRequest, clock: DateTimeProvider = SystemDateTimeProvider) {
  const user = req.user
  if (!user || !roleOf(user)) return Result.failure(Err.unauthorized('Auth.Required', 'not signed in as staff'))
  const userId = usageUser(req)
  if (userId !== undefined) {
    const limited = await checkRateLimit((payload.db as unknown as PostgresAdapter).drizzle, userId, clock)
    if (Result.isFailure(limited)) return Result.failure(limited.errors[0]!)
  }
  const settings = await payload.findGlobal({ slug: 'aiSettings', depth: 0 })
  const budget = checkBudget(await monthSpentUsd(payload, clock), settings.monthlyBudgetUsd)
  if (Result.isFailure(budget)) return Result.failure(budget.errors[0]!)
  return Result.success({ settings })
}

/** A record id from the request body: a positive safe integer, as a number or a plain digit string. */
export function positiveId(v: unknown): number | undefined {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^[1-9]\d*$/.test(v) ? Number(v) : NaN
  return Number.isSafeInteger(n) && n > 0 ? n : undefined
}

/** JSON only: a cross-site HTML form cannot send it without a CORS preflight, which these endpoints never allow. */
export const isJsonRequest = (h: Headers) => /^application\/json\s*(;|$)/i.test(h.get('content-type') ?? '')

const GENERIC = { status: 500, message: 'AI işlemi tamamlanamadı. Tekrar deneyin.' }
/** The only texts the admin buttons show. Error descriptions (provider replies, exception messages) go to the log. */
export const AI_MESSAGES: Record<string, { status: number; message: string }> = {
  'Auth.Required': { status: 401, message: 'Bu işlem için yönetim paneline giriş yapın.' },
  'AI.RateLimited': { status: 429, message: `AI istek sınırına ulaştınız (${AI_RATE_LIMIT.windowMs / 60_000} dakikada ${AI_RATE_LIMIT.limit} istek). Birkaç dakika sonra tekrar deneyin.` },
  'AI.BudgetExceeded': { status: 403, message: 'Aylık AI bütçesi doldu; AI işleri ay sonuna kadar durdu.' },
  'AI.BudgetInsufficient': { status: 403, message: 'Bu işlem aylık AI bütçesinin kalanını aşabilir. Metni kısaltın ya da AI Ayarları’ndan bütçeyi artırın.' },
  'AI.AgentCapReached': { status: 403, message: 'Asistanın bu ayki harcama tavanına ulaşıldı; asistan ay sonuna kadar kapalı. Yöneticiye haber verin.' },
  'AI.AgentCapInsufficient': { status: 403, message: 'Asistanın bu ayki harcama tavanından kalan, bu mesaja yetmeyebilir. Daha kısa bir mesaj deneyin ya da yöneticiye haber verin.' },
  'Agent.BadRequest': { status: 400, message: 'Mesaj okunamadı. Sayfayı yenileyip tekrar yazın.' },
  'Agent.MessageTooLong': { status: 400, message: 'Mesaj çok uzun: en çok 4.000 karakter.' },
  'AI.AgentFailed': { status: 500, message: 'Asistan şu an yanıt veremiyor. Biraz sonra tekrar deneyin.' },
  'AI.PaymentRequired': { status: 502, message: 'AI hizmetinin kredisi bitti. Yöneticiye haber verin.' },
  'AI.AllModelsFailed': { status: 502, message: 'AI şu an cevap vermedi. Biraz sonra tekrar deneyin.' },
  'AI.NoModels': { status: 500, message: 'Bu görev için model ayarlı değil (AI Ayarları).' },
  'AI.BadContentType': { status: 415, message: 'Geçersiz istek.' },
  'Translate.BadRequest': { status: 400, message: 'Bu kayıt çevrilemez.' },
  'Translate.NotFound': { status: 404, message: 'Kayıt bulunamadı. Önce kaydedin.' },
  'AI.Disabled': { status: 403, message: 'AI kapalı (AI Ayarları ya da sunucu anahtarı). Önce açın.' },
  'AI.RetryNotNeeded': { status: 409, message: 'Bu fotoğraf için AI önerisi zaten hazırlanıyor ya da hazır.' },
  'AI.QueueFailed': { status: 500, message: 'AI önerisi sıraya alınamadı. Tekrar deneyin.' },
  'Media.NotFound': { status: 404, message: 'Fotoğraf bulunamadı; silinmiş olabilir.' },
  'Translate.NoSource': { status: 400, message: 'Çevrilecek metin yok: önce bir dilde başlığı doldurun.' },
  'Translate.NothingMissing': { status: 400, message: 'Tüm diller zaten dolu; çevrilecek eksik dil yok.' },
  'Translate.TooLong': { status: 400, message: 'Metin bir seferde çevrilemeyecek kadar uzun (en çok 20.000 karakter). Bir kısmını elle çevirin.' },
  'Translate.SchemaMismatch': { status: 502, message: 'AI çevirisi eksik geldi; hiçbir şey kaydedilmedi. Tekrar deneyin.' },
  'Draft.BadRequest': { status: 400, message: 'Bu kayıt için taslak yazılamaz.' },
  'Draft.NotFound': { status: 404, message: 'Kayıt bulunamadı. Önce kaydedin.' },
  'Draft.NotesRequired': { status: 400, message: 'En az bir not yazın (her satıra bir madde).' },
  'Draft.NotesTooLong': { status: 400, message: 'Notlar çok uzun: en çok 40 madde ve 4.000 karakter.' },
  'Draft.NotEmpty': { status: 400, message: 'Bu alan dolu; taslak yalnızca boş alana yazılır.' },
  'Draft.TitleRequired': { status: 400, message: 'Önce Türkçe başlığı yazıp kaydedin.' },
  'Draft.SaveFailed': { status: 500, message: 'Taslak kaydedilemedi. Tekrar deneyin.' },
  'Tag.NameRequired': { status: 400, message: 'Etiketin adını yazın.' },
  'Tag.NameTooLong': { status: 400, message: 'Etiket adı en fazla 60 harf olabilir.' },
  'Translate.SaveFailed': { status: 500, message: 'Çeviri taslağı kaydedilemedi. Adres (slug) başka bir kayıtta kullanılıyor olabilir.' },
}

/** Edge mapping for the AI endpoints: fixed Turkish text per code; the description is logged, never sent. */
export function aiErrorResponse(err: AppError, log?: (o: { code: string; detail: string }) => void): Response {
  const m = AI_MESSAGES[err.code] ?? GENERIC
  log?.({ code: err.code, detail: err.description })
  const retryAfterSec = err.metadata?.get('retryAfterSec')
  if (typeof retryAfterSec === 'number') {
    const minutes = Math.max(1, Math.ceil(retryAfterSec / 60))
    const message = m.message.replace('Birkaç dakika sonra', `${minutes} dakika sonra`)
    return Response.json({ error: message, code: err.code }, { status: m.status, headers: { 'Retry-After': String(retryAfterSec) } })
  }
  return Response.json({ error: m.message, code: err.code }, { status: m.status })
}
