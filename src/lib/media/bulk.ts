import { Err } from 'tsentials/errors'
import { Result, type VoidResult } from 'tsentials/result'

import { checkPublishable, type MediaStatus } from './publish'

/** #285: targets per bulk request (karar 89's 50-target cap). The client sends larger selections in chunks of this size. */
export const BULK_MAX = 50

/** #286: `trash`/`restore` are Payload's own trash update (decision 96), one photo at a time like the others. */
export type BulkAction = 'approve' | 'approveReady' | 'hide' | 'category' | 'trash' | 'restore'
export type BulkRequest = { action: BulkAction; ids: number[]; category?: number }

const ACTIONS: readonly BulkAction[] = ['approve', 'approveReady', 'hide', 'category', 'trash', 'restore']
// Same rule as positiveId in src/ai/guard.ts, which this client-safe module cannot import (it pulls in the DB layer).
const toId = (v: unknown) => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^[1-9]\d*$/.test(v) ? Number(v) : NaN
  return Number.isSafeInteger(n) && n > 0 ? n : undefined
}

/** POST /api/media/bulk body → request. Malformed ids fail the whole request rather than being dropped silently. */
export function parseBulk(body: unknown): Result<BulkRequest> {
  const { action, ids, category } = (body ?? {}) as { action?: unknown; ids?: unknown; category?: unknown }
  if (!ACTIONS.includes(action as BulkAction)) return Result.failure(Err.validation('Media.BulkBadAction', 'Bilinmeyen toplu işlem.'))
  if (!Array.isArray(ids) || !ids.length) return Result.failure(Err.validation('Media.BulkEmpty', 'Fotoğraf seçilmedi.'))
  const parsed = ids.map(toId)
  if (parsed.some((id) => id === undefined)) return Result.failure(Err.validation('Media.BulkBadId', 'Geçersiz fotoğraf numarası.'))
  const unique = [...new Set(parsed as number[])]
  if (unique.length > BULK_MAX)
    return Result.failure(Err.validation('Media.BulkTooMany', `Tek seferde en fazla ${BULK_MAX} fotoğraf işlenebilir.`))
  if (action !== 'category') return Result.success({ action: action as BulkAction, ids: unique })
  const cat = toId(category)
  if (cat === undefined) return Result.failure(Err.validation('Media.BulkCategoryRequired', 'Bir kategori seçin.'))
  return Result.success({ action, ids: unique, category: cat })
}

type Approvable = { status?: MediaStatus | null; alt?: string | null; aiSuggestion?: unknown }

/**
 * #285: may this photo be approved in bulk? Never twice, and only with Turkish alt text (the publish rule). "Tümünü
 * onayla" (`onlyReady`, karar 77) also needs the AI to have finished: tagImage writes `aiSuggestion` last, so a photo
 * without it is still being prepared, its AI job failed, or its text was typed by hand; all are approved on their own
 * card, so the reason is one neutral line (no "henüz": the suggestion may never come).
 */
export function checkApprovable(doc: Approvable, { onlyReady }: { onlyReady: boolean }): VoidResult {
  if (doc.status === 'approved') return Result.failure(Err.conflict('Media.AlreadyApproved', 'Zaten sitede.'))
  const publishable = checkPublishable({ status: 'approved', alt: { tr: doc.alt } })
  if (Result.isFailure(publishable)) return publishable
  if (onlyReady && !doc.aiSuggestion) return Result.failure(Err.validation('Media.NoAiSuggestion', 'Yapay zekâ önerisi yok; kendi kartından onaylayın.'))
  return Result.ok()
}
