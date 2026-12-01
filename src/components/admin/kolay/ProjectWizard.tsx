'use client'

import type { SerializedEditorState } from '@payloadcms/richtext-lexical/lexical'
import { RichText } from '@payloadcms/richtext-lexical/react'
import { ArrowDown, ArrowUp, CircleAlert, FilePen, Sparkles, TriangleAlert } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useId, useState, useSyncExternalStore } from 'react'

import { MAX_NOTES_CHARS } from '@/ai/draft/draft'
import type { ProjectRunInput } from '@/ai/project/project'
import { FACT_KEYS, type FactKey, type FactQuestion } from '@/ai/project/sourceMatch'
import { siteConverters } from '@/components/richtext/converters'
import { Picture } from '@/components/ui/Picture'
import { tagGroups } from '@/lib/media/galeri'
import type { MediaLike } from '@/lib/media/image'
import type { TagRef } from '@/lib/media/taxonomy'
import { projectFacts } from '@/lib/projects/facts'
import { NewTagCard } from '../NewTagCard'
import type { BudgetLine } from './home'
import { answerOf, factsBody, moveItem, readProjectDraft, writeProjectDraft, type FactForm, type ProjectDraftInput } from './projectWizard'
import { VoiceInputButton } from './VoiceInputButton'
import { progressShare } from './wizard'
import '../galeri.css'
import './wizard.css'
import './projectWizard.css'

export type ProjectPhoto = { id: number; src: string; alt: string; pending: boolean }
export type ProjectDraft = {
  id: number
  title: string
  story: unknown
  cover: number | null
  gallery: (ProjectPhoto & { media: unknown })[]
  tags: number[]
  form: FactForm
  sources: Partial<Record<FactKey, string>>
  questions: FactQuestion[]
  missing: FactKey[]
  cost: string | null
}
export type ProjectRun = { id: number; status: string; error: string | null; input: ProjectRunInput | null; createdAt: string; project?: ProjectDraft }

const store = () => {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null // the accessor itself can throw when site data is blocked
  }
}
const noop = () => () => {}
const POLL_MS = 3000
const NETWORK = 'Sunucuya ulaşılamadı. İnternet bağlantınızı kontrol edip yeniden deneyin.'

