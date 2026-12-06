import type { AdminViewServerProps } from 'payload'
import { DefaultTemplate } from '@payloadcms/next/templates'
import { SetStepNav } from '@payloadcms/ui'
import { RichText } from '@payloadcms/richtext-lexical/react'
import type { SerializedEditorState } from '@payloadcms/richtext-lexical/lexical'
import { FilePen, TriangleAlert } from 'lucide-react'
import Link from 'next/link'
import { redirect } from 'next/navigation'

import { siteFacts } from '@/ai/draft/draft'
import { positiveId } from '@/ai/guard'
import type { CategoryRunInput, CategoryRunOutput } from '@/ai/wizard/category'
import { claimFlags } from '@/ai/wizard/guide'
import { siteConverters } from '@/components/richtext/converters'
import { routing } from '@/i18n/routing'
import { hasRichText } from '@/lib/category/category'
import { RunWatcher, SaveDraft, StartForm } from './kolay/KategoriMetniClient'
import { viewHref } from './kolay/tabs'
import './kolay/wizard.css'

const lang = routing.defaultLocale
const one = (v: unknown) => (Array.isArray(v) ? v[0] : v)

/**
 * /admin/kategori-metni (#302, karar 78): Anlatın (category + notes) → Hazırlanıyor (background run, `?run=<id>`) →
 * Kontrol edin (preview, "Taslağı kaydet"). No publish button: publishing happens on the edit screen (karar 91).
 */
