import type { PostgresAdapter } from '@payloadcms/db-postgres'
import { addDataAndFileToRequest, type Endpoint, type Payload } from 'payload'
import { Err } from 'tsentials/errors'
import { Result } from 'tsentials/result'
import { SystemDateTimeProvider } from 'tsentials/time'

import { aiErrorResponse, aiGate, isJsonRequest, positiveId } from '@/ai/guard'
import { parseProjectRunInput } from '@/ai/project/project'
import { saveProjectRun, startProjectRun } from '@/ai/project/runProject'
import { checkRateLimit } from '@/ai/reserve'
import { parseCategoryRunInput } from '@/ai/wizard/category'
import { parseSaveInput } from '@/ai/wizard/review'
import { saveCategoryRun, startCategoryRun } from '@/ai/wizard/runCategory'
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
  'Wizard.CategoryRequired': { status: 400, message: 'Bir kategori seçin.' },
  'Run.AlreadySaved': { status: 409, message: 'Bu metin zaten taslak olarak kaydedildi.' },
  'Run.NotFound': { status: 404, message: 'Bu hazırlık bulunamadı.' },
  'Run.Forbidden': { status: 403, message: 'Bu hazırlığı yalnızca başlatan kişi görebilir.' },
  // #302: "Metin", not "Yazı": a category text and a project are not guides.
  'Run.NotReady': { status: 409, message: 'Metin hâlâ hazırlanıyor ya da hazırlanamadı. Hazır olunca kaydedebilirsiniz.' },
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

const startGuide = async (payload: Payload, userId: number, body: unknown) => {
  const input = parseGuideRunInput(body)
  return input.ok ? startGuideRun(payload, { userId, input: input.value }) : input
}
const startCategory = async (payload: Payload, userId: number, body: unknown) => {
  const input = parseCategoryRunInput(body)
  return input.ok ? startCategoryRun(payload, { userId, input: input.value }) : Result.failure<{ id: number }>(input.errors[0]!)
}
const startProject = async (payload: Payload, userId: number, body: unknown) => {
  const input = parseProjectRunInput(body)
  return input.ok ? startProjectRun(payload, { userId, input: input.value }) : Result.failure<{ id: number }>(input.errors[0]!)
}
const starters: Record<string, typeof startGuide> = { wizardGuide: startGuide, draftProject: startProject, draftCategory: startCategory }

/**
 * POST /api/ai/runs { kind: 'wizardGuide', topic, notes?, mediaIds? } (#296), { kind: 'draftProject', narration,
 * mediaIds } (#299) or { kind: 'draftCategory', categoryId, notes? } (#302): records the run, queues its job, kicks the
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
    // aiGate let only staff through, and staff are rows of the users collection.
    const userId = req.user!.id as number
    const start = Object.hasOwn(starters, String(body.kind)) ? starters[String(body.kind)] : undefined
    if (!start) return respond(Err.validation('Wizard.BadRequest', `kind=${String(body.kind)}`), log)
    // One wizard run counts once against #269's rate limit, here: its queued/running runs have no ai_usage row yet, and
    // the job skips the check (rateChecked), so it never fails a run already accepted (ANALYSIS.md question 38b).
    // shortcut: two parallel starts can both pass (not under the reserve lock); fine for one editor's button presses.
    const pending = await req.payload.count({ collection: 'ai-runs', where: { user: { equals: userId }, status: { in: ['queued', 'running'] } } })
    if (pending.totalDocs > 0) {
      const limited = await checkRateLimit((req.payload.db as unknown as PostgresAdapter).drizzle, userId, SystemDateTimeProvider, pending.totalDocs)
      if (!limited.ok) return aiErrorResponse(limited.errors[0]!, log)
    }
    const run = await start(req.payload, userId, body)
    if (!run.ok) return respond(run.errors[0]!, log)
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
 * POST /api/ai/runs/:id/save ("Taslağı kaydet"). A guide run (#297) { rejectedPhotoIds?, rejectCover? }: the run's guide
 * draft without the photos the person unticked. A project run (#301) takes { facts, gallery, cover, tags } instead
 * (parseProjectSave). A category run (#302): its text becomes a Turkish draft of the category; the body is not read (no
 * `_status`, no priceGuide). Never publishes (karar 91); publishing is the edit screen's, behind its confirmation.
 */
export const aiRunSaveEndpoint: Endpoint = {
  path: '/ai/runs/:id/save',
  method: 'post',
  handler: async (req) => {
    const log = (o: { code: string; detail: string }) => req.payload.logger.warn({ ...o, msg: 'ai run save refused/failed' })
    if (!isJsonRequest(req.headers)) return aiErrorResponse(Err.validation('AI.BadContentType', 'non-JSON body'), log)
    const { run, refusal } = await readableRun(req)
    if (!run) return respond(refusal, log)
    if (run.kind === 'draftCategory') {
      const saved = await saveCategoryRun(req, run.id)
      return saved.ok ? Response.json(saved.value) : respond(saved.errors[0]!, log)
    }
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