/** JSON fetch for NewTagCard and the approve call: throws the server's Turkish message. */
async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, { credentials: 'include', ...init })
  } catch {
    throw new Error(NETWORK)
  }
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body?.errors?.[0]?.message || body?.error || body?.message || 'İşlem tamamlanamadı. Tekrar deneyin.')
  return body as T
}
const post = (url: string, body: unknown) =>
  fetchJson<{ id?: number }>(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(
    (r) => ({ ok: true as const, id: r.id }),
    (e: Error) => ({ ok: false as const, error: e.message }),
  )

const LABEL: Record<FactKey, string> = { city: 'İl', district: 'İlçe', year: 'Yıl', area: 'Alan / uzunluk', wood: 'Ahşap türü' }
const MISSING_Q: Record<FactKey, string> = {
  city: 'Hangi ilde?',
  district: 'Hangi ilçede?',
  year: 'Hangi yıl yapıldı?',
  area: 'Ne kadar alan ya da uzunluk?',
  wood: 'Hangi ahşap kullanıldı?',
}
const UNITS: [FactForm['areaUnit'], string][] = [
  ['m2', 'm²'],
  ['m', 'metre'],
  ['piece', 'adet'],
]
const CLEAR: Record<FactKey, Partial<FactForm>> = {
  city: { city: '' },
  district: { district: '' },
  year: { year: '' },
  area: { areaValue: '', areaUnit: '' },
  wood: { wood: '' },
}
const filled = (f: FactForm, k: FactKey) => Boolean(k === 'area' ? f.areaValue.trim() : k === 'wood' ? f.wood : f[k].trim())

function Step({ n, title }: { n: number; title: string }) {
  return (
    <p className="wizard__step">
      Adım {n} / 3 · {title}
    </p>
  )
}
function ErrorLine({ error }: { error?: string }) {
  return error ? (
    <p className="wizard__error" role="alert">
      {error}
    </p>
  ) : null
}

/**
 * #301, karar 75/91: Fotoğraflardan proje. Anlatın (photos + narration, mic) → preparing (the run's job, polled) →
 * Birkaç soru (künye with no source, each "Bilmiyorum / atla") → Kontrol edin (künye with its source, order, cover,
 * tags, unapproved photos approved on one panel, the preview) → "Taslağı kaydet". No publish button here (karar 91).
 */
export function ProjectWizard(props: {
  admin: string
  api: string
  locale: string
  photos: ProjectPhoto[]
  picked: number[]
  maxPhotos: number
  tags: TagRef[]
  aiEnabled: boolean
  run: ProjectRun | null
  budget: BudgetLine | null
}) {
  const { run, budget } = props
  return (
    <main className="wizard">
      <h1 className="wizard__title">Fotoğraflardan proje</h1>
      {budget && (
        <p className={`wizard__note wizard__note--${budget.tone}`}>
          <CircleAlert aria-hidden size={24} strokeWidth={1.75} />
          {budget.text}
        </p>
      )}
      {!run ? (
        <Ask {...props} />
      ) : run.status === 'queued' || run.status === 'running' ? (
        <Preparing api={props.api} run={run} />
      ) : run.status === 'ready' && run.project ? (
        <Check admin={props.admin} api={props.api} locale={props.locale} runId={run.id} project={run.project} tags={props.tags} aiEnabled={props.aiEnabled} />
      ) : (
        <Failed admin={props.admin} run={run} />
      )}
    </main>
  )
}

function Ask(props: { admin: string; api: string; photos: ProjectPhoto[]; picked: number[]; maxPhotos: number }) {
  // The saved input lives in the browser only: the form renders after hydration, starting from it.
  const hydrated = useSyncExternalStore(noop, () => true, () => false)
  return hydrated ? <AskForm {...props} /> : null
}

function AskForm({ admin, api, photos, picked, maxPhotos }: { admin: string; api: string; photos: ProjectPhoto[]; picked: number[]; maxPhotos: number }) {
  const router = useRouter()
  const [draft, setDraft] = useState<ProjectDraftInput>(() => {
    const saved = (() => {
      const s = store()
      return s ? readProjectDraft(s) : { narration: '', mediaIds: [] }
    })()
    // Photos picked in Fotoğraflar win over an older saved pick; a saved id no longer on screen is dropped.
    const ids = picked.length ? picked : saved.mediaIds.filter((id) => photos.some((p) => p.id === id))
    return { narration: saved.narration, mediaIds: ids }
  })
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const s = store()
    if (s) writeProjectDraft(s, draft)
  }, [draft])

  const toggle = (id: number) => setDraft((d) => ({ ...d, mediaIds: d.mediaIds.includes(id) ? d.mediaIds.filter((x) => x !== id) : [...d.mediaIds, id] }))
  const start = async () => {
    if (!draft.mediaIds.length) return setError('Projeye en az bir fotoğraf seçin.')
    if (!draft.narration.trim()) return setError('İşi birkaç cümleyle anlatın.')
    setBusy(true)
    setError(undefined)
    const r = await post(`${api}/ai/runs`, { kind: 'draftProject', narration: draft.narration, mediaIds: draft.mediaIds })
    if (!r.ok) {
      setBusy(false)
      return setError(r.error)
    }
    const s = store()
    if (s) writeProjectDraft(s, { narration: '', mediaIds: [] })
    router.push(`${admin}/yeni-proje?run=${r.id}`)
  }

  return (
    <section className="wizard__panel" aria-labelledby="pwiz-ask">
      <Step n={1} title="Anlatın" />
      <h2 id="pwiz-ask" className="wizard__heading">
        Bu işi kısaca anlatın
      </h2>
      <label className="wizard__label" htmlFor="pwiz-narration">
        Anlatım
      </label>
      <div className="wizard__field">
        <textarea
          id="pwiz-narration"
          className="wizard__input wizard__textarea"
          rows={5}
          value={draft.narration}
          maxLength={MAX_NOTES_CHARS}
          onChange={(e) => setDraft((d) => ({ ...d, narration: e.target.value }))}
          aria-describedby="pwiz-narration-help"
        />
        <VoiceInputButton value={draft.narration} onChange={(narration) => setDraft((d) => ({ ...d, narration: narration.slice(0, MAX_NOTES_CHARS) }))} />
      </div>
      <p id="pwiz-narration-help" className="wizard__help">
        Örnek: «Beykoz’da 2021’de 40 m² iroko deck yaptık, havuz kenarı.» Yer, yıl, ölçü ve ahşap türünü söylerseniz künyeye yazılır. Söylemediğiniz bilgi uydurulmaz, size sorulur.
      </p>

      <fieldset className="wizard__choices">
        <legend className="wizard__label">Projenin fotoğrafları</legend>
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
                  {p.pending && <span className="wizard__photo-label">Onay bekliyor</span>}
                </label>
              </li>
            )
          })}
        </ul>
      </fieldset>
      <ErrorLine error={error} />
      <div className="wizard__actions">
        <button type="button" className="wizard__btn wizard__btn--primary" onClick={() => void start()} disabled={busy}>
          {busy ? 'Başlatılıyor…' : 'Projeyi hazırla'}
        </button>
      </div>
    </section>
  )
}

