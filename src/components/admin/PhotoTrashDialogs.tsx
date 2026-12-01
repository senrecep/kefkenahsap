'use client'

import { useEffect, useId, useRef, useState, type ReactNode } from 'react'

import { mediaWhere, PAGE_SIZE, whereParams, whereUsedLines } from '@/lib/media/galeri'
import type { MediaUse } from '@/lib/media/whereUsed'

export type TrashPhoto = { id: number; name: string; thumb: string }
type Api = <T>(path: string, init?: RequestInit) => Promise<T>
type Usage = { uses: MediaUse[]; hero: boolean }
type Candidate = {
  id: number
  title?: string | null
  filename?: string | null
  url?: string | null
  sizes?: { w320?: { url?: string | null } | null } | null
}

/**
 * A native modal `<dialog>`: focus trap, Escape and backdrop for free, as the #273 "Ekle" sheet. Payload's
 * ConfirmationModal cannot disable its confirm button, which the hero pick needs (#286).
 */
export function Dialog({
  heading,
  busy,
  onClose,
  children,
  className = 'galeri-dialog',
}: {
  heading: string
  /** #289: the edit panel reuses this dialog as a side / bottom sheet. */
  className?: string
  /** While the action runs, Escape does nothing: closing would not stop it (#286 review). */
  busy: boolean
  onClose: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useEffect(() => {
    const d = ref.current
    if (d && !d.open) d.showModal()
    return () => d?.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className={className}
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) onClose()
      }}
    >
      <h2 id={id} className="galeri-dialog__heading">
        {heading}
      </h2>
      {children}
    </dialog>
  )
}

/**
 * #286: "Sil" on a card or the bulk bar. Lists where each photo is used (decision 70) and moves them to the trash on
 * "Evet, çöpe at". A homepage hero photo needs a new one first (replace-hero publishes only the hero, decision 91); with
 * no pick the button stays disabled. Two or more hero photos at once are left out: each is swapped on its own card.
 */
