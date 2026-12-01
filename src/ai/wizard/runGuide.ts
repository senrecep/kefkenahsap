import type { Payload, PayloadRequest } from 'payload'
import { Err } from 'tsentials/errors'
import { Result } from 'tsentials/result'
import type { DateTimeProvider } from 'tsentials/time'

import { modelPrices } from '@/ai/catalog'
import { siteFacts } from '@/ai/draft/draft'
import { aiModel, MAX_OUTPUT_TOKENS, resolveChain } from '@/ai/models'
import { WizardGuideSchema, wizardGuideInput, wizardGuideSystem } from '@/ai/prompts/wizardGuide'
import { budgetedRun } from '@/ai/reserve'
import { routing } from '@/i18n/routing'
import { slugify } from '@/lib/slug'
import { cleanWizardGuide, usablePhotoIds } from './guide'
import { wizardGuideBody, wizardGuideEditorConfig } from './lexical'
import { withoutPhotos, type SaveInput } from './review'
import { freeSlug, guideDraftData, runErrorMessage, saveErrorOf, WIZARD_QUEUE, type GuideRunInput } from './runs'

import type { AiRun } from '@/payload-types'

export type WizardKind = AiRun['kind']

/** Creates the `ai-runs` row (queued) and queues its job. The caller kicks the runner (kickJobs). */
export function startWizardRun(payload: Payload, a: { kind: WizardKind; userId: number; input: Record<string, unknown> }): Promise<Result<{ id: number }>> {
  return Result.tryAsync(
    async () => {
      const run = await payload.create({ collection: 'ai-runs', depth: 0, data: { kind: a.kind, status: 'queued', input: a.input, user: a.userId } })
      // No job means no one ever moves the row on: end it failed here, so Hazırlananlar never shows it as preparing.
      await payload.jobs.queue({ task: a.kind, queue: WIZARD_QUEUE, input: { runId: String(run.id) } }).catch(async (e: unknown) => {
        await payload.update({ collection: 'ai-runs', id: run.id, depth: 0, data: { status: 'failed', error: runErrorMessage('AI.QueueFailed') } })
        throw e
      })
      return { id: run.id }
    },
    (e) => Err.unexpected('AI.QueueFailed', String((e as Error)?.message ?? e).slice(0, 300)),
  )
}

export const startGuideRun = (payload: Payload, a: { userId: number; input: GuideRunInput }) => startWizardRun(payload, { kind: 'wizardGuide', ...a })

type Fail = (err: { code: string; description: string }, costUsd?: number) => Promise<Result<never>>

/**
 * A wizard job's frame (#296): only a `queued` run is worked on and it is marked `running` first, so a job that comes
 * back after a crash (releaseStuckJobs) never pays twice: the stuck sweep has turned its run `failed` by then
 * (releaseStuckRuns). Every refusal ends the run `failed` with Turkish text; the Result is for the log. A throw (DB
 * write, converter) still ends the run failed; the job itself must not throw (it would be retried and pay again).
 */
export async function wizardJob<T>(payload: Payload, runId: number, work: (run: AiRun, fail: Fail) => Promise<Result<T>>): Promise<Result<T | { skipped: string }>> {
  const run = await payload.findByID({ collection: 'ai-runs', id: runId, depth: 0, disableErrors: true })
  if (!run) return Result.success({ skipped: 'Run.NotFound' })
  if (run.status !== 'queued') return Result.success({ skipped: `Run.${run.status}` })
  await payload.update({ collection: 'ai-runs', id: runId, depth: 0, data: { status: 'running' } })

  const fail: Fail = async (err, costUsd = 0) => {
    await payload.update({ collection: 'ai-runs', id: runId, depth: 0, data: { status: 'failed', error: runErrorMessage(err.code), costUsd } })
    return Result.failure(Err.failure(err.code, err.description))
  }
  const done = await Result.tryAsync(() => work(run, fail), (e) => Err.unexpected('Run.Failed', String((e as Error)?.message ?? e).slice(0, 300)))
  if (done.ok) return done.value
  payload.logger.error({ err: done.errors[0]!.description, runId, kind: run.kind }, 'wizard: run failed')
  return fail(done.errors[0]!)
}

/** The model call failed: the run ends failed with whatever it cost. */
export const failWithCost = (fail: Fail, err: { code: string; description: string; metadata?: { get(k: string): unknown } }) => {
  const cost = err.metadata?.get('costUsd')
  return fail(err, typeof cost === 'number' ? cost : 0)
}

const lang = routing.defaultLocale

const slugTaken = (e: unknown) => Boolean((e as { data?: { errors?: { path?: string }[] } } | null)?.data?.errors?.some((x) => x.path === 'slug'))

/**
 * Creates the draft under `base`, or `base-2`, `base-3`… (freeSlug). Two runs on one topic can work side by side (two
 * agent tool calls in one step, #308): when the other one took the slug between our read and our create, read again.
 * Trashed records keep their slug (docs/PLAN.md §15.5).
 */
