'use client'

import { useEffect, useId, useState } from 'react'

import type { Locale } from '@/i18n/routing'
import { AXIS_LABELS } from '@/lib/media/galeri'
import { findSimilarTag, OTHER_LOCALES, TAG_NAME_MAX, type NewTag } from '@/lib/media/tagCreate'
import type { Axis, TagRef } from '@/lib/media/taxonomy'

type Api = <T>(path: string, init?: RequestInit) => Promise<T>
const LANGUAGE: Record<string, string> = { en: 'İngilizce', ru: 'Rusça', de: 'Almanca', ar: 'Arapça' }
const json = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

/** POST /api/tags/quick: creates the tag (or returns the one with the same slug) and attaches it to the photo, if given. */
export const createTag = (api: Api, tag: NewTag) => api<{ tag: TagRef; created: boolean }>('/api/tags/quick', json(tag))

/**
 * #300 (decision 76/91): "Yeni etiket", inside the photo panel (and the project wizard later). Name and axis are the
 * user's; with AI on, "Diğer dilleri öner" fills the other-language names, which he can change or clear. Nothing is
 * written before "Oluştur": Tags has no drafts, so a created tag is live at once. A name an existing tag already has
 * offers that tag instead. Not a <form>: it sits inside the panel's form.
 * #383 (decision 102): with AI on, a typed name gets a suggested axis, preselected until the user picks one himself. A
 * failed suggestion is silent: the card works by hand as before.
 */
export function NewTagCard({
  api,
  tags,
  aiEnabled,
  mediaId,
  initialAxis,
  onCreated,
  onCancel,
}: {
  api: Api
  tags: TagRef[]
  aiEnabled: boolean
  mediaId?: number
  initialAxis?: Axis
  onCreated: (tag: TagRef) => void
  onCancel: () => void
}) {
  const id = useId()
  const [name, setName] = useState('')
  const [axis, setAxis] = useState<Axis | ''>(initialAxis ?? '')
  const [names, setNames] = useState<Partial<Record<Locale, string>>>({})
  const [busy, setBusy] = useState<'names' | 'create' | null>(null)
  const [error, setError] = useState('')
  const similar = findSimilarTag(name, tags)
  // 'ai': the select shows the AI's suggestion; 'user': he chose (or a caller preset it), so no suggestion overrides it.
  const [axisBy, setAxisBy] = useState<'ai' | 'user' | null>(initialAxis ? 'user' : null)
  const askable = aiEnabled && axisBy !== 'user' && !similar.hasValue ? name.trim() : ''

  useEffect(() => {
    if (!askable) return
    // A new name or the user's own choice cancels: a late answer never overrides either.
    let current = true
    // Wait for typing to pause: each suggestion is a paid call under the per-user AI rate limit.
    const timer = setTimeout(() => {
      api<{ axis: Axis }>('/api/ai/tag-axis', json({ name: askable }))
        .then(({ axis: suggested }) => {
          if (!current) return
          setAxis(suggested)
          setAxisBy('ai')
        })
        .catch(() => {})
    }, 700)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [api, askable])

  async function suggestNames() {
    setBusy('names')
    setError('')
    try {
      const suggested = (await api<{ names: Partial<Record<Locale, string>> }>('/api/ai/tag-names', json({ name }))).names
      // A name the user already typed stays; the AI fills only the empty ones.
      setNames((n) => Object.fromEntries(OTHER_LOCALES.map((l) => [l, n[l]?.trim() ? n[l] : (suggested[l] ?? '')])))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  async function create(body: NewTag) {
    setBusy('create')
    setError('')
    try {
      onCreated((await createTag(api, body)).tag)
    } catch (e) {
      setError((e as Error).message)
      setBusy(null)
    }
  }

  const ready = !similar.hasValue && name.trim() !== '' && axis !== ''

  return (
    // The card sits inside the panel's form: Enter (also the phone keyboard's "Git") must not save and close the panel.
    <div
      className="galeri-newtag"
      role="group"
      aria-labelledby={`${id}-h`}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' || !(e.target instanceof HTMLInputElement)) return
        e.preventDefault()
        if (ready && busy === null && axis) void create({ name, axis, names, mediaId })
      }}
    >
      <p id={`${id}-h`} className="galeri-newtag__heading">
        Yeni etiket
      </p>
      <label className="galeri__field">
        <span>Etiketin adı</span>
        <input
          value={name}
          maxLength={TAG_NAME_MAX}
          onChange={(e) => {
            setName(e.target.value)
            // The AI's axis was for the old name: a new (or cleared) name must not keep it, even if its own ask fails.
            if (axisBy === 'ai') {
              setAxis('')
              setAxisBy(null)
            }
          }}
        />
      </label>
      {similar.hasValue ? (
        <div className="galeri-newtag__similar" role="status">
          <p>“{similar.value.name}” etiketi zaten var. Yenisini açmak yerine onu ekleyin.</p>
          <button
            type="button"
            className="galeri__btn galeri__btn--primary"
            disabled={busy !== null}
            onClick={() => void create({ name: similar.value.name, axis: similar.value.axis as Axis, names: {}, mediaId })}
          >
            “{similar.value.name}” etiketini ekle
          </button>
        </div>
      ) : (
        <>
          <label className="galeri__field">
            <span>Ne tür bir etiket?</span>
            <select
              value={axis}
              aria-describedby={axisBy === 'ai' ? `${id}-ai` : undefined}
              onChange={(e) => {
                setAxis(e.target.value as Axis | '')
                setAxisBy('user')
              }}
            >
              <option value="">Seçin</option>
              {AXIS_LABELS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {axisBy === 'ai' && (
            <p id={`${id}-ai`} className="galeri-newtag__hint" role="status">
              Türü yapay zekâ önerdi. Doğru değilse değiştirin.
            </p>
          )}
          <fieldset className="galeri-sheet__group">
            <legend>Diğer dillerdeki adı (isteğe bağlı)</legend>
            {aiEnabled && (
              <button type="button" className="galeri__btn" disabled={busy !== null || !name.trim()} onClick={() => void suggestNames()}>
                {busy === 'names' ? 'Hazırlanıyor…' : 'Yapay zekâ önersin'}
              </button>
            )}
            {OTHER_LOCALES.map((l) => (
              <label key={l} className="galeri__field">
                <span>{LANGUAGE[l] ?? l.toUpperCase()}</span>
                <input lang={l} dir="auto" value={names[l] ?? ''} maxLength={TAG_NAME_MAX} onChange={(e) => setNames((n) => ({ ...n, [l]: e.target.value }))} />
              </label>
            ))}
          </fieldset>
        </>
      )}
      {error && (
        <p className="galeri__error" role="alert">
          {error}
        </p>
      )}
      <div className="galeri-dialog__buttons">
        {!similar.hasValue && (
          <button
            type="button"
            className="galeri__btn galeri__btn--primary"
            disabled={busy !== null || !ready}
            onClick={() => axis && void create({ name, axis, names, mediaId })}
          >
            {busy === 'create' ? 'Oluşturuluyor…' : 'Oluştur'}
          </button>
        )}
        <button type="button" className="galeri__btn" disabled={busy === 'create'} onClick={onCancel}>
          Vazgeç
        </button>
      </div>
    </div>
  )
}