export function DeleteDialog({
  api,
  photos,
  onTrash,
  onClose,
}: {
  api: Api
  photos: TrashPhoto[]
  onTrash: (ids: number[]) => Promise<void>
  onClose: () => void
}) {
  const [usage, setUsage] = useState<Record<number, Usage> | null>(null)
  const [candidates, setCandidates] = useState<Candidate[] | null>(null)
  const [pick, setPick] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [working, setWorking] = useState(false)
  const single = photos.length === 1

  useEffect(() => {
    let live = true
    void (async () => {
      const out: Record<number, Usage> = {}
      // shortcut: one where-used read per photo, one after another (each reads every page twice); fine for a page of
      // photos, move to one bulk where-used request if editors start deleting hundreds at once.
      for (const p of photos) {
        try {
          out[p.id] = await api<Usage>(`/api/media/${p.id}/where-used`)
        } catch {
          // The trash still refuses a hero photo on the server (keepHeroPhoto); the list is information only.
          if (live)
            setError(
              'Kullanıldığı yerler okunamadı. Yine de çöpe atabilirsiniz; 7 gün içinde geri alınabilir.',
            )
        }
      }
      if (live) setUsage(out)
    })()
    return () => {
      live = false
    }
  }, [api, photos])

  const heroes = usage ? photos.filter((p) => usage[p.id]?.hero) : []
  const hero = heroes.length === 1 ? heroes[0]! : null
  const heroId = hero?.id

  useEffect(() => {
    if (heroId === undefined) return
    let live = true
    const where = {
      and: [
        mediaWhere({ filter: 'approved' }),
        { id: { not_in: photos.map((p) => p.id).join(',') } },
      ],
    }
    // shortcut: the newest PAGE_SIZE approved photos only; add a search here if the owner misses an older one.
    api<{ docs: Candidate[] }>(
      `/api/media?${whereParams(where)}&sort=-createdAt&limit=${PAGE_SIZE}&depth=0&locale=tr`,
    )
      .then(({ docs }) => live && setCandidates(docs))
      .catch((e: Error) => live && setError(e.message))
    return () => {
      live = false
    }
  }, [api, heroId, photos])

  const toTrash = photos.filter((p) => !heroes.includes(p) || (hero && pick)).map((p) => p.id)
  const blocked = !usage || working || toTrash.length === 0 || (hero !== null && !pick)

  async function confirm() {
    setWorking(true)
    setError('')
    try {
      if (hero && pick)
        await api(`/api/media/${hero.id}/replace-hero`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ newMediaId: pick }),
        })
    } catch (e) {
      // A pending homepage draft (409) stops here: nothing was published or trashed.
      setError((e as Error).message)
      setWorking(false)
      return
    }
    await onTrash(toTrash)
  }

  const used = usage
    ? photos
        .map((p) => ({ p, lines: whereUsedLines(usage[p.id]?.uses ?? []) }))
        .filter((u) => u.lines.length)
    : []

  return (
    <Dialog
      heading={
        single
          ? 'Fotoğraf çöp kutusuna taşınsın mı?'
          : `${photos.length} fotoğraf çöp kutusuna taşınsın mı?`
      }
      busy={working}
      onClose={onClose}
    >
      <ul className="galeri__strip">
        {photos.map((p) => (
          <li key={p.id}>
            {p.thumb ? (
              <img src={p.thumb} alt={p.name} loading="lazy" decoding="async" />
            ) : (
              <span>{p.name}</span>
            )}
          </li>
        ))}
      </ul>
      <p>
        {single ? 'Fotoğraf' : 'Fotoğraflar'} çöp kutusuna gider. 7 gün içinde geri alabilirsiniz.
      </p>

      <div className="galeri-dialog__uses" aria-live="polite">
        {!usage && <p className="galeri__note">Kullanıldığı yerler kontrol ediliyor…</p>}
        {usage && single && !used.length && !error && (
          <p className="galeri__note">Bu fotoğraf hiçbir sayfada kullanılmıyor.</p>
        )}
        {used.length > 0 && (
          <>
            <p className="galeri-dialog__label">
              {single
                ? 'Bu fotoğraf şu sayfalarda kullanılıyor:'
                : 'Bu fotoğraflar şu sayfalarda kullanılıyor:'}
            </p>
            <ul className="galeri-dialog__list">
              {used.map(({ p, lines }) =>
                single ? (
                  lines.map((l) => <li key={l}>{l}</li>)
                ) : (
                  <li key={p.id}>
                    <strong>{p.name}:</strong> {lines.join(', ')}
                  </li>
                ),
              )}
            </ul>
          </>
        )}
      </div>

      {hero && (
        <fieldset className="galeri-dialog__hero">
          <legend>
            {single ? 'Bu fotoğraf' : `“${hero.name}”`} ana sayfanın büyük fotoğrafı. Önce yerine
            başka bir fotoğraf seçin.
          </legend>
          <p className="galeri__note">Seçtiğiniz fotoğraf ana sayfada hemen yayınlanır.</p>
          {!candidates && !error && <p className="galeri__note">Fotoğraflar yükleniyor…</p>}
          {candidates?.length === 0 && (
            <p className="galeri__note">Sitede başka fotoğraf yok. Önce bir fotoğraf onaylayın.</p>
          )}
          {!!candidates?.length && (
            <div className="galeri-dialog__picks">
              {candidates.map((c) => {
                const name = c.title || c.filename || `Görsel ${c.id}`
                return (
                  <label key={c.id} className="galeri-dialog__pick">
                    <input
                      type="radio"
                      name="galeri-hero"
                      value={c.id}
                      checked={pick === c.id}
                      onChange={() => setPick(c.id)}
                    />
                    <img
                      src={c.sizes?.w320?.url || c.url || ''}
                      alt=""
                      loading="lazy"
                      decoding="async"
                    />
                    <span>{name}</span>
                  </label>
                )
              })}
            </div>
          )}
        </fieldset>
      )}
      {heroes.length > 1 && (
        <p className="galeri-dialog__warn">
          Ana sayfanın büyük fotoğrafı oldukları için çöpe atılmayacak:{' '}
          {heroes.map((p) => p.name).join(', ')}. Bunları tek tek, kendi kartlarındaki “Sil” ile
          silin; orada yerlerine yeni fotoğraf seçersiniz.
        </p>
      )}

      {error && (
        <p className="galeri__error" role="alert">
          {error}
        </p>
      )}
      <div className="galeri-dialog__buttons">
        <button
          type="button"
          className="galeri__btn galeri__btn--danger-fill"
          disabled={blocked}
          onClick={() => void confirm()}
        >
          {working ? 'Çöpe atılıyor…' : 'Evet, çöpe at'}
        </button>
        <button type="button" className="galeri__btn" disabled={working} onClick={onClose}>
          Vazgeç
        </button>
      </div>
    </Dialog>
  )
}

/**
 * #286: admin only. Deletes a trashed photo and its files for good, after typing "SİL" (surface brief §3).
 * #292: the Çöp kutusu screen reuses it for any document and for "Çöpü boşalt" with its own heading and sentence.
 */
export function PurgeDialog({
  photo,
  heading = 'Kalıcı olarak silinsin mi?',
  body = `“${photo.name}” ve dosyaları kalıcı olarak silinir. Bu işlem geri alınamaz.`,
  confirm = 'Kalıcı sil',
  onPurge,
  onClose,
}: {
  photo: Pick<TrashPhoto, 'name'>
  heading?: string
  body?: string
  confirm?: string
  onPurge: () => Promise<string | null>
  onClose: () => void
}) {
  const [typed, setTyped] = useState('')
  const [error, setError] = useState('')
  const [working, setWorking] = useState(false)
  const ok = typed.trim().toLocaleUpperCase('tr') === 'SİL'
  return (
    <Dialog heading={heading} busy={working} onClose={onClose}>
      <p>{body}</p>
      <label className="galeri__field">
        <span>Onaylamak için SİL yazın</span>
        <input value={typed} autoComplete="off" onChange={(e) => setTyped(e.target.value)} />
      </label>
      {error && (
        <p className="galeri__error" role="alert">
          {error}
        </p>
      )}
      <div className="galeri-dialog__buttons">
        <button
          type="button"
          className="galeri__btn galeri__btn--danger-fill"
          disabled={!ok || working}
          onClick={async () => {
            setWorking(true)
            const message = await onPurge()
            if (message) {
              setError(message)
              setWorking(false)
            }
          }}
        >
          {working ? 'Siliniyor…' : confirm}
        </button>
        <button type="button" className="galeri__btn" disabled={working} onClick={onClose}>
          Vazgeç
        </button>
      </div>
    </Dialog>
  )
}
