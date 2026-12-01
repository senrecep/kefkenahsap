import { convertMarkdownToLexical, editorConfigFactory } from '@payloadcms/richtext-lexical'
import type { FilePart } from 'ai'
import type { Payload, PayloadRequest } from 'payload'
import { Err } from 'tsentials/errors'
import { Result } from 'tsentials/result'
import type { DateTimeProvider } from 'tsentials/time'

import { modelPrices } from '@/ai/catalog'
import { siteFacts } from '@/ai/draft/draft'
import { aiModel, MAX_OUTPUT_TOKENS, resolveChain } from '@/ai/models'
import { DraftProjectSchema, draftProjectInput, draftProjectSystem } from '@/ai/prompts/draftProject'
import { budgetedRun } from '@/ai/reserve'
import { cleanBodyMarkdown } from '@/ai/wizard/guide'
import { freeSlug, runErrorMessage, saveErrorOf, WIZARD_QUEUE } from '@/ai/wizard/runs'
import { routing } from '@/i18n/routing'
import { mediaBucket, readObject } from '@/lib/media/renameStored'
import { slugify } from '@/lib/slug'
import { projectDraftData, projectLinks, type ProjectRunInput, visionIds } from './project'
import { parseProjectSave } from './review'
import { checkFacts } from './sourceMatch'

/** Creates the `ai-runs` row (queued) and queues its job. The caller kicks the runner (kickJobs). */
export function startProjectRun(payload: Payload, a: { userId: number; input: ProjectRunInput }): Promise<Result<{ id: number }>> {
  return Result.tryAsync(
    async () => {
      const run = await payload.create({ collection: 'ai-runs', depth: 0, data: { kind: 'draftProject', status: 'queued', input: a.input, user: a.userId } })
      await payload.jobs.queue({ task: 'draftProject', queue: WIZARD_QUEUE, input: { runId: String(run.id) } }).catch(async (e: unknown) => {
        await payload.update({ collection: 'ai-runs', id: run.id, depth: 0, data: { status: 'failed', error: runErrorMessage('AI.QueueFailed', 'draftProject') } })
        throw e
      })
      return { id: run.id }
    },
    (e) => Err.unexpected('AI.QueueFailed', String((e as Error)?.message ?? e).slice(0, 300)),
  )
}

const lang = routing.defaultLocale
// A short project story: paragraphs, bold, italic and lists only (karar 23).
const STORY_FEATURES = new Set(['paragraph', 'bold', 'italic', 'unorderedList', 'orderedList'])

type Photo = { id: number; title?: string | null; alt?: string | null; caption?: string | null; prefix?: string | null; filename?: string | null; mimeType?: string | null; sizes?: { w960?: { filename?: string | null; mimeType?: string | null } } }

/** One picked photo as a file part, straight from the bucket like tagImage; an unreadable one is left out, not fatal. */
async function photoPart(payload: Payload, m: Photo): Promise<FilePart | null> {
  const sized = m.sizes?.w960
  const filename = sized?.filename || m.filename
  if (!filename) return null
  const { bucket, s3 } = mediaBucket()
  const bytes = await readObject(s3, bucket, m.prefix, filename)
  if (!bytes.ok) {
    payload.logger.warn({ errors: bytes.errors, media: m.id }, 'draftProject: could not read a photo, sent without it')
    return null
  }
  return { type: 'file', data: bytes.value, mediaType: (sized?.filename ? sized.mimeType : m.mimeType) || 'image/webp' }
}

/**
 * The draftProject job (#299), the same shape as runGuideJob: only a `queued` run is worked on, it is marked `running`
 * first, every refusal ends it `failed` in Turkish and the job never retries (no second payment). The result is a new
 * project **draft**; `media.project` is not written here (it is the publish path's, karar 91).
 */
