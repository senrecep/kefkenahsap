import { tool } from 'ai'
import type { PayloadRequest } from 'payload'
import type { AppError } from 'tsentials/errors'
import { Result } from 'tsentials/result'
import { z } from 'zod'

import { AI_MESSAGES, aiGate } from '@/ai/guard'
import { parseProjectRunInput } from '@/ai/project/project'
import { checkWizardRunLimit } from '@/ai/reserve'
import { startProjectRun } from '@/ai/project/runProject'
import { parseCategoryRunInput } from '@/ai/wizard/category'
import { startCategoryRun } from '@/ai/wizard/runCategory'
import { startGuideRun, type WizardKind } from '@/ai/wizard/runGuide'
import { MAX_WIZARD_PHOTOS, parseGuideRunInput, WIZARD_MESSAGES } from '@/ai/wizard/runs'
import { kickJobs } from '@/jobs/kick'

import { runPreview } from '../links'
import type { CardContext } from './cards'
import { writeTool } from './write'

/** A refusal in the editor's words; exception text never reaches the model. */
export const refusalNote = (err: AppError) => ({ hata: WIZARD_MESSAGES[err.code]?.message ?? AI_MESSAGES[err.code]?.message ?? 'Bu iş şu an başlatılamadı.' })

const ids = z.array(z.number().int().positive()).max(MAX_WIZARD_PHOTOS)
const notes = z.array(z.string().max(500)).max(40).optional()

/**
 * Starts a wizard run as the signed-in person, exactly as the wizard screen does (POST /api/ai/runs): the job reserves
 * the budget and writes only a draft, or keeps the text on the run (category). The tool does not wait for the job.
 * Each start passes aiGate and checkWizardRunLimit like the endpoint, so the agent's queued/running runs count against
 * the rate limit (their jobs skip it); parallel calls in one step can still both pass (see checkWizardRunLimit).
 */
const startRun = (req: PayloadRequest, ctx: CardContext, tool: string, args: unknown, kind: WizardKind, start: (userId: number) => Promise<Result<{ id: number }>>) =>
  writeTool(req, ctx, tool, args, async () => {
    const gate = await aiGate(req.payload, req)
    // aiGate let only staff through, and staff are rows of the users collection.
    const limited = gate.ok ? await checkWizardRunLimit(req.payload, req.user!.id as number) : gate
    const r = limited.ok ? await start(req.user!.id as number) : Result.failure<{ id: number }>(limited.errors[0]!)
    if (!r.ok) {
      if (r.errors[0]!.type === 'Unexpected') req.payload.logger.error({ kind, err: r.errors[0]!.description }, 'agent: wizard run not started')
      return refusalNote(r.errors[0]!)
    }
    kickJobs()
    const { config } = req.payload
    return { runId: r.value.id, status: 'queued', preview: runPreview(kind, r.value.id, config.admin.components?.views ?? {}, config.routes.admin) }
  })

export const createGuideDraftTool = (req: PayloadRequest, ctx: CardContext = {}) =>
  tool({
    description:
      'Rehber yazısı taslağı hazırlat (sihirbaz işi). Konu, isteğe bağlı notlar ve onaylı fotoğraf kimlikleri al. Sonuç yalnızca taslaktır; yayınlanmaz. Dönen "preview" bağlantısını kişiye ver.',
    inputSchema: z.object({ topic: z.string().min(1).max(200), notes, mediaIds: ids.optional() }),
    execute: (args) => {
      const { topic, notes = [], mediaIds = [] } = args
      return startRun(req, ctx, 'createGuideDraft', args, 'wizardGuide', (userId) => {
        const input = parseGuideRunInput({ topic, notes: notes.join('\n'), mediaIds })
        return input.ok ? startGuideRun(req.payload, { userId, input: input.value }) : Promise.resolve(Result.failure(input.errors[0]!))
      })
    },
  })

export const createProjectDraftTool = (req: PayloadRequest, ctx: CardContext = {}) =>
  tool({
    description:
      'Seçilen fotoğraflardan proje taslağı hazırlat (sihirbaz işi). Kısa anlatım ve fotoğraf kimlikleri al. Künyede yalnızca anlatımda geçen bilgi yer alır; sonuç taslaktır, yayınlanmaz.',
    inputSchema: z.object({ narration: z.string().min(1).max(4000), mediaIds: ids.min(1) }),
    execute: (args) => {
      const { narration, mediaIds } = args
      return startRun(req, ctx, 'createProjectDraft', args, 'draftProject', (userId) => {
        const input = parseProjectRunInput({ narration, mediaIds })
        return input.ok ? startProjectRun(req.payload, { userId, input: input.value }) : Promise.resolve(Result.failure(input.errors[0]!))
      })
    },
  })

export const draftCategoryTextTool = (req: PayloadRequest, ctx: CardContext = {}) =>
  tool({
    description:
      'Kategori metni hazırlat (kısa açıklama, uzun metin, SSS; fiyat yazılmaz). Metin kategoriye, kişi sihirbaz ekranında "Taslağı kaydet"e basınca taslak olarak yazılır. Dönen "preview" bağlantısını kişiye ver.',
    inputSchema: z.object({ categoryId: z.number().int().positive(), notes }),
    execute: (args) => {
      const { categoryId, notes = [] } = args
      return startRun(req, ctx, 'draftCategoryText', args, 'draftCategory', (userId) => {
        const input = parseCategoryRunInput({ categoryId, notes: notes.join('\n') })
        return input.ok ? startCategoryRun(req.payload, { userId, input: input.value }) : Promise.resolve(Result.failure(input.errors[0]!))
      })
    },
  })
