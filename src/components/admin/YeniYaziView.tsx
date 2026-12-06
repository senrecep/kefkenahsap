import type { AdminViewServerProps } from 'payload'
import { DefaultTemplate } from '@payloadcms/next/templates'
import { SetStepNav } from '@payloadcms/ui'
import { redirect } from 'next/navigation'
import { SystemDateTimeProvider } from 'tsentials/time'

import { roleOf } from '@/access'
import { siteFacts } from '@/ai/draft/draft'
import { claimFlags } from '@/ai/wizard/guide'
import { bodyPhotos, guidePlainText } from '@/ai/wizard/review'
import { canReadRun, MAX_WIZARD_PHOTOS, runErrorMessage, type GuideRunInput } from '@/ai/wizard/runs'
import { routing } from '@/i18n/routing'
import type { Media } from '@/payload-types'
import { budgetLine } from './kolay/home'
import { budgetUsedPct } from './kolay/homeData'
import { GuideWizard, type WizardPhoto, type WizardRun } from './kolay/GuideWizard'
import { costText, showCost } from './kolay/wizard'

const lang = routing.defaultLocale
// shortcut: the newest 48 approved photos only; add search / "Daha fazla göster" if the editor needs older ones.
const PHOTO_LIMIT = 48

const photo = (m: Media): WizardPhoto => ({ id: m.id, src: m.sizes?.w320?.url || m.url || '', alt: m.alt?.trim() || m.title?.trim() || '' })

/**
 * /admin/yeni-yazi (#297, karar 74): the guide wizard. Without `?run=` it asks for the topic, notes and optional photos;
 * with `?run=<id>` it follows that run (preparing → preview with photo approval → "Taslağı kaydet"). No publish here
 * (karar 91): publishing is the saved draft's edit screen, behind its confirmation.
 */
export async function YeniYaziView({ initPageResult, params, searchParams }: AdminViewServerProps) {
  const { req, locale, permissions, visibleEntities } = initPageResult
  const user = req.user as { id: number; role?: string } | null
  if (!user?.role) redirect(`${req.payload.config.routes.admin}/login`)
  const admin = req.payload.config.routes.admin
  const role = roleOf(user)

  const [usedPct, photos] = await Promise.all([
    budgetUsedPct(req.payload, SystemDateTimeProvider),
    req.payload.find({ collection: 'media', where: { status: { equals: 'approved' } }, sort: '-createdAt', limit: PHOTO_LIMIT, locale: lang, depth: 0, overrideAccess: false, req }),
  ])

  const runId = Number(searchParams?.run)
  let run: WizardRun | null = null
  if (Number.isSafeInteger(runId) && runId > 0) {
    const doc = await req.payload.findByID({ collection: 'ai-runs', id: runId, depth: 0, disableErrors: true })
    run = !doc
      ? { id: runId, status: 'failed', error: 'Bu hazırlık bulunamadı.', input: null, createdAt: '' }
      : !canReadRun(user, doc)
        ? { id: runId, status: 'failed', error: 'Bu hazırlığı yalnızca başlatan kişi görebilir.', input: null, createdAt: '' }
        : // Any run that ends on the Failed panel (failed, or ready without a guide) has a sentence to show.
          { id: doc.id, status: doc.status, error: doc.error ?? runErrorMessage(''), input: (doc.input as GuideRunInput) ?? null, createdAt: doc.createdAt }
    const [collection, docId] = doc?.resultRef?.split(':') ?? []
    if (doc && run.status === 'ready' && collection === 'guides') {
      const guide = await req.payload.findByID({ collection: 'guides', id: Number(docId), locale: lang, draft: true, depth: 1, overrideAccess: false, req, disableErrors: true })
      if (!guide) run = { ...run, status: 'failed', error: 'Bu yazının taslağı silinmiş. Sihirbazı yeniden başlatın.' }
      else {
        const site = await req.payload.findGlobal({ slug: 'siteSettings', locale: lang, depth: 0 })
        const input = run.input
        // Everything the model saw, so a year the editor wrote is not flagged (claimFlags).
        const seen = [input?.topic, ...(input?.notes ?? []), ...siteFacts(site), doc.createdAt.slice(0, 10)].join('\n')
        const cover = typeof guide.cover === 'object' && guide.cover ? guide.cover : null
        run.guide = {
          id: guide.id,
          title: guide.title,
          excerpt: guide.excerpt ?? '',
          body: guide.body ?? null,
          faq: (guide.faq ?? []).map((f) => ({ q: f.q ?? '', a: f.a ?? '' })),
          cover: cover ? { ...photo(cover), media: cover } : null,
          photos: bodyPhotos(guide.body as never).map(({ id, value }) => (typeof value === 'object' && value ? photo(value as Media) : { id, src: '', alt: '' })),
          flags: claimFlags(guidePlainText(guide), seen),
          cost: showCost(role, usedPct) ? costText(doc.costUsd) : null,
        }
      }
    }
  }

  return (
    <DefaultTemplate
      i18n={req.i18n}
      locale={locale}
      params={params}
      payload={req.payload}
      permissions={permissions}
      req={req}
      searchParams={searchParams}
      user={req.user ?? undefined}
      visibleEntities={{ collections: visibleEntities?.collections, globals: visibleEntities?.globals }}
    >
      {/* #395: name this view, or the previous page's breadcrumb stays after a client navigation. */}
      <SetStepNav nav={[{ label: 'Yeni yazı' }]} />
      <GuideWizard
        admin={admin}
        api={req.payload.config.routes.api}
        locale={lang}
        photos={photos.docs.map(photo).filter((p) => p.src)}
        maxPhotos={MAX_WIZARD_PHOTOS}
        run={run}
        budget={budgetLine(role, usedPct)}
      />
    </DefaultTemplate>
  )
}
