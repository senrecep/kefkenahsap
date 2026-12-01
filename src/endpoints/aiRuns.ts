import type { PostgresAdapter } from '@payloadcms/db-postgres'
import { addDataAndFileToRequest, type Endpoint } from 'payload'
import { Err } from 'tsentials/errors'
import { SystemDateTimeProvider } from 'tsentials/time'

import { aiErrorResponse, aiGate, isJsonRequest, positiveId } from '@/ai/guard'
import { parseProjectRunInput } from '@/ai/project/project'
import { saveProjectRun, startProjectRun } from '@/ai/project/runProject'
import { checkRateLimit } from '@/ai/reserve'
import { parseSaveInput } from '@/ai/wizard/review'
import { saveGuideRun, startGuideRun } from '@/ai/wizard/runGuide'
import { canReadRun, parseGuideRunInput, runErrorMessage } from '@/ai/wizard/runs'
import { kickJobs } from '@/jobs/kick'

const WIZARD_MESSAGES: Record<string, { status: number; message: string }> = {
  'Wizard.TopicRequired': { status: 400, message: 'Yazının konusunu birkaç kelimeyle yazın.' },
  'Wizard.TopicTooLong': { status: 400, message: 'Konu en çok 200 karakter olabilir. Ayrıntıları notlara yazın.' },
  'Wizard.BadRequest': { status: 400, message: 'Seçilen fotoğraflar okunamadı. Sayfayı yenileyip yeniden seçin.' },
  'Wizard.NarrationRequired': { status: 400, message: 'İşi birkaç cümleyle anlatın.' },
  'Wizard.NarrationTooLong': { status: 400, message: 'Anlatım en çok 4.000 karakter olabilir. Kısaltıp yeniden deneyin.' },
  'Wizard.PhotosRequired': { status: 400, message: 'Projeye en az bir fotoğraf seçin.' },
  'Wizard.BadFact': { status: 400, message: 'Künyede hatalı bir değer var. Yılı 1980–2100 arasında, alanı birimiyle yazın.' },
  'Run.NotFound': { status: 404, message: 'Bu hazırlık bulunamadı.' },
  'Run.Forbidden': { status: 403, message: 'Bu hazırlığı yalnızca başlatan kişi görebilir.' },
  'Run.NotReady': { status: 409, message: 'Yazı hâlâ hazırlanıyor ya da hazırlanamadı. Hazır olunca kaydedebilirsiniz.' },
  'Run.DraftGone': { status: 404, message: 'Bu yazının taslağı silinmiş. Sihirbazı yeniden başlatın.' },
  'Run.SaveForbidden': { status: 403, message: 'Bu taslağı kaydetme yetkiniz yok. Yöneticiye haber verin.' },
  'Run.SaveInvalid': { status: 400, message: 'Taslakta eksik ya da hatalı bir alan var. «Formda aç»a dokunup düzeltin.' },
  'Run.SaveFailed': { status: 500, message: 'Taslak kaydedilemedi. Biraz sonra yeniden «Taslağı kaydet»e dokunun.' },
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
    const gate = await aiGate(req.payload, req)
    if (!gate.ok) return aiErrorResponse(gate.errors[0]!, log)
    await addDataAndFileToRequest(req)
    const body = (req.data ?? {}) as { kind?: unknown }
    // aiGate let only staff through, and staff are rows of the users collection.
    const userId = req.user!.id as number
    const guide = body.kind === 'wizardGuide' ? parseGuideRunInput(body) : undefined
    const project = body.kind === 'draftProject' ? parseProjectRunInput(body) : undefined
    if (!guide && !project) return respond(Err.validation('Wizard.BadRequest', `kind=${String(body.kind)}`), log)
    if (guide && !guide.ok) return respond(guide.errors[0]!, log)
    if (project && !project.ok) return respond(project.errors[0]!, log)
    // One wizard run counts once against #269's rate limit, here: its queued/running runs have no ai_usage row yet, and
    // the job skips the check (rateChecked), so it never fails a run already accepted (ANALYSIS.md question 38b).
    // shortcut: two parallel starts can both pass (not under the reserve lock); fine for one editor's button presses.
    const pending = await req.payload.count({ collection: 'ai-runs', where: { user: { equals: userId }, status: { in: ['queued', 'running'] } } })
    if (pending.totalDocs > 0) {
      const limited = await checkRateLimit((req.payload.db as unknown as PostgresAdapter).drizzle, userId, SystemDateTimeProvider, pending.totalDocs)
      if (!limited.ok) return aiErrorResponse(limited.errors[0]!, log)
    }
    const run = guide?.ok
      ? await startGuideRun(req.payload, { userId, input: guide.value })
      : await startProjectRun(req.payload, { userId, input: project!.value! })
    if (!run.ok) return aiErrorResponse(run.errors[0]!, log)
    kickJobs()
    return Response.json({ id: run.value.id, status: 'queued' }, { status: 202 })
  },
}

/** Reads a run the signed-in person may see (the admin every run, an editor their own), or the refusal to answer with. */
async function readableRun(req: Parameters<Endpoint['handler']>[0]) {
  if (!req.user) return { refusal: Err.unauthorized('Auth.Required', 'not signed in') }
  const id = positiveId(req.routeParams?.id)
  const run = id === undefined ? null : await req.payload.findByID({ collection: 'ai-runs', id, depth: 0, disableErrors: true })
  if (!run) return { refusal: Err.notFound('Run.NotFound', `run ${String(req.routeParams?.id)}`) }
  if (!canReadRun(req.user as { id: number; role?: string }, run)) return { refusal: Err.forbidden('Run.Forbidden', `user ${req.user.id} reading run ${run.id}`) }
  return { run }
}

/**
 * POST /api/ai/runs/:id/save { rejectedPhotoIds?, rejectCover? } (#297, "Taslağı kaydet"): the run's guide draft without
 * the photos the person unticked. A project run (#301) takes { facts, gallery, cover, tags } instead (parseProjectSave). Never publishes (karar 91); publishing is the edit screen's, behind its confirmation.
 */
export const aiRunSaveEndpoint: Endpoint = {
  path: '/ai/runs/:id/save',
  method: 'post',
  handler: async (req) => {
    const log = (o: { code: string; detail: string }) => req.payload.logger.warn({ ...o, msg: 'ai run save refused/failed' })
    if (!isJsonRequest(req.headers)) return aiErrorResponse(Err.validation('AI.BadContentType', 'non-JSON body'), log)
    const { run, refusal } = await readableRun(req)
    if (!run) return respond(refusal, log)
    await addDataAndFileToRequest(req)
    let saved
    if (run.kind === 'draftProject') saved = await saveProjectRun(req, run, req.data)
    else {
      const input = parseSaveInput(req.data)
      if (!input.ok) return respond(input.errors[0]!, log)
      saved = await saveGuideRun(req, run, input.value)
    }
    if (!saved.ok) return respond(saved.errors[0]!, log)
    return Response.json({ id: saved.value.id })
  },
}

/** GET /api/ai/runs/:id (#296): the run's state for polling. The admin reads every run, an editor only their own (403). */
export const aiRunStatusEndpoint: Endpoint = {
  path: '/ai/runs/:id',
  method: 'get',
  handler: async (req) => {
    const log = (o: { code: string; detail: string }) => req.payload.logger.warn({ ...o, msg: 'ai run read refused' })
    const { run, refusal } = await readableRun(req)
    if (!run) return respond(refusal, log)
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
