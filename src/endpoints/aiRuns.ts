import type { PostgresAdapter } from '@payloadcms/db-postgres'
import { addDataAndFileToRequest, type Endpoint } from 'payload'
import { Err } from 'tsentials/errors'
import { SystemDateTimeProvider } from 'tsentials/time'

import { aiErrorResponse, aiGate, isJsonRequest, positiveId } from '@/ai/guard'
import { checkRateLimit } from '@/ai/reserve'
import { startGuideRun } from '@/ai/wizard/runGuide'
import { canReadRun, parseGuideRunInput, runErrorMessage } from '@/ai/wizard/runs'
import { kickJobs } from '@/jobs/kick'

const WIZARD_MESSAGES: Record<string, { status: number; message: string }> = {
  'Wizard.TopicRequired': { status: 400, message: 'Yazının konusunu birkaç kelimeyle yazın.' },
  'Wizard.TopicTooLong': { status: 400, message: 'Konu en çok 200 karakter olabilir. Ayrıntıları notlara yazın.' },
  'Wizard.BadRequest': { status: 400, message: 'Seçilen fotoğraflar okunamadı. Sayfayı yenileyip yeniden seçin.' },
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
 * POST /api/ai/runs { kind: 'wizardGuide', topic, notes?, mediaIds? } (#296): records the run, queues its job, kicks the
 * runner and answers at once with the run id; the page polls GET /api/ai/runs/:id. Only these keys are read.
 */
export const aiRunStartEndpoint: Endpoint = {
  path: '/ai/runs',
  method: 'post',
  handler: async (req) => {
    const log = (o: { code: string; detail: string }) => req.payload.logger.warn({ ...o, msg: 'ai run refused/failed' })
    if (!isJsonRequest(req.headers)) return aiErrorResponse(Err.validation('AI.BadContentType', 'non-JSON body'), log)
    const gate = await aiGate(req.payload, req)
    if (!gate.ok) return aiErrorResponse(gate.errors[0]!, log)
    await addDataAndFileToRequest(req)
    const body = (req.data ?? {}) as { kind?: unknown }
    if (body.kind !== 'wizardGuide') return respond(Err.validation('Wizard.BadRequest', `kind=${String(body.kind)}`), log)
    const input = parseGuideRunInput(body)
    if (!input.ok) return respond(input.errors[0]!, log)
    // aiGate let only staff through, and staff are rows of the users collection.
    const userId = req.user!.id as number
    // One wizard run counts once against #269's rate limit, here: its queued/running runs have no ai_usage row yet, and
    // the job skips the check (rateChecked), so it never fails a run already accepted (ANALYSIS.md question 38b).
    // shortcut: two parallel starts can both pass (not under the reserve lock); fine for one editor's button presses.
    const pending = await req.payload.count({ collection: 'ai-runs', where: { user: { equals: userId }, status: { in: ['queued', 'running'] } } })
    if (pending.totalDocs > 0) {
      const limited = await checkRateLimit((req.payload.db as unknown as PostgresAdapter).drizzle, userId, SystemDateTimeProvider, pending.totalDocs)
      if (!limited.ok) return aiErrorResponse(limited.errors[0]!, log)
    }
    const run = await startGuideRun(req.payload, { userId, input: input.value })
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
      error: run.status === 'failed' ? (run.error ?? runErrorMessage('')) : null,
      createdAt: run.createdAt,
      updatedAt: run.updatedAt,
    })
  },
}