export async function createWithFreeSlug<T>(payload: Payload, collection: 'guides' | 'projects', base: string, create: (slug: string) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const taken = await payload.find({ collection, locale: lang, where: { slug: { like: base } }, trash: true, depth: 0, pagination: false, select: { slug: true } })
    const slug = freeSlug(base, new Set(taken.docs.map((d) => d.slug).filter((s): s is string => !!s)))
    try {
      return await create(slug)
    } catch (e) {
      if (attempt >= 3 || !slugTaken(e)) throw e
    }
  }
}

/** The wizardGuide job (#296): reservation → model → a new guide **draft** → run `ready`. */
export function runGuideJob(payload: Payload, runId: number, clock: DateTimeProvider): Promise<Result<{ guideId: number } | { skipped: string }>> {
  return wizardJob(payload, runId, async (run, fail): Promise<Result<{ guideId: number }>> => {
    const userId = (typeof run.user === 'object' ? run.user?.id : run.user) ?? undefined
    const input = run.input as GuideRunInput
    const settings = await payload.findGlobal({ slug: 'aiSettings', depth: 0 })
    // Candidates come from the server (karar 74): the requested photos that are approved and not in the trash.
    const [photos, categories, site] = await Promise.all([
      input.mediaIds.length
        ? payload.find({ collection: 'media', where: { and: [{ id: { in: input.mediaIds } }, { status: { equals: 'approved' } }] }, locale: lang, depth: 0, pagination: false })
        : { docs: [] },
      payload.find({ collection: 'categories', locale: lang, depth: 0, pagination: false, sort: '_order', select: { name: true } }),
      payload.findGlobal({ slug: 'siteSettings', locale: lang, depth: 0 }),
    ])
    const offered = {
      photos: photos.docs.map((m) => ({ id: m.id, status: m.status, deletedAt: (m as { deletedAt?: string | null }).deletedAt })),
      categoryIds: categories.docs.map((c) => c.id),
    }
    const usable = usablePhotoIds(offered.photos)
    const prompt = wizardGuideInput({
      topic: input.topic,
      notes: input.notes,
      photos: photos.docs.filter((m) => usable.has(m.id)).map((m) => ({ id: m.id, caption: m.caption?.trim() || m.title?.trim() || m.alt?.trim() || '' })),
      categories: categories.docs.map((c) => ({ id: c.id, name: c.name ?? '' })),
    })

    const result = await budgetedRun(
      payload,
      // Counted at the start (POST /api/ai/runs): a press after it must not fail a run the editor was told is preparing.
      { task: 'wizardGuide', source: 'wizard', docRef: `ai-runs:${runId}`, userId, rateChecked: true, budgetUsd: settings.monthlyBudgetUsd, clock },
      {
        chain: resolveChain('wizardGuide', { wizardGuide: settings.wizardGuide }, process.env),
        getModel: aiModel('wizardGuide'),
        maxOutputTokens: MAX_OUTPUT_TOKENS.wizardGuide,
        prices: await modelPrices(),
        schema: WizardGuideSchema,
        system: wizardGuideSystem(siteFacts(site), clock.utcNow().toISOString().slice(0, 10)),
        prompt,
        temperature: 0.4,
      },
    )
    if (!result.ok) return failWithCost(fail, result.errors[0]!)
    const { costUsd } = result.value
    const output = cleanWizardGuide(result.value.output, offered)
    const body = wizardGuideBody(await wizardGuideEditorConfig(payload.config), output.bodyMarkdown, usable)

    const base = slugify(output.title)
    // draft: true and no `_status` in the data (guideDraftData), so this path cannot publish (karar 22).
    const guide = await createWithFreeSlug(payload, 'guides', base.ok ? base.value : `rehber-${runId}`, (slug) =>
      payload.create({ collection: 'guides', locale: lang, draft: true, depth: 0, data: guideDraftData(output, { slug, body }) as never }),
    )
    await payload.update({ collection: 'ai-runs', id: runId, depth: 0, data: { status: 'ready', resultRef: `guides:${guide.id}`, costUsd, error: null } })
    return Result.success({ guideId: guide.id })
  })
}

/**
 * "Taslağı kaydet" (#297): the run's guide draft without the body photos and cover the person unticked. Always a draft
 * save (`draft: true`, no `_status`): a non-draft Turkish save by an editor would publish. Access is the caller's.
 */
export function saveGuideRun(req: PayloadRequest, run: { status: string; resultRef?: string | null }, input: SaveInput): Promise<Result<{ id: number }>> {
  const [collection, docId] = run.resultRef?.split(':') ?? []
  if (run.status !== 'ready' || collection !== 'guides' || !docId) return Promise.resolve(Result.failure(Err.conflict('Run.NotReady', `run is ${run.status}`)))
  const id = Number(docId)
  return Result.tryAsync(
    async () => {
      const as = { req, overrideAccess: false, locale: lang, draft: true, depth: 0 } as const
      const guide = await req.payload.findByID({ collection: 'guides', id, ...as })
      const body = withoutPhotos(guide.body as Parameters<typeof withoutPhotos>[0], new Set(input.rejectedPhotoIds))
      await req.payload.update({ collection: 'guides', id, ...as, data: { body, ...(input.rejectCover ? { cover: null } : {}) } as never })
      return { id }
    },
    (e) => saveErrorOf(e, id),
  )
}
