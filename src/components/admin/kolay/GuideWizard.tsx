'use client'

import type { SerializedEditorState } from '@payloadcms/richtext-lexical/lexical'
import { CircleAlert, FilePen, Sparkles, TriangleAlert } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'

import { MAX_NOTES_CHARS } from '@/ai/draft/draft'
import { withoutPhotos } from '@/ai/wizard/review'
import type { GuideRunInput } from '@/ai/wizard/runs'
import { GuideBody } from '@/components/guides/GuideBody'
import { Picture } from '@/components/ui/Picture'
import type { MediaLike } from '@/lib/media/image'
import type { BudgetLine } from './home'
import { VoiceInputButton } from './VoiceInputButton'
import { progressShare, readDraft, shownOnly, writeDraft, type WizardDraft } from './wizard'
import './wizard.css'

export type WizardPhoto = { id: number; src: string; alt: string }
export type WizardGuideDraft = {
  id: number
  title: string
  excerpt: string
  body: unknown
  faq: { q: string; a: string }[]
  cover: (WizardPhoto & { media: unknown }) | null
  photos: WizardPhoto[]
  flags: string[]
  cost: string | null
}
export type WizardRun = { id: number; status: string; error: string | null; input: GuideRunInput | null; createdAt: string; guide?: WizardGuideDraft }

const store = () => {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null // the accessor itself can throw when site data is blocked
  }
}
const noop = () => () => {}
const noIds = () => undefined
const noHrefs = new Set<string>()
const POLL_MS = 3000

