'use client'

import { useState } from 'react'

import type { Media } from '@/payload-types'
import { editChanges, tagGroups } from '@/lib/media/galeri'
import type { I18nSync } from '@/lib/media/i18nSync'
import { suggestedTagChips } from '@/lib/media/tagCreate'
import type { Axis, TagRef } from '@/lib/media/taxonomy'
import { MediaLocalesSync } from './ai/MediaLocalesSync'
import { createTag, NewTagCard } from './NewTagCard'
import { Dialog } from './PhotoTrashDialogs'

type Option = { id: number; name: string }
type Status = NonNullable<Media['status']>
export type PhotoEdit = Pick<Media, 'title' | 'alt' | 'caption' | 'category' | 'project' | 'tags'> & { status: Status }
export type EditablePhoto = Pick<Media, 'id' | 'status' | 'title' | 'alt' | 'caption' | 'category' | 'project' | 'tags' | 'i18nSync' | 'url' | 'sizes' | 'aiSuggestion'>

const idOf = (v: number | { id: number } | null | undefined) => (v == null ? null : typeof v === 'number' ? v : v.id)
// The Kolay Panel state table's words for the three statuses.
const STATUSES: [Status, string][] = [
  ['pending', 'Onayınızı bekliyor'],
  ['approved', 'Sitede'],
  ['hidden', 'Gizli'],
]

/**
 * #289 (decision 68): the photo's edit panel inside Fotoğraflar, so the editor never needs Payload's Görseller form.
 * A side sheet on desktop, a bottom sheet on phones (galeri.css). The other languages' state and "Diğer dillere yeniden
 * çevir" live here too (#203). Only the admin gets "Gelişmiş düzenle", Payload's full form.
 */
