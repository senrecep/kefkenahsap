import { Err } from 'tsentials/errors'
import { Result } from 'tsentials/result'

import { idOf } from '@/lib/media/taxonomy'

import { UNDO_DRAFT_TOOLS, UNDO_TOOLS, undoIds } from './undoable'

export type UndoStep = { kind: 'call'; tool: string; args: { collection: string; ids: number[] } } | { kind: 'run'; runId: number }
type Row = { user?: unknown; status: string; tool: string; args: unknown; result?: unknown }

const DRAFT_COLLECTIONS = new Set(['guides', 'projects'])
const notReady = () => Result.failure<UndoStep>(Err.conflict('Agent.DraftNotReady', 'Taslak henüz hazır değil; biraz sonra tekrar deneyin.'))

/**
 * #384 (decision 104): what "Geri al" asks for, from the stored agent-actions row only: its owner, a finished status,
 * an undoable tool, and only the targets that were done. A draft tool's undo points to its run (draftRefCall).
 */
export function undoCall(row: Row, userId: number): Result<UndoStep> {
  if (idOf(row.user) !== userId) return Result.failure(Err.forbidden('Agent.NotYours', 'Bu işlem size ait değil.'))
  const nothing = Err.conflict('Agent.NotExecuted', 'Bu işlem yapılmamış; geri alınacak bir şey yok.')
  if ((UNDO_DRAFT_TOOLS as readonly string[]).includes(row.tool)) {
    const runId = (row.result as { runId?: unknown } | undefined)?.runId
    return row.status === 'executed' && typeof runId === 'number' ? Result.success({ kind: 'run', runId }) : Result.failure(nothing)
  }
  if (!Object.hasOwn(UNDO_TOOLS, row.tool)) return Result.failure(Err.validation('Agent.NotUndoable', 'Bu işlem geri alınamaz.'))
  const targets = (row.result as { targets?: { id: number; ok: boolean; wasDraft?: boolean }[] } | undefined)?.targets ?? []
  if ((row.status !== 'executed' && row.status !== 'failed') || !targets.some((t) => t.ok)) return Result.failure(nothing)
  const ids = undoIds(row.tool, targets)
  if (!ids.length) return Result.failure(Err.validation('Agent.WasLive', 'Bu kayıt önceden de yayındaydı; geri almak onu bütün dillerde yayından kaldırırdı.'))
  const { collection } = row.args as { collection: string }
  return Result.success({ kind: 'call', tool: UNDO_TOOLS[row.tool as keyof typeof UNDO_TOOLS], args: { collection, ids } })
}

/** A wizard run's `resultRef` ("guides:12") as a trash card for that draft; none yet (still running) → refused, a failed run → final. */
export function draftRefCall(run: { status: string; resultRef?: string | null }): Result<UndoStep> {
  if (run.status === 'failed') return Result.failure(Err.validation('Agent.DraftFailed', 'Taslak oluşmadı; geri alınacak bir şey yok.'))
  const [collection = '', raw = ''] = (run.resultRef ?? '').split(':')
  const id = Number(raw)
  if (!DRAFT_COLLECTIONS.has(collection) || !Number.isInteger(id) || id <= 0) return notReady()
  return Result.success({ kind: 'call', tool: 'trashDocs', args: { collection, ids: [id] } })
}