const post = async (url: string, body: unknown) => {
  try {
    const res = await fetch(url, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const data = (await res.json().catch(() => ({}))) as { id?: number; error?: string }
    return res.ok ? { ok: true as const, id: data.id } : { ok: false as const, error: data.error ?? 'Bir sorun oldu. Biraz sonra yeniden deneyin.' }
  } catch {
    return { ok: false as const, error: 'Sunucuya ulaşılamadı. İnternet bağlantınızı kontrol edip yeniden deneyin.' }
  }
}

function Step({ n, title }: { n: number; title: string }) {
  return (
    <p className="wizard__step">
      Adım {n} / 3 · {title}
    </p>
  )
}

/**
 * #297, karar 74: Yeni yazı. Anlatın (topic + notes, mic) → Fotoğraflar (optional) → preparing (the run's job, polled)
 * → Kontrol edin (preview in the site's own rendering, each suggested photo and the cover ticked one by one) →
 * "Taslağı kaydet". There is no publish button here (karar 91).
 */
export function GuideWizard({ admin, api, locale, photos, maxPhotos, run, budget }: { admin: string; api: string; locale: string; photos: WizardPhoto[]; maxPhotos: number; run: WizardRun | null; budget: BudgetLine | null }) {
  return (
    <main className="wizard">
      <h1 className="wizard__title">Yeni yazı</h1>
      {budget && (
        <p className={`wizard__note wizard__note--${budget.tone}`}>
          <CircleAlert aria-hidden size={24} strokeWidth={1.75} />
          {budget.text}
        </p>
      )}
      {!run ? (
        <Ask admin={admin} api={api} photos={photos} maxPhotos={maxPhotos} />
      ) : run.status === 'queued' || run.status === 'running' ? (
        <Preparing api={api} run={run} />
      ) : run.status === 'ready' && run.guide ? (
        <Review admin={admin} api={api} locale={locale} runId={run.id} guide={run.guide} />
      ) : (
        <Failed admin={admin} run={run} />
      )}
    </main>
  )
}

function Ask(props: { admin: string; api: string; photos: WizardPhoto[]; maxPhotos: number }) {
  // The saved input lives in the browser only: the form renders after hydration, starting from it.
  const hydrated = useSyncExternalStore(noop, () => true, () => false)
  return hydrated ? <AskForm {...props} /> : null
}

function AskForm({ admin, api, photos, maxPhotos }: { admin: string; api: string; photos: WizardPhoto[]; maxPhotos: number }) {
  const router = useRouter()
  const [draft, setDraft] = useState<WizardDraft>(() => {
    const s = store()
    return s ? shownOnly(readDraft(s), photos) : { topic: '', notes: '', mediaIds: [] }
  })
  const [step, setStep] = useState<1 | 2>(1)
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const s = store()
    if (s) writeDraft(s, draft)
  }, [draft])

  const set = (patch: Partial<WizardDraft>) => setDraft((d) => ({ ...d, ...patch }))
  const toggle = (id: number) => set({ mediaIds: draft.mediaIds.includes(id) ? draft.mediaIds.filter((x) => x !== id) : [...draft.mediaIds, id] })

  const next = () => {
    if (!draft.topic.trim()) return setError('Yazının konusunu birkaç kelimeyle yazın.')
    setError(undefined)
    setStep(2)
  }
  const start = async () => {
    setBusy(true)
    setError(undefined)
    const r = await post(`${api}/ai/runs`, { kind: 'wizardGuide', topic: draft.topic, notes: draft.notes, mediaIds: draft.mediaIds })
    if (!r.ok) {
      setBusy(false)
      return setError(r.error)
    }
    const s = store()
    if (s) writeDraft(s, { topic: '', notes: '', mediaIds: [] })
    router.push(`${admin}/yeni-yazi?run=${r.id}`)
  }

  if (step === 1)
    return (
      <section className="wizard__panel" aria-labelledby="wizard-ask">
        <Step n={1} title="Anlatın" />
        <h2 id="wizard-ask" className="wizard__heading">
          Ne hakkında bir yazı olsun?
        </h2>
        <label className="wizard__label" htmlFor="wizard-topic">
          Konu
        </label>
        <div className="wizard__field">
          <input id="wizard-topic" className="wizard__input" value={draft.topic} maxLength={200} onChange={(e) => set({ topic: e.target.value })} aria-describedby="wizard-example" />
          <VoiceInputButton value={draft.topic} onChange={(topic) => set({ topic: topic.slice(0, 200) })} />
        </div>
        <p id="wizard-example" className="wizard__help">
          Örnek: «Iroko ile çam deck karşılaştırması, fiyat tablosu ve bakım soruları olsun»
        </p>
        <label className="wizard__label" htmlFor="wizard-notes">
          Bildikleriniz (isteğe bağlı)
        </label>
        <div className="wizard__field">
          <textarea id="wizard-notes" className="wizard__input wizard__textarea" rows={6} value={draft.notes} maxLength={MAX_NOTES_CHARS} onChange={(e) => set({ notes: e.target.value })} aria-describedby="wizard-notes-help" />
          <VoiceInputButton value={draft.notes} onChange={(notes) => set({ notes: notes.slice(0, MAX_NOTES_CHARS) })} />
        </div>
        <p id="wizard-notes-help" className="wizard__help">
          Her satıra bir bilgi yazın ya da söyleyin. Yazıda yalnızca buraya yazdıklarınız ve sitedeki bilgiler kullanılır. Fiyat ve yıl uydurulmaz.
        </p>
        {error && (
          <p className="wizard__error" role="alert">
            {error}
          </p>
        )}
        <div className="wizard__actions">
          <button type="button" className="wizard__btn wizard__btn--primary" onClick={next}>
            Devam
          </button>
        </div>
      </section>
    )

  return (
    <section className="wizard__panel" aria-labelledby="wizard-photos">
      <Step n={2} title="Fotoğraflar" />
      <h2 id="wizard-photos" className="wizard__heading">
        Yazıda kullanılabilecek fotoğrafları seçin
      </h2>
      <p className="wizard__help">İsteğe bağlı. Seçtiklerinizden uygun olanları yapay zekâ yazıya ve kapağa yerleştirir; sonra tek tek onaylarsınız.</p>
      {photos.length === 0 ? (
        <p className="wizard__help">Onaylı fotoğraf yok. Fotoğrafsız da devam edebilirsiniz.</p>
      ) : (
        <>
          <p className="wizard__count" aria-live="polite">
            {draft.mediaIds.length} fotoğraf seçildi
          </p>
          <ul className="wizard__grid">
            {photos.map((p) => {
              const on = draft.mediaIds.includes(p.id)
              return (
                <li key={p.id}>
                  <label className={on ? 'wizard__photo wizard__photo--on' : 'wizard__photo'}>
                    <input type="checkbox" checked={on} disabled={!on && draft.mediaIds.length >= maxPhotos} onChange={() => toggle(p.id)} aria-label={p.alt || `Fotoğraf ${p.id}`} />
                    <img src={p.src} alt="" loading="lazy" />
                  </label>
                </li>
              )
            })}
          </ul>
        </>
      )}
      {error && (
        <p className="wizard__error" role="alert">
          {error}
        </p>
      )}
      <div className="wizard__actions">
        <button type="button" className="wizard__btn wizard__btn--primary" onClick={() => void start()} disabled={busy}>
          {busy ? 'Başlatılıyor…' : 'Yazıyı hazırla'}
        </button>
        <button type="button" className="wizard__btn" onClick={() => setStep(1)} disabled={busy}>
          Geri
        </button>
      </div>
    </section>
  )
}

