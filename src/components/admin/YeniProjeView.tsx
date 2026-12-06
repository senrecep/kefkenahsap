import type { AdminViewServerProps } from 'payload'
import { DefaultTemplate } from '@payloadcms/next/templates'
import { SetStepNav } from '@payloadcms/ui'
import { redirect } from 'next/navigation'
import { SystemDateTimeProvider } from 'tsentials/time'

import { roleOf } from '@/access'
import type { CheckedFact, FactKey, FactQuestion } from '@/ai/project/sourceMatch'
import { canReadRun, MAX_WIZARD_PHOTOS, runErrorMessage } from '@/ai/wizard/runs'
import type { ProjectRunInput } from '@/ai/project/project'
import { routing } from '@/i18n/routing'
import type { Media } from '@/payload-types'
import { aiAvailable } from '@/ai/models'
import { budgetLine } from './kolay/home'
import { budgetUsedPct } from './kolay/homeData'
import { ProjectWizard, type ProjectPhoto, type ProjectRun } from './kolay/ProjectWizard'
import { formFromDraft, picksFromParam } from './kolay/projectWizard'
import { showCost } from './kolay/wizard'

const lang = routing.defaultLocale
// shortcut: the newest 48 photos (plus the ones picked in Fotoğraflar) only; Fotoğraflar's "Seç" reaches older ones.
const PHOTO_LIMIT = 48
const usd = new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 4 })

const photo = (m: Media): ProjectPhoto => ({ id: m.id, src: m.sizes?.w320?.url || m.url || '', alt: m.alt?.trim() || m.title?.trim() || '', pending: m.status === 'pending' })

/**
 * /admin/yeni-proje (#301, karar 75/91): Fotoğraflardan proje. Without `?run=` it takes the photos (from Fotoğraflar's
 * "Bu fotoğraflardan proje", `?foto=`) and a short narration; with `?run=<id>` it follows that run: preparing → a few
 * questions → the preview to check → "Taslağı kaydet". No publish here: the saved draft is published from its edit
 * screen, behind the confirmation card.
 */
export async function YeniProjeView({ initPageResult, params, searchParams }: AdminViewServerProps) {
  const { req, locale, permissions, visibleEntities } = initPageResult
  const user = req.user as { id: number; role?: string } | null
  if (!user?.role) redirect(`${req.payload.config.routes.admin}/login`)
  const admin = req.payload.config.routes.admin
  const role = roleOf(user)
  const as = { req, overrideAccess: false, locale: lang, depth: 0 } as const

  const picked = picksFromParam(searchParams?.foto, MAX_WIZARD_PHOTOS)
  const [usedPct, recent, pickedDocs, tags, aiSettings] = await Promise.all([
    budgetUsedPct(req.payload, SystemDateTimeProvider),
    // Karar 91: an unapproved photo may be picked (it is approved at the end); hidden ones stay out.
    req.payload.find({ collection: 'media', ...as, where: { status: { in: ['approved', 'pending'] } }, sort: '-createdAt', limit: PHOTO_LIMIT }),
    picked.length ? req.payload.find({ collection: 'media', ...as, where: { and: [{ id: { in: picked } }, { status: { in: ['approved', 'pending'] } }] }, pagination: false }) : null,
    req.payload.find({ collection: 'tags', ...as, pagination: false, sort: 'name' }),
    req.payload.findGlobal({ slug: 'aiSettings', depth: 0 }),
  ])
  const byPick = new Map((pickedDocs?.docs ?? []).map((m) => [m.id, m]))
  const pickedFirst = picked.map((id) => byPick.get(id)).filter((m) => m !== undefined)
  const photos = [...pickedFirst, ...recent.docs.filter((m) => !byPick.has(m.id))].map(photo).filter((p) => p.src)
  const tagRefs = tags.docs.map((t) => ({ id: t.id, axis: t.axis, slug: t.slug ?? '', name: t.name ?? '' })).filter((t) => t.name)

  const runId = Number(searchParams?.run)
  let run: ProjectRun | null = null
  if (Number.isSafeInteger(runId) && runId > 0) {
    const doc = await req.payload.findByID({ collection: 'ai-runs', id: runId, depth: 0, disableErrors: true })
    const failed = (error: string): ProjectRun => ({ id: runId, status: 'failed', error, input: null, createdAt: '' })
    run = !doc
      ? failed('Bu hazırlık bulunamadı.')
      : !canReadRun(user, doc)
        ? failed('Bu hazırlığı yalnızca başlatan kişi görebilir.')
        : { id: doc.id, status: doc.status, error: doc.error ?? runErrorMessage('', 'draftProject'), input: (doc.input as ProjectRunInput) ?? null, createdAt: doc.createdAt }
    const [collection, docId] = doc?.resultRef?.split(':') ?? []
    if (doc && run.status === 'ready' && collection === 'projects') {
      const p = await req.payload.findByID({ collection: 'projects', id: Number(docId), ...as, draft: true, depth: 1, disableErrors: true })
      if (!p) run = failed('Bu projenin taslağı silinmiş. Sihirbazı yeniden başlatın.')
      else {
        const output = (doc.output ?? {}) as { facts?: Partial<Record<FactKey, CheckedFact>>; questions?: FactQuestion[]; missing?: FactKey[] }
        const media = (r: unknown) => (typeof r === 'object' && r ? (r as Media) : null)
        const gallery = (p.gallery ?? []).map(media).filter((m) => m !== null)
        run.project = {
          id: p.id,
          title: p.title,
          story: p.story ?? null,
          cover: media(p.cover)?.id ?? null,
          gallery: gallery.map((m) => ({ ...photo(m), media: m })),
          tags: (p.tags ?? []).map((t) => (typeof t === 'object' ? t.id : t)),
          form: formFromDraft(p),
          sources: Object.fromEntries(Object.entries(output.facts ?? {}).map(([k, f]) => [k, f.source])),
          questions: output.questions ?? [],
          missing: output.missing ?? [],
          cost: showCost(role, usedPct) && doc.costUsd != null ? `Bu projenin yapay zekâ maliyeti: ${usd.format(doc.costUsd)} $` : null,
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
      <SetStepNav nav={[{ label: 'Fotoğraflardan proje' }]} />
      <ProjectWizard
        admin={admin}
        api={req.payload.config.routes.api}
        locale={lang}
        photos={photos}
        picked={pickedFirst.map((m) => m.id)}
        maxPhotos={MAX_WIZARD_PHOTOS}
        tags={tagRefs}
        aiEnabled={aiAvailable(aiSettings.enabled)}
        run={run}
        budget={budgetLine(role, usedPct)}
      />
    </DefaultTemplate>
  )
}