function Preparing({ api, run }: { api: string; run: ProjectRun }) {
  const router = useRouter()
  const [now, setNow] = useState(() => Date.parse(run.createdAt))
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000)
    const poll = setInterval(async () => {
      const res = await fetch(`${api}/ai/runs/${run.id}`, { credentials: 'include' }).catch(() => null)
      const body = res?.ok ? ((await res.json().catch(() => null)) as { status?: string } | null) : null
      // A refusal (signed out, 403, 404) will not change by polling: the server view says why.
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
    <section className="wizard__panel" aria-labelledby="pwiz-busy">
      <h2 id="pwiz-busy" className="wizard__heading wizard__busy">
        <Sparkles aria-hidden size={24} strokeWidth={1.75} className="wizard__pulse" />
        Proje hazırlanıyor… genelde 1 dakika sürer
      </h2>
      <div className="wizard__progress" aria-hidden>
        <span style={{ inlineSize: `${Math.round(share * 100)}%` }} />
      </div>
      <p className="wizard__help" role="status">
        Bu sırada başka işlere bakabilirsiniz. Hazır olunca «Hazırlananlar»da görünür.
      </p>
    </section>
  )
}

function Failed({ admin, run }: { admin: string; run: ProjectRun }) {
  const router = useRouter()
  const restart = () => {
    const s = store()
    // Back to step 1 with what was given, so nothing has to be typed again.
    if (s && run.input) writeProjectDraft(s, { narration: run.input.narration, mediaIds: run.input.mediaIds })
    router.push(`${admin}/yeni-proje`)
  }
  return (
    <section className="wizard__panel" aria-labelledby="pwiz-failed">
      <h2 id="pwiz-failed" className="wizard__heading wizard__failed">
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

/** One künye field's input(s); `id` labels the first control. */
function FactInput({ field, form, set, woods, id, label }: { field: FactKey; form: FactForm; set: (p: Partial<FactForm>) => void; woods: TagRef[]; id: string; label?: string }) {
  if (field === 'area')
    return (
      <div className="wizard__field">
        <input id={id} className="wizard__input" inputMode="decimal" aria-label={label} value={form.areaValue} onChange={(e) => set({ areaValue: e.target.value })} />
        <select className="wizard__input pwiz__unit" aria-label="Birim" value={form.areaUnit} onChange={(e) => set({ areaUnit: e.target.value as FactForm['areaUnit'] })}>
          <option value="">Birim</option>
          {UNITS.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </div>
    )
  if (field === 'wood')
    return (
      <select id={id} className="wizard__input" aria-label={label} value={form.wood} onChange={(e) => set({ wood: e.target.value })}>
        <option value="">Seçilmedi</option>
        {woods.map((t) => (
          <option key={t.id} value={String(t.id)}>
            {t.name}
          </option>
        ))}
      </select>
    )
  return (
    <input
      id={id}
      className="wizard__input"
      aria-label={label}
      inputMode={field === 'year' ? 'numeric' : undefined}
      maxLength={field === 'year' ? 4 : 60}
      value={form[field]}
      onChange={(e) => set({ [field]: e.target.value })}
    />
  )
}

function Check({ admin, api, locale, runId, project, tags, aiEnabled }: { admin: string; api: string; locale: string; runId: number; project: ProjectDraft; tags: TagRef[]; aiEnabled: boolean }) {
  const uid = useId()
  const asks = [
    ...project.questions.map((q) => ({ field: q.field, text: q.text, suggested: q.suggested as string | null })),
    ...project.missing.map((field) => ({ field, text: MISSING_Q[field], suggested: null })),
  ]
  const [step, setStep] = useState<2 | 3>(asks.length ? 2 : 3)
  const [form, setForm] = useState<FactForm>(project.form)
  const [skipped, setSkipped] = useState<ReadonlySet<FactKey>>(new Set())
  const [order, setOrder] = useState(project.gallery.map((p) => p.id))
  const [removed, setRemoved] = useState<ReadonlySet<number>>(new Set())
  const [cover, setCover] = useState<number | null>(project.cover ?? project.gallery[0]?.id ?? null)
  const [tagList, setTagList] = useState(tags)
  const [tagIds, setTagIds] = useState(project.tags)
  const [newTag, setNewTag] = useState(false)
  const [pending, setPending] = useState<ReadonlySet<number>>(new Set(project.gallery.filter((p) => p.pending).map((p) => p.id)))
  const [approveNote, setApproveNote] = useState<{ text: string; problems: string[] } | null>(null)
  const [busy, setBusy] = useState<'save' | 'approve' | null>(null)
  const [error, setError] = useState<string>()
  const [saved, setSaved] = useState(false)

  const woods = tagList.filter((t) => t.axis === 'wood')
  const byId = new Map(project.gallery.map((p) => [p.id, p]))
  const kept = order.filter((id) => !removed.has(id))
  const coverId = cover !== null && kept.includes(cover) ? cover : (kept[0] ?? null)
  const waiting = kept.filter((id) => pending.has(id))
  const form_ = `${admin}/collections/projects/${project.id}`
  const set = (field: FactKey) => (p: Partial<FactForm>) => {
    setForm((f) => ({ ...f, ...p }))
    setSkipped((s) => new Set([...s].filter((k) => k !== field)))
  }

  const approve = async () => {
    setBusy('approve')
    setApproveNote(null)
    try {
      const r = await fetchJson<{ done: number[]; skipped: { id: number; reason: string }[]; failed: { id: number; message: string }[] }>(`${api}/media/bulk`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'approve', ids: waiting }),
      })
      setPending((p) => new Set([...p].filter((id) => !r.done.includes(id))))
      const name = (id: number) => byId.get(id)?.alt || `Fotoğraf ${id}`
      const problems = [...r.skipped.map((s) => `${name(s.id)}: ${s.reason}`), ...r.failed.map((f) => `${name(f.id)}: ${f.message}`)]
      setApproveNote({ text: `${r.done.length} fotoğraf onaylandı.${problems.length ? ` ${problems.length} fotoğraf onaylanamadı:` : ''}`, problems })
    } catch (e) {
      setApproveNote({ text: (e as Error).message, problems: [] })
    }
    setBusy(null)
  }

  const save = async () => {
    if (form.areaValue.trim() && !form.areaUnit) return setError('Alan için birim seçin (m², metre ya da adet).')
    if (!kept.length) return setError('Projede en az bir fotoğraf kalmalı.')
    setBusy('save')
    setError(undefined)
    const r = await post(`${api}/ai/runs/${runId}/save`, { facts: factsBody(form), gallery: kept, cover: coverId, tags: tagIds })
    setBusy(null)
    if (!r.ok) return setError(r.error)
    setSaved(true)
  }

  if (saved)
    return (
      <section className="wizard__panel" aria-labelledby="pwiz-saved">
        <h2 id="pwiz-saved" className="wizard__heading wizard__saved">
          <FilePen aria-hidden size={24} strokeWidth={1.75} />
          Taslak kaydedildi — sitede görünmüyor
        </h2>
        <p className="wizard__help">Yayınlamak için formda açın ve «Yayınla: {locale.toUpperCase()}» düğmesine dokunun. Yayından önce bir kez daha sorulur.</p>
        <div className="wizard__actions">
          <Link className="wizard__btn wizard__btn--primary" href={form_} prefetch={false}>
            Formda aç
          </Link>
          <Link className="wizard__btn" href={`${admin}/yeni-proje`} prefetch={false}>
            Yeni proje
          </Link>
        </div>
      </section>
    )

  if (step === 2)
    return (
      <section className="wizard__panel pwiz" aria-labelledby="pwiz-asks">
        <Step n={2} title="Birkaç soru" />
        <h2 id="pwiz-asks" className="wizard__heading">
          Anlatımda bulamadığımız birkaç bilgi
        </h2>
        <p className="wizard__help">Bilmediğinizi atlayın; boş kalır, sitede görünmez.</p>
        {asks.map((a) => {
          const yes = a.suggested ? answerOf(a.field, a.suggested, woods) : undefined
          const skip = skipped.has(a.field)
          return (
            <fieldset key={a.field} className="pwiz__ask" data-field={a.field}>
              <legend className="wizard__label">{a.text}</legend>
              <FactInput field={a.field} form={form} set={set(a.field)} woods={woods} id={`${uid}-q-${a.field}`} label={LABEL[a.field]} />
              <div className="wizard__actions">
                {yes && (
                  <button type="button" className="wizard__btn" onClick={() => set(a.field)(yes)}>
                    Evet, «{a.suggested}»
                  </button>
                )}
                <button
                  type="button"
                  className="wizard__btn"
                  aria-pressed={skip}
                  onClick={() => {
                    setForm((f) => ({ ...f, ...CLEAR[a.field] }))
                    setSkipped((s) => new Set([...s, a.field]))
                  }}
                >
                  {skip ? 'Atlandı' : 'Bilmiyorum / atla'}
                </button>
              </div>
            </fieldset>
          )
        })}
        <div className="wizard__actions">
          <button type="button" className="wizard__btn wizard__btn--primary" onClick={() => setStep(3)}>
            Devam
          </button>
        </div>
      </section>
    )

  const facts = projectFacts(
    {
      district: form.district,
      city: form.city,
      year: Number(form.year) || undefined,
      areaValue: factsBody(form).areaValue ?? undefined,
      areaUnit: form.areaUnit || undefined,
      woodSpecies: woods.filter((t) => String(t.id) === form.wood),
    } as Parameters<typeof projectFacts>[0],
    locale,
    { m2: 'm²', m: 'metre', piece: 'adet' },
  )
  const FACT_LABEL: Record<string, string> = { location: 'Yer', year: 'Yıl', area: 'Alan', wood: 'Ahşap türü', duration: 'Süre', finish: 'Renk / cila' }
  const coverMedia = coverId !== null ? byId.get(coverId)?.media : undefined

  return (
    <section className="wizard__panel pwiz" aria-labelledby="pwiz-check">
      <Step n={3} title="Kontrol edin" />
      <h2 id="pwiz-check" className="wizard__heading">
        Proje hazır. Künyeyi ve fotoğrafları kontrol edin, taslağı kaydedin.
      </h2>
      {project.cost && <p className="wizard__help">{project.cost}</p>}

      <fieldset className="wizard__choices">
        <legend className="wizard__label">Künye</legend>
        {FACT_KEYS.map((k) => (
          <div key={k} className="pwiz__fact">
            <label className="wizard__label" htmlFor={`${uid}-f-${k}`}>
              {LABEL[k]}
            </label>
            <FactInput field={k} form={form} set={set(k)} woods={woods} id={`${uid}-f-${k}`} />
            <p className="wizard__help">
              {project.sources[k] ? `Anlatımda: «${project.sources[k]}»` : filled(form, k) ? 'Sizin cevabınız' : 'Boş — sitede görünmez'}
            </p>
          </div>
        ))}
      </fieldset>

      <fieldset className="wizard__choices">
        <legend className="wizard__label">Fotoğraflar (sıra sitedeki sıradır)</legend>
        <ol className="pwiz__photos">
          {order.map((id, i) => {
            const p = byId.get(id)!
            const out = removed.has(id)
            const name = p.alt || `fotoğraf ${id}`
            return (
              <li key={id} className="pwiz__photo" data-out={out || undefined}>
                {p.src && <img src={p.src} alt="" loading="lazy" />}
                <div className="pwiz__photo-body">
                  {pending.has(id) && !out && <span className="galeri__badge galeri__badge--inline" data-tone="wait">Onay bekliyor</span>}
                  <label className="galeri-sheet__choice">
                    <input type="radio" name={`${uid}-cover`} checked={coverId === id} disabled={out} onChange={() => setCover(id)} />
                    Kapak
                  </label>
                  <label className="galeri-sheet__choice">
                    <input
                      type="checkbox"
                      checked={!out}
                      onChange={() => setRemoved((r) => (r.has(id) ? new Set([...r].filter((x) => x !== id)) : new Set([...r, id])))}
                    />
                    Projede
                  </label>
                  <div className="pwiz__move">
                    <button type="button" className="wizard__btn" aria-label={`Yukarı taşı: ${name}`} disabled={i === 0} onClick={() => setOrder((o) => moveItem(o, i, -1))}>
                      <ArrowUp aria-hidden size={24} />
                    </button>
                    <button type="button" className="wizard__btn" aria-label={`Aşağı taşı: ${name}`} disabled={i === order.length - 1} onClick={() => setOrder((o) => moveItem(o, i, 1))}>
                      <ArrowDown aria-hidden size={24} />
                    </button>
                  </div>
                </div>
              </li>
            )
          })}
        </ol>
        {waiting.length > 0 && (
          <div className="wizard__note wizard__note--warn" role="note">
            <TriangleAlert aria-hidden size={24} strokeWidth={1.75} />
            <div>
              <p>{waiting.length} fotoğraf onay bekliyor. Onaylanmadan sitede görünmez.</p>
              <button type="button" className="wizard__btn wizard__btn--primary" disabled={busy !== null} onClick={() => void approve()}>
                {busy === 'approve' ? 'Onaylanıyor…' : `Bunları onayla (${waiting.length})`}
              </button>
            </div>
          </div>
        )}
        <div role="status">
          {approveNote && (
            <>
              <p className="wizard__help">{approveNote.text}</p>
              {approveNote.problems.length > 0 && (
                <ul className="wizard__help">
                  {approveNote.problems.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      </fieldset>

      <fieldset className="wizard__choices galeri-sheet__group">
        <legend>Etiketler</legend>
        {tagGroups(tagList).map((g) => (
          <fieldset key={g.axis} className="galeri-sheet__tags">
            <legend>{g.label}</legend>
            {g.tags.map((t) => (
              <label key={t.id} className="galeri-sheet__choice">
                <input type="checkbox" checked={tagIds.includes(t.id)} onChange={(e) => setTagIds((ids) => (e.target.checked ? [...ids, t.id] : ids.filter((x) => x !== t.id)))} />
                {t.name}
              </label>
            ))}
          </fieldset>
        ))}
        {newTag ? (
          <NewTagCard
            api={fetchJson}
            tags={tagList}
            aiEnabled={aiEnabled}
            onCreated={(tag) => {
              setTagList((l) => (l.some((t) => t.id === tag.id) ? l : [...l, tag]))
              setTagIds((ids) => (ids.includes(tag.id) ? ids : [...ids, tag.id]))
              setNewTag(false)
            }}
            onCancel={() => setNewTag(false)}
          />
        ) : (
          <button type="button" className="galeri__btn galeri-newtag__open" onClick={() => setNewTag(true)}>
            + Yeni etiket
          </button>
        )}
      </fieldset>

      <article className="wizard__preview" aria-label="Önizleme: proje sitede böyle görünecek">
        <h1>{project.title}</h1>
        {coverMedia ? <Picture media={coverMedia as MediaLike} sizes="(min-width: 768px) 48rem, 100vw" className="wizard__cover" /> : null}
        {facts.length > 0 && (
          <dl className="pwiz__facts">
            {facts.map((f) => (
              <div key={f.key}>
                <dt>{FACT_LABEL[f.key]}</dt>
                <dd>{Array.isArray(f.value) ? f.value.join(', ') : f.value}</dd>
              </div>
            ))}
          </dl>
        )}
        {project.story ? <RichText data={project.story as SerializedEditorState} converters={siteConverters(locale)} disableContainer /> : null}
        {kept
          .filter((id) => id !== coverId)
          .map((id) => (
            <Picture key={id} media={byId.get(id)!.media as MediaLike} sizes="(min-width: 768px) 48rem, 100vw" />
          ))}
      </article>

      <ErrorLine error={error} />
      <div className="wizard__actions wizard__actions--sticky">
        <button type="button" className="wizard__btn wizard__btn--primary" onClick={() => void save()} disabled={busy !== null}>
          {busy === 'save' ? 'Kaydediliyor…' : 'Taslağı kaydet'}
        </button>
        {asks.length > 0 && (
          <button type="button" className="wizard__btn" onClick={() => setStep(2)} disabled={busy !== null}>
            Geri
          </button>
        )}
        <Link className="wizard__btn" href={form_} prefetch={false}>
          Formda aç
        </Link>
      </div>
    </section>
  )
}