function Preparing({ api, run }: { api: string; run: WizardRun }) {
  const router = useRouter()
  const [now, setNow] = useState(() => Date.parse(run.createdAt))
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000)
    const poll = setInterval(async () => {
      const res = await fetch(`${api}/ai/runs/${run.id}`, { credentials: 'include' }).catch(() => null)
      const body = res?.ok ? ((await res.json().catch(() => null)) as { status?: string } | null) : null
      // A refusal (signed out, 403, 404) will not change by polling: the server view says why (login or a failed run).
      if ((res && !res.ok) || body?.status === 'ready' || body?.status === 'failed') {
        clearInterval(poll)
        router.refresh()
      }
    }, POLL_MS)
    return () => {
      clearInterval(tick)
      clearInterval(poll)
    }
  }, [api, run.id, router])
  const share = progressShare(now - Date.parse(run.createdAt))
  return (
    <section className="wizard__panel" aria-labelledby="wizard-busy">
      <h2 id="wizard-busy" className="wizard__heading wizard__busy">
        <Sparkles aria-hidden size={24} strokeWidth={1.75} className="wizard__pulse" />
        Yazı hazırlanıyor… genelde 1 dakika sürer
      </h2>
      <div className="wizard__progress" aria-hidden>
        <span style={{ inlineSize: `${Math.round(share * 100)}%` }} />
      </div>
      <p className="wizard__help" role="status">
        Bu sırada başka işlere bakabilirsiniz. Hazır olunca «Hazırlananlar»da görünür.
      </p>
      {run.input?.topic && <p className="wizard__topic">Konu: {run.input.topic}</p>}
    </section>
  )
}

function Failed({ admin, run }: { admin: string; run: WizardRun }) {
  const router = useRouter()
  const restart = () => {
    const s = store()
    // Back to step 1 with what was asked, so nothing has to be typed again.
    if (s && run.input) writeDraft(s, { topic: run.input.topic, notes: run.input.notes.join('\n'), mediaIds: run.input.mediaIds })
    router.push(`${admin}/yeni-yazi`)
  }
  return (
    <section className="wizard__panel" aria-labelledby="wizard-failed">
      <h2 id="wizard-failed" className="wizard__heading wizard__failed">
        <TriangleAlert aria-hidden size={24} strokeWidth={1.75} />
        Hazırlanamadı
      </h2>
      <p className="wizard__error">{run.error}</p>
      <div className="wizard__actions">
        <button type="button" className="wizard__btn wizard__btn--primary" onClick={restart}>
          Yeniden başlat
        </button>
      </div>
    </section>
  )
}

