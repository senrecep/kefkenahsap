import { addDataAndFileToRequest, type Endpoint } from 'payload'
import { Err } from 'tsentials/errors'

import { aiErrorResponse, aiGate, aiLimiter, isJsonRequest, positiveId } from '@/ai/guard'
import { parseProjectRunInput } from '@/ai/project/project'
import { startProjectRun } from '@/ai/project/runProject'
import { startGuideRun } from '@/ai/wizard/runGuide'
import { canReadRun, parseGuideRunInput, runErrorMessage } from '@/ai/wizard/runs'
import { kickJobs } from '@/jobs/kick'

// One wizard run counts once against the rate limit, however long it takes (ANALYSIS.md question 38b).
const wizardLimiter = aiLimiter()

const WIZARD_MESSAGES: Record<string, { status: number; message: string }> = {
  'Wizard.TopicRequired': { status: 400, message: 'Yazının konusunu birkaç kelimeyle yazın.' },
  'Wizard.TopicTooLong': { status: 400, message: 'Konu en çok 200 karakter olabilir. Ayrıntıları notlara yazın.' },
  'Wizard.BadRequest': { status: 400, message: 'Seçilen fotoğraflar okunamadı. Sayfayı yenileyip yeniden seçin.' },
  'Wizard.NarrationRequired': { status: 400, message: 'İşi birkaç cümleyle anlatın.' },
  'Wizard.NarrationTooLong': { status: 400, message: 'Anlatım en çok 4.000 karakter olabilir. Kısaltıp yeniden deneyin.' },
  'Wizard.PhotosRequired': { status: 400, message: 'Projeye en az bir fotoğraf seçin.' },
  'Run.NotFound': { status: 404, message: 'Bu hazırlık bulunamadı.' },
  'Run.Forbidden': { status: 403, message: 'Bu hazırlığı yalnızca başlatan kişi görebilir.' },
}
const respond = (err: { code: string; description: string }, log: (o: { code: string; detail: string }) => void) => {
  const m = WIZARD_MESSAGES[err.code]
  if (!m) return aiErrorResponse(Err.failure(err.code, err.description), log)
  log({ code: err.code, detail: err.description })
  return Response.json({ error: m.message, code: err.code }, { status: m.status })
}

/**
 * POST /api/ai/runs { kind: 'wizardGuide', topic, notes?, mediaIds? } (#296) or { kind: 'draftProject', narration,
 * mediaIds } (#299): records the run, queues its job, kicks the runner and answers at once with the run id; the page
 * polls GET /api/ai/runs/:id. Only these keys are read.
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
    let run
    if (body.kind === 'wizardGuide') {
      const input = parseGuideRunInput(body)
      if (!input.ok) return respond(input.errors[0]!, log)
      run = await startGuideRun(req.payload, { userId, input: input.value })
    } else if (body.kind === 'draftProject') {
      const input = parseProjectRunInput(body)
      if (!input.ok) return respond(input.errors[0]!, log)
      run = await startProjectRun(req.payload, { userId, input: input.value })
    } else return respond(Err.validation('Wizard.BadRequest', `kind=${String(body.kind)}`), log)
    if (!run.ok) return aiErrorResponse(run.errors[0]!, log)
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
      error: run.status === 'failed' ? (run.error ?? runErrorMessage('', run.kind)) : null,
      createdAt: run.createdAt,
      updatedAt: run.updatedAt,
    })
  },
}