export async function KategoriMetniView({ initPageResult, params, searchParams }: AdminViewServerProps) {
  const { req, locale, permissions, visibleEntities } = initPageResult
  const { payload } = req
  const admin = payload.config.routes.admin
  if (!(req.user as { role?: string } | null)?.role) redirect(`${admin}/login`)
  const self = `${admin}/kategori-metni`

  const runId = positiveId(one(searchParams?.run))
  const found = runId ? await payload.findByID({ collection: 'ai-runs', id: runId, depth: 0, overrideAccess: false, req, disableErrors: true }) : null
  const run = found?.kind === 'draftCategory' ? found : null
  const input = run?.input as (CategoryRunInput & { topic?: string }) | undefined

  let step: React.ReactNode
  if (!run) {
    const categories = await payload.find({ collection: 'categories', locale: lang, draft: true, depth: 0, pagination: false, sort: '_order', select: { name: true }, overrideAccess: false, req })
    step = (
      <>
        <p className="wizard__step">Adım 1 / 3</p>
        <h1 className="wizard__title">Kategori metni</h1>
        <p className="wizard__help">Yapay zekâ seçtiğiniz kategori için kısa açıklama, 300–600 kelimelik metin ve sık sorulan soruları hazırlar. Fiyat yazmaz.</p>
        {runId && (
          <p className="wizard__error" role="alert">
            Bu hazırlık bulunamadı. Yeniden başlatın.
          </p>
        )}
        <StartForm categories={categories.docs.map((c) => ({ id: c.id, name: c.name ?? '' }))} initialCategory={positiveId(one(searchParams?.kategori))} self={self} />
      </>
    )
  } else if (run.status === 'queued' || run.status === 'running') {
    const prepared = viewHref(payload.config.admin.components?.views ?? {}, ['hazirlananlar'], admin)
    step = (
      <>
        <p className="wizard__step">Adım 2 / 3</p>
        <h1 className="wizard__title">Hazırlanıyor</h1>
        <p className="wizard__help" role="status">
          «{input?.topic}» metni hazırlanıyor… genelde 1 dakika sürer.
        </p>
        <RunWatcher id={run.id} startedAt={run.createdAt} />
        <p className="wizard__help">
          Bu sırada başka işlere bakabilirsiniz. Hazır olunca{' '}
          {prepared ? (
            <Link href={prepared} prefetch={false}>
              «Hazırlananlar»
            </Link>
          ) : (
            '«Hazırlananlar»'
          )}
          da görünür.
        </p>
      </>
    )
  } else if (run.status === 'failed') {
    step = (
      <>
        <p className="wizard__step">Adım 2 / 3</p>
        <h1 className="wizard__title wizard__failed">
          <TriangleAlert aria-hidden size={24} strokeWidth={1.75} />
          Hazırlanamadı
        </h1>
        <p className="wizard__error" role="alert">
          {run.error}
        </p>
        <div className="wizard__actions">
          <Link className="wizard__btn wizard__btn--primary" href={`${self}?kategori=${input?.categoryId}`} prefetch={false}>
            Baştan başla
          </Link>
        </div>
      </>
    )
  } else {
    const output = run.output as CategoryRunOutput
    const [category, site] = await Promise.all([
      payload.findByID({ collection: 'categories', id: input!.categoryId, locale: lang, draft: true, depth: 0, overrideAccess: false, req, disableErrors: true, select: { name: true, shortDesc: true, body: true } }),
      payload.findGlobal({ slug: 'siteSettings', locale: lang, depth: 0 }),
    ])
    const saved = Boolean(run.resultRef)
    const hadText = !saved && Boolean(category?.shortDesc?.trim() || hasRichText(category?.body as never))
    // A TL amount or a year nobody gave: shown, never silently kept (claims are owner-only).
    const flags = claimFlags(JSON.stringify(output), [JSON.stringify(input), ...siteFacts(site), run.createdAt].join('\n'))
    step = (
      <>
        <p className="wizard__step">Adım 3 / 3</p>
        <h1 className="wizard__title">Kontrol edin</h1>
        {hadText && <p className="wizard__note wizard__note--warn">Bu kategoride metin var. Kaydedince yeni metin taslak olur; sitedeki metin siz yayınlayana kadar değişmez.</p>}
        {flags.length > 0 && (
          <p className="wizard__note wizard__note--warn">
            <TriangleAlert aria-hidden size={24} strokeWidth={1.75} />
            Metinde {flags.map((f) => `«${f}»`).join(', ')} geçiyor. Fiyat ve yıl yalnızca sizin verdiğiniz bilgilerden gelmeli; doğru değilse kaydettikten sonra düzenleme ekranında silin.
          </p>
        )}
        <article className="wizard__preview" aria-label="Önizleme">
          <h1>{category?.name ?? input?.topic}</h1>
          <p className="wizard__excerpt">{output.shortDesc}</p>
          <RichText data={output.body as SerializedEditorState} converters={siteConverters(lang)} disableContainer />
          <h2>Sık sorulan sorular</h2>
          {output.faq.map((f, i) => (
            <details key={i} className="wizard__faq">
              <summary>{f.q}</summary>
              <p>{f.a}</p>
            </details>
          ))}
        </article>
        {saved ? (
          <>
            <h2 className="wizard__heading wizard__saved" role="status">
              <FilePen aria-hidden size={24} strokeWidth={1.75} />
              Taslak kaydedildi — sitede görünmüyor
            </h2>
            <p className="wizard__help">Yayınlamak için düzenleme ekranındaki «Yayınla» düğmesini kullanın.</p>
            <div className="wizard__actions">
              <Link className="wizard__btn wizard__btn--primary" href={`${admin}/collections/categories/${input!.categoryId}`} prefetch={false}>
                Düzenleme ekranında aç
              </Link>
            </div>
          </>
        ) : (
          <div className="wizard__actions wizard__actions--sticky">
            <SaveDraft id={run.id} />
            <Link className="wizard__btn" href={`${self}?kategori=${input!.categoryId}`} prefetch={false}>
              Baştan yaz
            </Link>
          </div>
        )}
      </>
    )
  }

  return (
    <DefaultTemplate
      i18n={req.i18n}
      locale={locale}
      params={params}
      payload={payload}
      permissions={permissions}
      req={req}
      searchParams={searchParams}
      user={req.user ?? undefined}
      visibleEntities={{ collections: visibleEntities?.collections, globals: visibleEntities?.globals }}
    >
      {/* #395: name this view, or the previous page's breadcrumb stays after a client navigation. */}
      <SetStepNav nav={[{ label: 'Kategori metni' }]} />
      <main className="wizard">
        <div className="wizard__panel">{step}</div>
      </main>
    </DefaultTemplate>
  )
}
