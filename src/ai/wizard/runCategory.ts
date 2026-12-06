import { convertMarkdownToLexical } from '@payloadcms/richtext-lexical'
import type { Payload, PayloadRequest } from 'payload'
import { Err } from 'tsentials/errors'
import { Result } from 'tsentials/result'
import type { DateTimeProvider } from 'tsentials/time'

import { modelPrices } from '@/ai/catalog'
import { siteFacts } from '@/ai/draft/draft'
import { aiModel, MAX_OUTPUT_TOKENS, resolveChain } from '@/ai/models'
import { DraftCategorySchema, draftCategoryInput, draftCategorySystem } from '@/ai/prompts/draftCategory'
import { budgetedRun } from '@/ai/reserve'
import { routing } from '@/i18n/routing'
import { categoryDraftData, cleanCategoryMarkdown, type CategoryRunInput, type CategoryRunOutput } from './category'
import { categoryEditorConfig } from './lexical'
import { failWithCost, startWizardRun, wizardJob } from './runGuide'
import { canReadRun } from './runs'

const lang = routing.defaultLocale
// Enough captions to describe the work without paying for hundreds.
const MAX_PHOTOS = 40

/** Checks the category exists and records its name as the run's topic (Hazırlananlar shows it), then queues the job. */
export async function startCategoryRun(payload: Payload, a: { userId: number; input: CategoryRunInput }): Promise<Result<{ id: number }>> {
  const category = await payload.findByID({ collection: 'categories', id: a.input.categoryId, locale: lang, draft: true, depth: 0, disableErrors: true, select: { name: true } })
  if (!category) return Result.failure(Err.validation('Wizard.CategoryRequired', `category ${a.input.categoryId} not found`))
  return startWizardRun(payload, { kind: 'draftCategory', userId: a.userId, input: { ...a.input, topic: category.name ?? '' } })
}

/**
 * The draftCategory job (#302): reservation → model → the cleaned text kept on the run (`output`) → run `ready`. The
 * category itself is not written: that waits for "Taslağı kaydet" (saveCategoryRun).
 */
export function runCategoryJob(payload: Payload, runId: number, clock: DateTimeProvider) {
  return wizardJob(payload, runId, async (run, fail): Promise<Result<{ categoryId: number }>> => {
    const userId = (typeof run.user === 'object' ? run.user?.id : run.user) ?? undefined
    const input = run.input as CategoryRunInput
    const [settings, category, photos, site] = await Promise.all([
      payload.findGlobal({ slug: 'aiSettings', depth: 0 }),
      payload.findByID({ collection: 'categories', id: input.categoryId, locale: lang, draft: true, depth: 0, disableErrors: true, select: { name: true } }),
      // Approved photos only; trashed ones are left out by Payload's trash filter.
      payload.find({ collection: 'media', where: { and: [{ category: { equals: input.categoryId } }, { status: { equals: 'approved' } }] }, locale: lang, depth: 0, limit: MAX_PHOTOS, select: { caption: true, title: true, alt: true } }),
      payload.findGlobal({ slug: 'siteSettings', locale: lang, depth: 0 }),
    ])
    if (!category) return fail(Err.notFound('Wizard.CategoryRequired', `category ${input.categoryId} gone`))

    const result = await budgetedRun(
      payload,
      { task: 'draftCategory', source: 'wizard', docRef: `ai-runs:${runId}`, userId, rateChecked: true, budgetUsd: settings.monthlyBudgetUsd, clock },
      {
        chain: resolveChain('draftCategory', { draftCategory: settings.draftCategory }, process.env),
        getModel: aiModel('draftCategory'),
        maxOutputTokens: MAX_OUTPUT_TOKENS.draftCategory,
        prices: await modelPrices(),
        schema: DraftCategorySchema,
        system: draftCategorySystem(siteFacts(site), clock.utcNow().toISOString().slice(0, 10)),
        prompt: draftCategoryInput({
          name: category.name ?? '',
          notes: input.notes,
          photos: photos.docs.map((m) => m.caption?.trim() || m.title?.trim() || m.alt?.trim() || '').filter(Boolean),
        }),
        temperature: 0.4,
      },
    )
    if (!result.ok) return failWithCost(fail, result.errors[0]!)
    const { output: o, costUsd } = result.value
    const body = convertMarkdownToLexical({ editorConfig: await categoryEditorConfig(payload.config), markdown: cleanCategoryMarkdown(o.bodyMarkdown) })
    const output: CategoryRunOutput = categoryDraftData({ shortDesc: o.shortDesc, body, faq: o.faq })
    await payload.update({ collection: 'ai-runs', id: runId, depth: 0, data: { status: 'ready', output: output as never, costUsd, error: null } })
    return Result.success({ categoryId: input.categoryId })
  })
}

/**
 * "Taslağı kaydet" (#302): the run's text becomes a Turkish **draft** of its category, with the person's own access.
 * Only shortDesc, body and faq are written (categoryDraftData), so priceGuide and the published text stay as they were
 * (karar 34, karar 81 via #298). Nothing from the request body is read.
 */
export async function saveCategoryRun(req: PayloadRequest, runId: number): Promise<Result<{ collection: 'categories'; id: number }>> {
  const { payload } = req
  const run = await payload.findByID({ collection: 'ai-runs', id: runId, depth: 0, disableErrors: true })
  if (!run) return Result.failure(Err.notFound('Run.NotFound', `run ${runId}`))
  if (!canReadRun(req.user as { id: number; role?: string }, run)) return Result.failure(Err.forbidden('Run.Forbidden', `user ${req.user?.id} saving run ${runId}`))
  if (run.kind !== 'draftCategory') return Result.failure(Err.notFound('Run.NotFound', `run ${runId} is ${run.kind}, not draftCategory`))
  if (run.status !== 'ready' || !run.output) return Result.failure(Err.conflict('Run.NotReady', `run ${runId} is ${run.status}`))
  // A stale tab must not overwrite edits made on the edit screen after the first save.
  if (run.resultRef) return Result.failure(Err.conflict('Run.AlreadySaved', `run ${runId} saved as ${run.resultRef}`))
  const { categoryId } = run.input as CategoryRunInput
  return Result.tryAsync(
    async () => {
      // draft: true and no `_status` in the data, so this path cannot publish (karar 22).
      await payload.update({ collection: 'categories', id: categoryId, locale: lang, draft: true, depth: 0, overrideAccess: false, req, data: categoryDraftData(run.output as CategoryRunOutput) as never })
      await payload.update({ collection: 'ai-runs', id: runId, depth: 0, data: { resultRef: `categories:${categoryId}` } })
      return { collection: 'categories' as const, id: categoryId }
    },
    (e) => ((e as { status?: number })?.status === 404 ? Err.notFound('Wizard.CategoryRequired', `category ${categoryId} gone`) : Err.unexpected('Run.SaveFailed', String((e as Error)?.message ?? e).slice(0, 300))),
  )
}
