'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'

import { progressShare } from './wizard'

const NOTES_KEY = 'kp-kategori-metni-notes'
const OFFLINE = 'Sunucuya ulaşılamadı. İnternet bağlantınızı kontrol edip yeniden deneyin.'

// Wizard input survives a closed tab (PLAN §15 UI); storage may be off (private window), so every access is guarded.
const readNotes = () => {
  try {
    return localStorage.getItem(NOTES_KEY) ?? ''
  } catch {
    return ''
  }
}
const writeNotes = (v: string) => {
  try {
    if (v) localStorage.setItem(NOTES_KEY, v)
    else localStorage.removeItem(NOTES_KEY)
  } catch {
    /* storage off: the notes just are not kept */
  }
}

const postJson = (url: string, body: unknown) =>
  fetch(url, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

const errorOf = async (res: Response) => ((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? OFFLINE

/** Step 1 (#302): the category and optional notes; starts the run and moves to `?run=<id>`. */
export function StartForm({ categories, initialCategory, self }: { categories: { id: number; name: string }[]; initialCategory?: number; self: string }) {
  const router = useRouter()
  const [categoryId, setCategoryId] = useState(initialCategory && categories.some((c) => c.id === initialCategory) ? String(initialCategory) : '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  // Uncontrolled: the saved notes arrive after hydration, so server and client render the same empty box first.
  const notes = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (notes.current) notes.current.value = readNotes()
  }, [])

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!categoryId) return setError('Bir kategori seçin.')
    setBusy(true)
    setError('')
    try {
      const res = await postJson('/api/ai/runs', { kind: 'draftCategory', categoryId: Number(categoryId), notes: notes.current?.value ?? '' })
      if (!res.ok) throw new Error(await errorOf(res))
      const { id } = (await res.json()) as { id: number }
      router.push(`${self}?run=${id}`)
    } catch (err) {
      setError(err instanceof TypeError ? OFFLINE : (err as Error).message)
      setBusy(false)
    }
  }

  return (
    <form className="wizard__panel" onSubmit={submit} noValidate>
      <label className="wizard__label" htmlFor="kategori-select">
        Kategori
      </label>
      <div className="wizard__field">
        <select id="kategori-select" className="wizard__input" value={categoryId} onChange={(e) => setCategoryId(e.target.value)} required>
          <option value="">Seçin</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </div>
      <label className="wizard__label" htmlFor="kategori-notes">
        Notlar (isteğe bağlı)
      </label>
      <div className="wizard__field">
        <textarea id="kategori-notes" className="wizard__input wizard__textarea" rows={6} ref={notes} onChange={(e) => writeNotes(e.target.value)} aria-describedby="kategori-notes-help" />
      </div>
      <p id="kategori-notes-help" className="wizard__help">
        Örnek: «İroko ve thermowood kullanıyoruz, montajı kendi ekibimiz yapıyor, bakım soruları olsun». Her satıra bir not.
      </p>
      {error && (
        <p className="wizard__error" role="alert">
          {error}
        </p>
      )}
      <div className="wizard__actions">
        <button type="submit" className="wizard__btn wizard__btn--primary" disabled={busy}>
          {busy ? 'Başlatılıyor…' : 'Metni hazırla'}
        </button>
      </div>
    </form>
  )
}

const POLL_MS = 4000

/**
 * Step 2 (#302): polls GET /api/ai/runs/:id and re-renders the page once the run leaves "preparing". The line grows
 * with elapsed time (#297's progressShare) and never claims a percentage (surface brief §4).
 */
export function RunWatcher({ id, startedAt }: { id: number; startedAt: string }) {
  const router = useRouter()
  const [elapsed, setElapsed] = useState(0)
  useEffect(() => {
    const t0 = Date.parse(startedAt)
    const tick = async () => {
      setElapsed(Date.now() - t0)
      const res = await fetch(`/api/ai/runs/${id}`, { credentials: 'include' }).catch(() => null)
      const status = res?.ok ? ((await res.json()) as { status?: string }).status : undefined
      if (status === 'ready' || status === 'failed') router.refresh()
    }
    const timer = setInterval(tick, POLL_MS)
    void tick()
    return () => clearInterval(timer)
  }, [id, startedAt, router])
  const share = progressShare(elapsed)
  return (
    <div className="wizard__progress" aria-hidden>
      <span style={{ inlineSize: `${Math.round(share * 100)}%` }} />
    </div>
  )
}

/** Step 3 (#302): "Taslağı kaydet" writes the text as a Turkish draft of the category; no publish here (karar 91). */
export function SaveDraft({ id }: { id: number }) {
  const router = useRouter()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function save() {
    setBusy(true)
    setError('')
    try {
      const res = await postJson(`/api/ai/runs/${id}/save`, {})
      if (!res.ok) throw new Error(await errorOf(res))
      // Kept until now so "Baştan başla" / "Baştan yaz" reopen with the same notes.
      writeNotes('')
      router.refresh()
    } catch (err) {
      setError(err instanceof TypeError ? OFFLINE : (err as Error).message)
      setBusy(false)
    }
  }
  return (
    <>
      {error && (
        <p className="wizard__error" role="alert">
          {error}
        </p>
      )}
      <button type="button" className="wizard__btn wizard__btn--primary" onClick={save} disabled={busy}>
        {busy ? 'Kaydediliyor…' : 'Taslağı kaydet'}
      </button>
    </>
  )
}
