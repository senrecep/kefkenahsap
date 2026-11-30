import { addDataAndFileToRequest, type Endpoint, type Payload } from 'payload'
import { Err } from 'tsentials/errors'
import { Result } from 'tsentials/result'

import { roleOf } from '@/access'
import { aiErrorResponse, aiGate, aiLimiter, isJsonRequest, positiveId } from '@/ai/guard'
import { parseCategoryRunInput } from '@/ai/wizard/category'
import { saveCategoryRun, startCategoryRun } from '@/ai/wizard/runCategory'
import { startGuideRun } from '@/ai/wizard/runGuide'
import { canReadRun, parseGuideRunInput, runErrorMessage } from '@/ai/wizard/runs'
import { kickJobs } from '@/jobs/kick'

// One wizard run counts once against the rate limit, however long it takes (ANALYSIS.md question 38b).
const wizardLimiter = aiLimiter()

const WIZARD_MESSAGES: Record<string, { status: number; message: string }> = {
  'Wizard.TopicRequired': { status: 400, message: 'Yazının konusunu birkaç kelimeyle yazın.' },
  'Wizard.TopicTooLong': { status: 400, message: 'Konu en çok 200 karakter olabilir. Ayrıntıları notlara yazın.' },
  'Wizard.BadRequest': { status: 400, message: 'Seçilen fotoğraflar okunamadı. Sayfayı yenileyip yeniden seçin.' },
  'Wizard.CategoryRequired': { status: 400, message: 'Bir kategori seçin.' },
  'Run.NotReady': { status: 409, message: 'Metin henüz hazır değil. Biraz bekleyin.' },
  'Run.AlreadySaved': { status: 409, message: 'Bu metin zaten taslak olarak kaydedildi.' },
  'Run.SaveFailed': { status: 500, message: 'Taslak kaydedilemedi. Sayfayı yenileyip yeniden deneyin.' },
  'Run.NotFound': { status: 404, message: 'Bu hazırlık bulunamadı.' },
  'Run.Forbidden': { status: 403, message: 'Bu hazırlığı yalnızca başlatan kişi görebilir.' },
}
const respond = (err: { code: string; description: string }, log: (o: { code: string; detail: string }) => void) => {
  const m = WIZARD_MESSAGES[err.code]
  if (!m) return aiErrorResponse(Err.failure(err.code, err.description), log)
  log({ code: err.code, detail: err.description })
  return Response.json({ error: m.message, code: err.code }, { status: m.status })
}

const startGuide = async (payload: Payload, userId: number, body: unknown) => {
  const input = parseGuideRunInput(body)
  return input.ok ? startGuideRun(payload, { userId, input: input.value }) : input
}
const startCategory = async (payload: Payload, userId: number, body: unknown) => {
  const input = parseCategoryRunInput(body)
  return input.ok ? startCategoryRun(payload, { userId, input: input.value }) : Result.failure<{ id: number }>(input.errors[0]!)
}

/**
 * POST /api/ai/runs { kind: 'wizardGuide', topic, notes?, mediaIds? } (#296) or { kind: 'draftCategory', categoryId,
 * notes? } (#302): records the run, queues its job, kicks the runner and answers at once with the run id; the page polls
 * GET /api/ai/runs/:id. Only these keys are read.
 */
export const aiRunStartEndpoint: Endpoint = {
  path: '/ai/runs',
  method: 'post',
  handler: async (req) => {
    const log = (o: { code: string; detail: string }) => req.payload.logger.warn({ ...o, msg: 'ai run refused/failed' })
    if (!isJsonRequest(req.headers)) return aiErrorResponse(Err.validation('AI.BadContentType', 'non-JSON body'), log)
    const gate = await aiGate(req.payload, req, wizardLimiter)
    if (!gate.ok) return aiErrorResponse(gate.errors[0]!, log)
    await addDataAndFileToRequest(req)
    const body = (req.data ?? {}) as { kind?: unknown }
    // aiGate let only staff through, and staff are rows of the users collection.
    const userId = req.user!.id as number
    const run =
      body.kind === 'wizardGuide'
        ? await startGuide(req.payload, userId, body)
        : body.kind === 'draftCategory'
          ? await startCategory(req.payload, userId, body)
          : Result.failure<{ id: number }>(Err.validation('Wizard.BadRequest', `kind=${String(body.kind)}`))
    if (!run.ok) return respond(run.errors[0]!, log)
    kickJobs()
    return Response.json({ id: run.value.id, status: 'queued' }, { status: 202 })
  },
}

/** GET /api/ai/runs/:id (#296): the run's state for polling. The admin reads every run, an editor only their own (403). */
export const aiRunStatusEndpoint: Endpoint = {
  path: '/ai/runs/:id',
  method: 'get',
  handler: async (req) => {
    const log = (o: { code: string; detail: string }) => req.payload.logger.warn({ ...o, msg: 'ai run read refused' })
    if (!req.user) return aiErrorResponse(Err.unauthorized('Auth.Required', 'not signed in'), log)
    const id = positiveId(req.routeParams?.id)
    const run = id === undefined ? null : await req.payload.findByID({ collection: 'ai-runs', id, depth: 0, disableErrors: true })
    if (!run) return respond(Err.notFound('Run.NotFound', `run ${String(req.routeParams?.id)}`), log)
    if (!canReadRun(req.user as { id: number; role?: string }, run))
      return respond(Err.forbidden('Run.Forbidden', `user ${req.user.id} reading run ${run.id}`), log)
    const [collection, docId] = run.resultRef?.split(':') ?? []
    return Response.json({
      id: run.id,
      kind: run.kind,
      status: run.status,
      result: collection && docId ? { collection, id: Number(docId) } : null,
      error: run.status === 'failed' ? (run.error ?? runErrorMessage('')) : null,
      createdAt: run.createdAt,
      updatedAt: run.updatedAt,
    })
  },
}

/**
 * POST /api/ai/runs/:id/save (#302) "Taslağı kaydet": a ready category text becomes a Turkish draft of its category.
 * The body is not read (no `_status`, no priceGuide); the run's owner or the admin only.
 */
export const aiRunSaveEndpoint: Endpoint = {
  path: '/ai/runs/:id/save',
  method: 'post',
  handler: async (req) => {
    const log = (o: { code: string; detail: string }) => req.payload.logger.warn({ ...o, msg: 'ai run save refused/failed' })
    if (!isJsonRequest(req.headers)) return aiErrorResponse(Err.validation('AI.BadContentType', 'non-JSON body'), log)
    if (!roleOf(req.user)) return aiErrorResponse(Err.unauthorized('Auth.Required', 'not signed in'), log)
    const id = positiveId(req.routeParams?.id)
    if (id === undefined) return respond(Err.notFound('Run.NotFound', `run ${String(req.routeParams?.id)}`), log)
    const saved = await saveCategoryRun(req, id)
    return saved.ok ? Response.json(saved.value) : respond(saved.errors[0]!, log)
  },
}