function Review({ admin, api, locale, runId, guide }: { admin: string; api: string; locale: string; runId: number; guide: WizardGuideDraft }) {
  const [rejected, setRejected] = useState<ReadonlySet<number>>(new Set())
  const [coverOn, setCoverOn] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [saved, setSaved] = useState(false)
  const body = useMemo(() => withoutPhotos(guide.body as never, rejected) as SerializedEditorState | null, [guide.body, rejected])
  const form = `${admin}/collections/guides/${guide.id}`

  const toggle = (id: number) =>
    setRejected((r) => {
      const n = new Set(r)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  const save = async () => {
    setBusy(true)
    setError(undefined)
    const r = await post(`${api}/ai/runs/${runId}/save`, { rejectedPhotoIds: [...rejected], rejectCover: !coverOn })
    setBusy(false)
    if (!r.ok) return setError(r.error)
    setSaved(true)
  }

  if (saved)
    return (
      <section className="wizard__panel" aria-labelledby="wizard-saved">
        <h2 id="wizard-saved" className="wizard__heading wizard__saved">
          <FilePen aria-hidden size={24} strokeWidth={1.75} />
          Taslak kaydedildi — sitede görünmüyor
        </h2>
        <p className="wizard__help">Yayınlamak için formda açın ve «Yayınla: {locale.toUpperCase()}» düğmesine dokunun. Yayından önce bir kez daha sorulur.</p>
        <div className="wizard__actions">
          <Link className="wizard__btn wizard__btn--primary" href={form} prefetch={false}>
            Formda aç
          </Link>
          <Link className="wizard__btn" href={`${admin}/yeni-yazi`} prefetch={false}>
            Yeni yazı
          </Link>
        </div>
      </section>
    )

  const choices = [...(guide.cover ? [{ key: 'cover', photo: guide.cover, label: 'Kapak fotoğrafı', on: coverOn, flip: () => setCoverOn((v) => !v) }] : []), ...guide.photos.map((p) => ({ key: `p${p.id}`, photo: p, label: 'Yazının içinde', on: !rejected.has(p.id), flip: () => toggle(p.id) }))]

  return (
    <section className="wizard__panel" aria-labelledby="wizard-review">
      <Step n={3} title="Kontrol edin" />
      <h2 id="wizard-review" className="wizard__heading">
        Yazı hazır. Okuyun, fotoğrafları onaylayın, taslağı kaydedin.
      </h2>
      {guide.flags.length > 0 && (
        <div className="wizard__note wizard__note--warn" role="note">
          <TriangleAlert aria-hidden size={24} strokeWidth={1.75} />
          <p>
            Şu ifadeler notlarınızda yoktu, doğru olduklarından emin olun ya da formda silin: <strong>{guide.flags.join(', ')}</strong>
          </p>
        </div>
      )}
      {guide.cost && <p className="wizard__help">{guide.cost}</p>}

      {choices.length > 0 && (
        <fieldset className="wizard__choices">
          <legend className="wizard__label">Önerilen fotoğraflar (işaretli olanlar kalır)</legend>
          <ul className="wizard__grid">
            {choices.map((c) => (
              <li key={c.key}>
                <label className={c.on ? 'wizard__photo wizard__photo--on' : 'wizard__photo'}>
                  <input type="checkbox" checked={c.on} onChange={c.flip} aria-label={`${c.label}: ${c.photo.alt || `fotoğraf ${c.photo.id}`}`} />
                  {c.photo.src && <img src={c.photo.src} alt="" loading="lazy" />}
                  <span className="wizard__photo-label">{c.label}</span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
      )}

      <article className="wizard__preview" aria-label="Önizleme: yazı sitede böyle görünecek">
        <h1>{guide.title}</h1>
        {guide.excerpt && <p className="wizard__excerpt">{guide.excerpt}</p>}
        {coverOn && guide.cover && <Picture media={guide.cover.media as MediaLike} sizes="(min-width: 768px) 48rem, 100vw" className="wizard__cover" />}
        {body && <GuideBody data={body} locale={locale} idOf={noIds} tableLabel="Tablo" publishedHrefs={noHrefs} />}
        {guide.faq.length > 0 && (
          <section aria-labelledby="wizard-faq">
            <h2 id="wizard-faq">Sık sorulan sorular</h2>
            {guide.faq.map((f, i) => (
              <details key={i} className="wizard__faq">
                <summary>{f.q}</summary>
                <p>{f.a}</p>
              </details>
            ))}
          </section>
        )}
      </article>

      {error && (
        <p className="wizard__error" role="alert">
          {error}
        </p>
      )}
      <div className="wizard__actions wizard__actions--sticky">
        <button type="button" className="wizard__btn wizard__btn--primary" onClick={() => void save()} disabled={busy}>
          {busy ? 'Kaydediliyor…' : 'Taslağı kaydet'}
        </button>
        <Link className="wizard__btn" href={form} prefetch={false}>
          Formda aç
        </Link>
      </div>
    </section>
  )
}