export function PhotoEditDrawer({
  item,
  name,
  categories,
  projects,
  tags,
  isAdmin,
  aiEnabled,
  busy,
  error,
  api,
  onSave,
  onClose,
  onLocalesDone,
  onTagCreated,
}: {
  item: EditablePhoto
  name: string
  categories: Option[]
  projects: Option[]
  tags: TagRef[]
  isAdmin: boolean
  aiEnabled: boolean
  busy: boolean
  error?: string
  api: <T>(path: string, init?: RequestInit) => Promise<T>
  /** Only the changed fields (editChanges); never called with an empty object. */
  onSave: (data: Partial<PhotoEdit>) => Promise<void>
  onClose: () => void
  onLocalesDone: () => void
  /** #300: a tag was created (or found) and attached to this photo on the server. */
  onTagCreated: (tag: TagRef) => void
}) {
  // The values the panel opened with: a save sends only what differs from them.
  const [opened, setOpened] = useState(() => ({
    title: item.title ?? '',
    alt: item.alt ?? '',
    caption: item.caption ?? '',
    category: idOf(item.category),
    project: idOf(item.project),
    tags: (item.tags ?? []).map((t) => idOf(t)!),
    status: (item.status ?? 'pending') as Status,
  }))
  const [form, setForm] = useState(opened)
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((f) => ({ ...f, [key]: value }))
  const dirty = Object.keys(editChanges(opened, form)).length > 0
  const save = (status: Status) => {
    const changes = editChanges(opened, { ...form, status })
    if (Object.keys(changes).length) void onSave(changes)
    else onClose()
  }
  const src = item.sizes?.w640?.url || item.url || ''
  // #300: the AI's suggested names without a tag, as one-tap "+ Oluştur" chips (or the similar tag to add instead).
  const chips = suggestedTagChips(item.aiSuggestion, tags, form.tags)
  const [newTag, setNewTag] = useState(false)
  const [tagBusy, setTagBusy] = useState<string | null>(null)
  const [tagError, setTagError] = useState('')
  // The server already attached the tag: it counts as saved, so Kaydet neither sends nor drops it.
  const attached = (tag: TagRef) => {
    const add = (ids: number[]) => (ids.includes(tag.id) ? ids : [...ids, tag.id])
    setOpened((o) => ({ ...o, tags: add(o.tags) }))
    setForm((f) => ({ ...f, tags: add(f.tags) }))
    setNewTag(false)
    onTagCreated(tag)
  }
  async function createChip(axis: Axis, chipName: string) {
    setTagBusy(chipName)
    setTagError('')
    try {
      attached((await createTag(api, { name: chipName, axis, names: {}, mediaId: item.id })).tag)
    } catch (e) {
      setTagError((e as Error).message)
    } finally {
      setTagBusy(null)
    }
  }

  return (
    <Dialog heading="Fotoğrafı düzenle" busy={busy} onClose={onClose} className="galeri-dialog galeri-sheet">
      {src && <img className="galeri-sheet__img" src={src} alt={name} decoding="async" />}
      <form
        className="galeri__editor"
        onSubmit={(e) => {
          e.preventDefault()
          save(form.status)
        }}
      >
        <label className="galeri__field">
          <span>Başlık</span>
          {/* showModal() puts the focus here, the dialog's first field. */}
          <input value={form.title} onChange={(e) => set('title', e.target.value)} />
        </label>
        <label className="galeri__field">
          <span>Tarif (fotoğrafta ne görünüyor?)</span>
          <textarea value={form.alt} maxLength={125} rows={3} onChange={(e) => set('alt', e.target.value)} />
          <small>Görme engelliler ve Google için. {form.alt.length} / 125</small>
        </label>
        <label className="galeri__field">
          <span>Açıklama</span>
          <textarea value={form.caption} rows={3} onChange={(e) => set('caption', e.target.value)} />
        </label>
        <label className="galeri__field">
          <span>Kategori</span>
          <select value={form.category ?? ''} onChange={(e) => set('category', e.target.value ? Number(e.target.value) : null)}>
            <option value="">Kategorisiz</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="galeri__field">
          <span>Proje</span>
          <select value={form.project ?? ''} onChange={(e) => set('project', e.target.value ? Number(e.target.value) : null)}>
            <option value="">Proje yok</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <fieldset className="galeri-sheet__group">
          <legend>Etiketler</legend>
          {tagGroups(tags).map((g) => (
            <fieldset key={g.axis} className="galeri-sheet__tags">
              <legend>{g.label}</legend>
              {g.tags.map((t) => (
                <label key={t.id} className="galeri-sheet__choice">
                  <input
                    type="checkbox"
                    checked={form.tags.includes(t.id)}
                    onChange={(e) => set('tags', e.target.checked ? [...form.tags, t.id] : form.tags.filter((x) => x !== t.id))}
                  />
                  {t.name}
                </label>
              ))}
            </fieldset>
          ))}
          {chips.length > 0 && (
            <div className="galeri-sheet__tags" role="group" aria-labelledby={`suggested-${item.id}`}>
              <p id={`suggested-${item.id}`} className="galeri-newtag__label">
                Yapay zekânın önerdiği yeni etiketler
              </p>
              {chips.map((c) =>
                c.existing ? (
                  // Same rule as "+ Oluştur": the server finds the existing tag by its name and attaches it, no Kaydet.
                  <button
                    key={c.name}
                    type="button"
                    className="galeri__btn galeri-newtag__chip"
                    disabled={tagBusy !== null}
                    onClick={() => void createChip(c.axis, c.existing!.name)}
                  >
                    {tagBusy === c.existing.name ? 'Ekleniyor…' : `+ Ekle: ${c.existing.name}`}
                  </button>
                ) : (
                  <button
                    key={c.name}
                    type="button"
                    className="galeri__btn galeri-newtag__chip"
                    disabled={tagBusy !== null}
                    onClick={() => void createChip(c.axis, c.name)}
                  >
                    {tagBusy === c.name ? 'Oluşturuluyor…' : `+ Oluştur: ${c.name}`}
                  </button>
                ),
              )}
            </div>
          )}
          {tagError && (
            <p className="galeri__error" role="alert">
              {tagError}
            </p>
          )}
          {newTag ? (
            <NewTagCard api={api} tags={tags} aiEnabled={aiEnabled} mediaId={item.id} onCreated={attached} onCancel={() => setNewTag(false)} />
          ) : (
            <button type="button" className="galeri__btn galeri-newtag__open" onClick={() => setNewTag(true)}>
              + Yeni etiket
            </button>
          )}
        </fieldset>
        <fieldset className="galeri-sheet__group galeri-sheet__tags">
          <legend>Durum</legend>
          {STATUSES.map(([value, label]) => (
            <label key={value} className="galeri-sheet__choice">
              <input type="radio" name="status" value={value} checked={form.status === value} onChange={() => set('status', value)} />
              {label}
            </label>
          ))}
        </fieldset>

        <div className="galeri__langs">
          <MediaLocalesSync
            id={item.id}
            sync={item.i18nSync as I18nSync | null}
            // Translating now would use the saved Turkish text, not the one in the form.
            blocked={dirty ? 'Önce metni kaydedin ya da vazgeçin.' : null}
            buttonClassName="galeri__btn"
            statusClassName="galeri__langs-status"
            onDone={onLocalesDone}
          />
        </div>

        {error && (
          <p className="galeri__error" role="alert">
            {error}
          </p>
        )}
        <div className="galeri-dialog__buttons">
          {form.status !== 'approved' && (
            <button type="button" className="galeri__btn galeri__btn--primary" disabled={busy} onClick={() => save('approved')}>
              Kaydet ve onayla
            </button>
          )}
          <button type="submit" className={form.status === 'approved' ? 'galeri__btn galeri__btn--primary' : 'galeri__btn'} disabled={busy}>
            {busy ? 'Kaydediliyor…' : 'Kaydet'}
          </button>
          <button type="button" className="galeri__btn" disabled={busy} onClick={onClose}>
            Vazgeç
          </button>
        </div>
        {isAdmin && (
          <a className="galeri-sheet__advanced" href={`/admin/collections/media/${item.id}`}>
            Gelişmiş düzenle
          </a>
        )}
      </form>
    </Dialog>
  )
}