export async function runProjectJob(payload: Payload, runId: number, clock: DateTimeProvider): Promise<Result<{ projectId: number } | { skipped: string }>> {
  const run = await payload.findByID({ collection: 'ai-runs', id: runId, depth: 0, disableErrors: true })
  if (!run) return Result.success({ skipped: 'Run.NotFound' })
  if (run.status !== 'queued') return Result.success({ skipped: `Run.${run.status}` })
  const userId = (typeof run.user === 'object' ? run.user?.id : run.user) ?? undefined
  await payload.update({ collection: 'ai-runs', id: runId, depth: 0, data: { status: 'running' } })

  const fail = async (err: { code: string; description: string }, costUsd = 0) => {
    await payload.update({ collection: 'ai-runs', id: runId, depth: 0, data: { status: 'failed', error: runErrorMessage(err.code, 'draftProject'), costUsd } })
    return Result.failure<{ projectId: number }>(Err.failure(err.code, err.description))
  }

  const work = async (): Promise<Result<{ projectId: number }>> => {
    const input = run.input as ProjectRunInput
    const settings = await payload.findGlobal({ slug: 'aiSettings', depth: 0 })
    // Unapproved photos may be picked (karar 91); trashed ones are not served by find. Picked order, not DB order.
    const [found, woods, site] = await Promise.all([
      payload.find({ collection: 'media', where: { id: { in: input.mediaIds } }, locale: lang, depth: 0, pagination: false }),
      payload.find({ collection: 'tags', locale: lang, where: { axis: { equals: 'wood' } }, depth: 0, pagination: false, select: { name: true } }),
      payload.findGlobal({ slug: 'siteSettings', locale: lang, depth: 0 }),
    ])
    const byId = new Map(found.docs.map((m) => [m.id, m]))
    const photos = input.mediaIds.map((id) => byId.get(id)).filter((m) => m !== undefined)
    if (!photos.length) return fail({ code: 'Wizard.PhotosRequired', description: 'no picked photo left' })
    const woodTags = woods.docs.map((t) => ({ id: t.id, name: t.name ?? '' })).filter((t) => t.name)

    const vision = new Set(visionIds(photos.map((m) => m.id)))
    const files = (await Promise.all(photos.filter((m) => vision.has(m.id)).map((m) => photoPart(payload, m as Photo)))).filter((p) => p !== null)
    const text = draftProjectInput({
      story: input.narration,
      photos: photos.map((m) => ({ id: m.id, caption: m.caption?.trim() || m.title?.trim() || m.alt?.trim() || '' })),
      woods: woodTags.map((t) => t.name),
    })

    const result = await budgetedRun(
      payload,
      { task: 'draftProject', source: 'wizard', docRef: `ai-runs:${runId}`, userId, rateChecked: true, budgetUsd: settings.monthlyBudgetUsd, clock },
      {
        chain: resolveChain('draftProject', { draftProject: settings.draftProject }, process.env),
        getModel: aiModel('draftProject'),
        maxOutputTokens: MAX_OUTPUT_TOKENS.draftProject,
        prices: await modelPrices(),
        schema: DraftProjectSchema,
        system: draftProjectSystem(siteFacts(site), clock.utcNow().toISOString().slice(0, 10)),
        messages: [{ role: 'user', content: [{ type: 'text', text }, ...files] }],
        temperature: 0.4,
      },
    )
    if (!result.ok) {
      const cost = result.errors[0]!.metadata?.get('costUsd')
      return fail(result.errors[0]!, typeof cost === 'number' ? cost : 0)
    }
    const { costUsd, output } = result.value
    const checked = checkFacts(output.facts, input.narration, woodTags)
    const editorConfig = await editorConfigFactory.fromFeatures({
      config: payload.config,
      features: ({ defaultFeatures }) => defaultFeatures.filter((f) => STORY_FEATURES.has(f.key)),
    })
    const story = convertMarkdownToLexical({ editorConfig, markdown: cleanBodyMarkdown(output.storyMarkdown, new Set()) })

    const base = slugify(output.title)
    const baseSlug = base.ok ? base.value : `proje-${runId}`
    const taken = await payload.find({ collection: 'projects', locale: lang, where: { slug: { like: baseSlug } }, trash: true, depth: 0, pagination: false, select: { slug: true } })
    const slug = freeSlug(baseSlug, new Set(taken.docs.map((d) => d.slug).filter((s): s is string => !!s)))

    const data = projectDraftData(output, { slug, story, gallery: photos.map((m) => m.id), links: projectLinks(photos), facts: checked.data })
    // draft: true and no `_status` in the data, so this path cannot publish (karar 22).
    const project = await payload.create({ collection: 'projects', locale: lang, draft: true, depth: 0, data: data as never })
    await payload.update({
      collection: 'ai-runs',
      id: runId,
      depth: 0,
      data: { status: 'ready', resultRef: `projects:${project.id}`, output: { facts: checked.facts, questions: checked.questions, missing: checked.missing }, costUsd, error: null },
    })
    return Result.success({ projectId: project.id })
  }
  const done = await Result.tryAsync(work, (e) => Err.unexpected('Run.Failed', String((e as Error)?.message ?? e).slice(0, 300)))
  if (done.ok) return done.value
  payload.logger.error({ err: done.errors[0]!.description, runId }, 'draftProject: run failed')
  return fail(done.errors[0]!)
}

/**
 * "Taslağı kaydet" for a project run (#301): the künye the person confirmed, corrected or answered (skipped stays
 * empty), the gallery order, the cover and the tags, onto the run's project. Always a draft save (`draft: true`, no
 * `_status`): an editor's non-draft Turkish save would publish (karar 91). Access is the caller's.
 */
export function saveProjectRun(req: PayloadRequest, run: { status: string; resultRef?: string | null }, body: unknown): Promise<Result<{ id: number }>> {
  const [collection, docId] = run.resultRef?.split(':') ?? []
  if (run.status !== 'ready' || collection !== 'projects' || !docId) return Promise.resolve(Result.failure(Err.conflict('Run.NotReady', `run is ${run.status}`)))
  const id = Number(docId)
  const as = { req, overrideAccess: false, locale: lang, draft: true, depth: 0 } as const
  return Result.tryAsync(() => req.payload.findByID({ collection: 'projects', id, ...as }), (e) => saveErrorOf(e, id)).then(async (found) => {
    if (!found.ok) return Result.failure<{ id: number }>(found.errors[0]!)
    const gallery = (found.value.gallery ?? []).map((m) => (typeof m === 'object' ? m.id : m))
    const input = parseProjectSave(body, { gallery })
    if (!input.ok) return Result.failure<{ id: number }>(input.errors[0]!)
    return Result.tryAsync(
      async () => {
        await req.payload.update({ collection: 'projects', id, ...as, data: input.value })
        return { id }
      },
      (e) => saveErrorOf(e, id),
    )
  })
}
