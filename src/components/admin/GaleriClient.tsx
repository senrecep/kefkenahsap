'use client'

import { CheckboxInput, Popup, PopupList } from '@payloadcms/ui'
import Link from 'next/link'
import type { Where } from 'payload'
import { useCallback, useEffect, useRef, useState } from 'react'

import type { Media } from '@/payload-types'
import { aiReview, aiStalled, fitWithin, mediaBadge, mediaWhere, PAGE_SIZE, type PhotoFilter, reorder, whereParams } from '@/lib/media/galeri'
import { createPool, dropNames, LEFTOVER_KEY, parseLeftover, runProgress, serial, UPLOAD_CONCURRENCY } from '@/lib/media/uploadPool'
import type { I18nSync } from '@/lib/media/i18nSync'
import type { TagRef } from '@/lib/media/taxonomy'
import { MediaLocalesSync } from './ai/MediaLocalesSync'
import { mediaDownloadHref } from './MediaDownload'
import './galeri.css'

type Option = { id: number; name: string }
type Item = Pick<
  Media,
  'id' | 'status' | 'title' | 'alt' | 'aiSuggestion' | 'aiFailure' | 'updatedAt' | 'i18nSync' | 'tags' | 'url' | 'filename' | 'sizes' | '_media_media_order' | 'category'
>
type QueueEntry = { key: string; name: string; run: number; state: 'waiting' | 'working' | 'done' | 'error'; message?: string }
type Upload = { file: File; key: string; target: { category: number; project?: number; skipWatermark?: boolean } }
type View = { filter: PhotoFilter; category?: number; q: string }
type Page = { docs: Item[]; hasNextPage: boolean }

const MAX_EDGE = 2560
const percent = new Intl.NumberFormat('tr', { style: 'percent' })
const STORE_KEY = 'galeri.secim'
const NETWORK_ERROR = 'Bağlantı kurulamadı. İnternetinizi kontrol edip tekrar deneyin.'
// #284: pill, label, empty-state text. Labels follow the Kolay Panel state table (surface brief).
const FILTERS: [PhotoFilter, string, string][] = [
  ['all', 'Tümü', 'Henüz fotoğraf yok.'],
  ['pending', 'Onay bekleyen', 'Onay bekleyen fotoğraf yok.'],
  ['approved', 'Sitede', 'Sitede fotoğraf yok.'],
  ['hidden', 'Gizli', 'Gizli fotoğraf yok.'],
  ['uncategorized', 'Kategorisiz', 'Kategorisiz fotoğraf yok.'],
]

/** fetch + Payload error unwrapping; throws an Error with a Turkish, user-facing message. */
async function api<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, { credentials: 'include', ...init })
  } catch {
    throw new Error(NETWORK_ERROR)
  }
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body?.errors?.[0]?.message || body?.error || 'İşlem tamamlanamadı. Tekrar deneyin.')
  return body as T
}

const findMedia = (where: Where, rest: string) => api<Page>(`/api/media?${[whereParams(where), rest, 'depth=0&locale=tr'].filter(Boolean).join('&')}`)
// Inside one category the grid shows the site order; across categories the newest photos come first.
const sortOf = (v: View) => (v.category && v.filter !== 'uncategorized' ? '_media_media_order' : '-createdAt')
const loadCategory = async (id: number) => (await findMedia({ category: { equals: id } }, 'sort=_media_media_order&pagination=false')).docs

/** Per-pill totals under the chosen category and search. `locale` is required: a title/alt search fails without it. */
async function countAll(v: View): Promise<Record<PhotoFilter, number>> {
  const totals = await Promise.all(
    FILTERS.map(([filter]) => api<{ totalDocs: number }>(`/api/media/count?${whereParams(mediaWhere({ ...v, filter }))}&locale=tr`).then((r) => [filter, r.totalDocs] as const)),
  )
  return Object.fromEntries(totals) as Record<PhotoFilter, number>
}

const toBlob = (canvas: HTMLCanvasElement, type: string) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.9))

/** Downscale to ≤2560px and re-encode; drawing through a canvas drops EXIF (GPS included). */
async function prepare(file: File): Promise<File> {
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    throw new Error('Bu fotoğraf açılamadı. Başka bir fotoğraf seçin.')
  }
  const { width, height } = fitWithin(bitmap.width, bitmap.height, MAX_EDGE)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, width, height)
  bitmap.close()
  // Safari cannot encode WebP and silently returns PNG; JPEG keeps the upload small there.
  let blob = await toBlob(canvas, 'image/webp')
  if (blob?.type !== 'image/webp') blob = await toBlob(canvas, 'image/jpeg')
  if (!blob) throw new Error('Fotoğraf hazırlanamadı. Tekrar deneyin.')
  const ext = blob.type === 'image/webp' ? 'webp' : 'jpg'
  return new File([blob], `${file.name.replace(/\.[^.]+$/, '') || 'foto'}.${ext}`, { type: blob.type })
}

function readLeftover(): string[] {
  try {
    return parseLeftover(localStorage.getItem(LEFTOVER_KEY))
  } catch {
    return []
  }
}

/**
 * #288: localStorage holds the names of files whose upload has not finished. Written at each step, not from an effect:
 * an upload that finishes after the editor left the screen must still take its name off the list.
 */
function updateLeftover(update: (names: string[]) => string[]) {
  try {
    const names = update(readLeftover())
    if (names.length) localStorage.setItem(LEFTOVER_KEY, JSON.stringify(names))
    else localStorage.removeItem(LEFTOVER_KEY)
  } catch {
    // Private mode / blocked storage: the list is a convenience only.
  }
}

function readStored(): { category?: number; project?: number } {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}')
  } catch {
    return {}
  }
}

export function GaleriClient({
  aiEnabled,
  categories,
  initialFilter,
  projects,
  tags,
}: {
  aiEnabled: boolean
  categories: Option[]
  initialFilter: PhotoFilter
  projects: Option[]
  tags: TagRef[]
}) {
  // #216: re-read every minute so a card whose job vanished flips to the failed state without a reload.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(t)
  }, [])
  // #284: what the grid shows. The upload target below is separate: new photos always get a category.
  const [view, setView] = useState<View>({ filter: initialFilter, q: '' })
  const [query, setQuery] = useState('')
  const [reloads, setReloads] = useState(0)
  const [items, setItems] = useState<Item[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [counts, setCounts] = useState<Record<PhotoFilter, number> | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [loadError, setLoadError] = useState('')
  const viewRef = useRef(view)
  useEffect(() => {
    viewRef.current = view
  }, [view])

  const [category, setCategory] = useState<number | undefined>(categories[0]?.id)
  const [project, setProject] = useState<number | undefined>()
  // #169: uploads get the site watermark unless the editor opts out for this batch.
  const [skipWatermark, setSkipWatermark] = useState(false)
  const [queue, setQueue] = useState<QueueEntry[]>([])
  const [editing, setEditing] = useState<number | null>(null)
  const [cardError, setCardError] = useState<Record<number, string>>({})
  const [busy, setBusy] = useState<number | null>(null)
  // Sırala: the whole category of the photo whose menu opened it (the order is per category, never paged).
  const [sortCat, setSortCat] = useState<number | null>(null)
  const [sortItems, setSortItems] = useState<Item[]>([])
  const sortCatRef = useRef(sortCat)
  useEffect(() => {
    sortCatRef.current = sortCat
  }, [sortCat])
  const [moving, setMoving] = useState(false)
  // Read synchronously: a second tap can land before React re-renders with `moving` set.
  const movingRef = useRef(false)
  /** How many photos the next grid load fetches: Bitti keeps the depth the editor paged to. */
  const depth = useRef(PAGE_SIZE)
  const dragFrom = useRef<number | null>(null)
  const thumbs = useRef(new Map<number, HTMLButtonElement>())
  // #288: up to UPLOAD_CONCURRENCY uploads at once; files picked mid-run join the same run. A file stays here until it
  // is uploaded or the list is closed, so "Tekrar dene" can send it again.
  const uploads = useRef(new Map<string, Upload>())
  const pool = useRef<{ push: (...u: Upload[]) => void } | null>(null)
  // Decoding a phone photo takes full-resolution memory: the downscale runs one at a time, only the sending is parallel.
  const prepareOne = useRef(serial())
  const active = useRef(0)
  /** Run number of the current count (see runProgress). */
  const run = useRef(0)
  // Names of files the last screen did not upload (a closed tab cannot keep the files themselves).
  const [leftover, setLeftover] = useState<string[]>([])

  // Restore the last choice after hydration (localStorage is client-only).
  useEffect(() => {
    setLeftover(readLeftover())
    const stored = readStored()
    if (categories.some((c) => c.id === stored.category)) setCategory(stored.category)
    if (projects.some((p) => p.id === stored.project)) setProject(stored.project)
  }, [categories, projects])

  // Saved on user change only: a mount-time write would clobber the stored choice before it is restored.
  function choose(next: { category?: number; project?: number }) {
    setCategory(next.category)
    setProject(next.project)
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(next))
    } catch {
      // Private mode / blocked storage: remembering the choice is a convenience only.
    }
  }

  useEffect(() => {
    let live = true
    setLoading(true)
    setLoadError('')
    const limit = depth.current
    depth.current = PAGE_SIZE
    Promise.all([findMedia(mediaWhere(view), `sort=${sortOf(view)}&limit=${limit}`), countAll(view)])
      .then(([page, totals]) => {
        if (!live) return
        setItems(page.docs)
        setHasMore(page.hasNextPage)
        setCounts(totals)
      })
      .catch((e: Error) => live && setLoadError(e.message))
      .finally(() => live && setLoading(false))
    return () => {
      live = false
    }
  }, [view, reloads])

  const refreshCounts = useCallback(() => {
    const v = viewRef.current
    countAll(v)
      .then((totals) => viewRef.current === v && setCounts(totals))
      .catch(() => {
        // The pill numbers are a hint; the next view change reads them again.
      })
  }, [])

  /** "Daha fazla göster": the next page, minus what is already on screen (see mediaWhere `exclude`). */
  async function showMore() {
    const v = view
    setLoadingMore(true)
    setLoadError('')
    try {
      const page = await findMedia(mediaWhere({ ...v, exclude: items.map((m) => m.id) }), `sort=${sortOf(v)}&limit=${PAGE_SIZE}`)
      if (viewRef.current !== v) return
      setItems((list) => [...list, ...page.docs.filter((d) => !list.some((m) => m.id === d.id))])
      setHasMore(page.hasNextPage)
    } catch (e) {
      setLoadError((e as Error).message)
    } finally {
      setLoadingMore(false)
    }
  }

  const setEntry = (key: string, patch: Partial<QueueEntry>) =>
    setQueue((q) => q.map((e) => (e.key === key ? { ...e, ...patch } : e)))

  async function send({ file, key, target }: Upload) {
    try {
      const form = new FormData()
      form.append('file', await prepareOne.current(() => prepare(file)))
      setEntry(key, { state: 'working' })
      form.append('_payload', JSON.stringify(target))
      const { doc } = await api<{ doc: Item }>('/api/media?depth=0&locale=tr', { method: 'POST', body: form })
      uploads.current.delete(key)
      setEntry(key, { state: 'done' })
      updateLeftover((names) => dropNames(names, [file.name]))
      setLeftover((names) => dropNames(names, [file.name]))
      // A new photo is pending in its category: show it if the grid's view takes it.
      const v = viewRef.current
      if ((v.filter === 'all' || v.filter === 'pending') && !v.q.trim() && (!v.category || v.category === target.category))
        setItems((list) => (v.category ? [...list, doc] : [doc, ...list]))
      refreshCounts()
    } catch (e) {
      setEntry(key, { state: 'error', message: (e as Error).message })
    } finally {
      active.current--
    }
  }

  function enqueue(list: Upload[]) {
    active.current += list.length
    ;(pool.current ??= createPool(UPLOAD_CONCURRENCY, send)).push(...list)
  }

  function upload(files: FileList | null) {
    if (!files?.length || !category) return
    const target = { category, project, ...(skipWatermark && { skipWatermark }) }
    const entries = Array.from(files).map((file, i) => ({ file, key: `${Date.now()}-${i}`, target }))
    // A new pick after the last run finished starts a new count; a pick during a run adds to it.
    const fresh = active.current === 0
    if (fresh) run.current++
    const r = run.current
    setQueue((q) => [...(fresh ? q.filter((e) => e.state !== 'done') : q), ...entries.map(({ key, file }) => ({ key, name: file.name, run: r, state: 'waiting' as const }))])
    for (const u of entries) uploads.current.set(u.key, u)
    updateLeftover((names) => [...names, ...entries.map((u) => u.file.name)])
    enqueue(entries)
  }

  function retry(key: string) {
    const u = uploads.current.get(key)
    if (!u) return
    if (active.current === 0) run.current++
    setEntry(key, { state: 'waiting', message: undefined, run: run.current })
    enqueue([u])
  }

  function closeQueue() {
    // Only failed files are left here (the list closes when nothing runs): the editor has seen them fail.
    const failed = [...uploads.current.values()].map((u) => u.file.name)
    updateLeftover((names) => dropNames(names, failed))
    uploads.current.clear()
    setQueue([])
  }

  function closeEditor(id: number) {
    setEditing(null)
    thumbs.current.get(id)?.focus()
  }

  async function patch(id: number, data: Partial<Pick<Media, 'status' | 'title' | 'alt'>>) {
    setBusy(id)
    setCardError(({ [id]: _, ...rest }) => rest)
    try {
      const { doc } = await api<{ doc: Item }>(`/api/media/${id}?depth=0&locale=tr`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })
      // The card stays where it is even if it left the filter: no card vanishes on "Onayla".
      setItems((list) => list.map((m) => (m.id === id ? doc : m)))
      if (data.status) refreshCounts()
      return true
    } catch (e) {
      setCardError((errs) => ({ ...errs, [id]: (e as Error).message }))
      // Approval fails without Turkish alt text: open the editor right away.
      if (data.status === 'approved') setEditing(id)
      return false
    } finally {
      setBusy(null)
    }
  }

  /** #216: "Tekrar dene": queues the AI suggestion again, then shows the card as "Yapay zekâ hazırlıyor". */
  async function retryAi(id: number) {
    setBusy(id)
    setCardError((errs) => ({ ...errs, [id]: '' }))
    try {
      await api('/api/ai/tag-media', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) })
      await refresh(id)
    } catch (e) {
      setCardError((errs) => ({ ...errs, [id]: (e as Error).message }))
    } finally {
      setBusy(null)
    }
  }

  /** #203: re-reads one photo after "Diğer dillere yeniden çevir", so its card shows the new language state. */
  async function refresh(id: number) {
    try {
      const doc = await api<Item>(`/api/media/${id}?depth=0&locale=tr`)
      setItems((list) => list.map((m) => (m.id === id ? doc : m)))
    } catch (e) {
      setCardError((errs) => ({ ...errs, [id]: (e as Error).message }))
    }
  }

  async function startSort(cat: number) {
    setSortCat(cat)
    setSortItems([])
    setEditing(null)
    setLoadError('')
    try {
      const docs = await loadCategory(cat)
      if (sortCatRef.current === cat) setSortItems(docs)
    } catch (e) {
      setLoadError((e as Error).message)
    }
  }

  function endSort() {
    setSortCat(null)
    // The grid may show the old order: reload it as deep as the editor had paged.
    depth.current = Math.max(items.length, PAGE_SIZE)
    setReloads((n) => n + 1)
  }

  async function move(from: number, to: number) {
    const cat = sortCat
    const r = reorder(sortItems, from, to)
    if (!r || movingRef.current || !cat) return
    const before = sortItems
    setSortItems(r.next)
    movingRef.current = true
    setMoving(true)
    const fail = (message: string) => {
      setSortItems(before)
      setCardError((errs) => ({ ...errs, [r.request.id]: `Sıra değiştirilemedi. ${message}` }))
    }
    try {
      const send = () =>
        api<{ message?: string }>('/api/reorder', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            collectionSlug: 'media',
            docsToMove: [r.request.id],
            newKeyWillBe: r.request.newKeyWillBe,
            orderableFieldName: '_media_media_order',
            target: r.request.target,
          }),
        })
      // A target without an order key makes Payload assign keys ("initial migration") instead of moving.
      if ((await send()).message === 'initial migration') {
        const fresh = await loadCategory(cat)
        const again = reorder(fresh, fresh.findIndex((d) => d.id === r.request.id), fresh.findIndex((d) => d.id === r.request.target.id))
        if (!again) return fail('Liste değişmiş; sayfayı yenileyip tekrar deneyin.')
        Object.assign(r.request, again.request)
        await send()
      }
    } catch (e) {
      fail((e as Error).message)
      movingRef.current = false
      setMoving(false)
      return
    }
    // Saved. Fresh order keys arrive before the next move is allowed; the next move builds on them.
    // A failed refresh keeps the optimistic list (the move itself is saved), and a refresh for a category
    // the user has left since must not replace the one on screen.
    try {
      const fresh = await loadCategory(cat)
      if (sortCatRef.current === cat) setSortItems(fresh)
    } catch {
      // Stale keys only; the shown order is the saved one.
    } finally {
      movingRef.current = false
      setMoving(false)
    }
  }

  const activeQueue = queue.filter((e) => e.state !== 'done')
  const { done: doneCount, total } = runProgress(queue)
  const running = activeQueue.some((e) => e.state !== 'error')
  const dragProps = (m: Item, i: number) => ({
    draggable: !moving,
    onDragStart: (e: React.DragEvent) => {
      // Firefox only starts a drag when data is set.
      e.dataTransfer.setData('text/plain', String(m.id))
      e.dataTransfer.effectAllowed = 'move'
      dragFrom.current = i
    },
    onDragOver: (e: React.DragEvent) => e.preventDefault(),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault()
      if (dragFrom.current !== null) void move(dragFrom.current, i)
      dragFrom.current = null
    },
  })
  const nameOf = (m: Item) => m.title || m.filename || `Görsel ${m.id}`
  const filtered = view.filter !== 'all' || !!view.category || !!view.q
  const emptyText = view.q
    ? `“${view.q}” için fotoğraf bulunamadı.`
    : view.category && view.filter === 'all'
      ? 'Bu kategoride henüz fotoğraf yok.'
      : FILTERS.find(([key]) => key === view.filter)?.[2]
  const sortName = categories.find((c) => c.id === sortCat)?.name

  return (
    <div className="galeri">
      {/* Fotoğraflar edits Turkish texts only; the content-language switcher would suggest otherwise. */}
      <style>{'.localizer{display:none}'}</style>
      <h1 className="galeri__title">Fotoğraflar</h1>

      {categories.length ? (
        <>
          <div className="galeri__pickers">
            <label className="galeri__field">
              <span>Yeni fotoğrafların kategorisi</span>
              <select value={category ?? ''} onChange={(e) => choose({ category: Number(e.target.value), project })}>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="galeri__field">
              <span>Proje (isteğe bağlı)</span>
              <select value={project ?? ''} onChange={(e) => choose({ category, project: e.target.value ? Number(e.target.value) : undefined })}>
                <option value="">Proje yok</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {/* Payload's checkbox: same look as the Görseller form, and custom.scss gives it the 48px tap area. */}
          <div className="galeri__check">
            <CheckboxInput id="galeri-skip-watermark" checked={skipWatermark} onToggle={(e) => setSkipWatermark(e.target.checked)} label="Filigran ekleme" />
            <small>İşaretliyken yüklenen fotoğraflara &quot;kefkenahsap.com&quot; yazısı basılmaz.</small>
          </div>

          <label className="galeri__add">
            <input
              type="file"
              accept="image/*"
              multiple
              onChange={(e) => {
                upload(e.target.files)
                e.target.value = ''
              }}
            />
            <span aria-hidden="true">＋</span> Fotoğraf ekle
          </label>
        </>
      ) : (
        <p className="galeri__note">
          Fotoğraf eklemek için önce bir kategori oluşturun. <Link href="/admin/collections/categories/create">Kategori ekle</Link>
        </p>
      )}

      {/* Always mounted so screen readers announce updates. */}
      <section className="galeri__queue" aria-live="polite" aria-label="Yükleme durumu">
        {leftover.length > 0 && (
          <div className="galeri__leftover">
            <p>
              Sayfa kapandığında şu fotoğrafların yüklenmesi bitmemişti: <span className="galeri__queue-name">{leftover.join(', ')}</span>. Listede görmüyorsanız yeniden seçin.
            </p>
            <button
              type="button"
              className="galeri__btn"
              onClick={() => {
                updateLeftover((names) => dropNames(names, leftover))
                setLeftover([])
              }}
            >
              Listeyi kapat
            </button>
          </div>
        )}
        {queue.length > 0 && (
          <>
            {running ? (
              <p className="galeri__queue-status">
                Yükleniyor… {doneCount}/{total}
              </p>
            ) : (
              doneCount > 0 && (
                <p className="galeri__queue-ok">
                  {doneCount} fotoğraf yüklendi. <span>Sitede görünmesi için “Onay bekleyen” listesinden onaylayın.</span>
                </p>
              )
            )}
            <progress className="galeri__progress" value={doneCount} max={total} aria-label={`${total} fotoğraftan ${doneCount} tanesi yüklendi`} />
            <ul>
              {activeQueue.map((e) => (
                <li key={e.key} data-state={e.state}>
                  <span className="galeri__queue-name">{e.name}</span>
                  <span>
                    {e.state === 'waiting' && 'Sırada'}
                    {e.state === 'working' && 'Yükleniyor…'}
                    {e.state === 'error' && `Yüklenemedi: ${e.message}`}
                  </span>
                  {e.state === 'error' && (
                    <button type="button" className="galeri__btn" aria-label={`Tekrar dene: ${e.name}`} onClick={() => retry(e.key)}>
                      Tekrar dene
                    </button>
                  )}
                </li>
              ))}
            </ul>
            {!running && (
              <div className="galeri__actions">
                {doneCount > 0 && (
                  <button
                    type="button"
                    className="galeri__btn galeri__btn--primary"
                    onClick={() => {
                      setView((v) => ({ ...v, filter: 'pending' }))
                      setSortCat(null)
                      closeQueue()
                    }}
                  >
                    Onay bekleyenleri göster
                  </button>
                )}
                <button type="button" className="galeri__btn" onClick={closeQueue}>
                  Tamam
                </button>
              </div>
            )}
          </>
        )}
      </section>

      {loadError && <p className="galeri__error">{loadError}</p>}

      {sortCat ? (
        <section className="galeri__sorting" aria-labelledby="galeri-sort-title">
          <div className="galeri__toolbar">
            <h2 id="galeri-sort-title" className="galeri__subtitle">
              Sıralama: {sortName}
            </h2>
            <button type="button" className="galeri__btn galeri__btn--primary galeri__sort-toggle" onClick={endSort}>
              Bitti
            </button>
          </div>
          <p className="galeri__note">Fotoğraflar kategori sayfasında bu sırayla görünür. Her değişiklik hemen kaydedilir.</p>
          <ol className="galeri__sortlist">
            {sortItems.map((m, i) => {
              const label = nameOf(m)
              const badge = mediaBadge(m, now, aiEnabled)
              const src = m.sizes?.w320?.url || m.url || ''
              const last = sortItems.length - 1
              return (
                <li key={m.id} className="galeri__row" data-id={m.id} {...dragProps(m, i)}>
                  {src ? <img src={src} alt="" loading="lazy" decoding="async" /> : <span className="galeri__row-blank" />}
                  <div className="galeri__row-text">
                    <p className="galeri__name">
                      <span className="galeri__pos">{i + 1}.</span> {label}
                    </p>
                    <span className="galeri__badge galeri__badge--inline" data-tone={badge.tone}>
                      {badge.label}
                    </span>
                  </div>
                  <div className="galeri__row-actions">
                    <button type="button" className="galeri__btn" aria-disabled={i === 0 || moving} onClick={() => void move(i, 0)} aria-label={`En başa al: ${label}`}>
                      En başa
                    </button>
                    <button type="button" className="galeri__btn galeri__btn--icon" aria-disabled={i === 0 || moving} onClick={() => void move(i, i - 1)} aria-label={`${label}: yukarı taşı`}>
                      ↑
                    </button>
                    <button type="button" className="galeri__btn galeri__btn--icon" aria-disabled={i === last || moving} onClick={() => void move(i, i + 1)} aria-label={`${label}: aşağı taşı`}>
                      ↓
                    </button>
                    <button type="button" className="galeri__btn" aria-disabled={i === last || moving} onClick={() => void move(i, last)} aria-label={`En sona al: ${label}`}>
                      En sona
                    </button>
                  </div>
                  {cardError[m.id] && (
                    <p className="galeri__error" role="alert">
                      {cardError[m.id]}
                    </p>
                  )}
                </li>
              )
            })}
          </ol>
        </section>
      ) : (
        <>
          <form
            className="galeri__search"
            role="search"
            onSubmit={(e) => {
              e.preventDefault()
              setView((v) => ({ ...v, q: query.trim() }))
            }}
          >
            <label className="galeri__field">
              <span>Fotoğraf ara</span>
              <input type="search" value={query} placeholder="Ara: deck, pergola, Bebek…" onChange={(e) => setQuery(e.target.value)} />
            </label>
            <button type="submit" className="galeri__btn">
              Ara
            </button>
          </form>

          <div className="galeri__toolbar">
            <div className="galeri__chips" role="group" aria-label="Duruma göre göster">
              {FILTERS.map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className="galeri__chip"
                  aria-pressed={view.filter === key}
                  onClick={() => setView((v) => ({ ...v, filter: key, category: key === 'uncategorized' ? undefined : v.category }))}
                >
                  {label} {counts && <span className="galeri__count">{counts[key]}</span>}
                </button>
              ))}
            </div>
            <label className="galeri__field galeri__filter-category">
              <span>Kategori</span>
              <select
                value={view.category ?? ''}
                onChange={(e) => {
                  const next = e.target.value ? Number(e.target.value) : undefined
                  setView((v) => ({ ...v, category: next, filter: next && v.filter === 'uncategorized' ? 'all' : v.filter }))
                  // Looking at a category: new photos go there too.
                  if (next) choose({ category: next, project })
                }}
              >
                <option value="">Tümü</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {loading && <p className="galeri__note">Fotoğraflar yükleniyor…</p>}
          {!loading && !loadError && items.length === 0 && (
            <div className="galeri__empty">
              <p className="galeri__note">{emptyText}</p>
              {filtered && (
                <button
                  type="button"
                  className="galeri__btn"
                  onClick={() => {
                    setQuery('')
                    setView({ filter: 'all', q: '' })
                  }}
                >
                  Tüm fotoğrafları göster
                </button>
              )}
            </div>
          )}
          <ol className="galeri__grid">
            {items.map((m) => {
              const badge = mediaBadge(m, now, aiEnabled)
              const src = m.sizes?.w640?.url || m.url || ''
              const label = nameOf(m)
              const cat = typeof m.category === 'number' ? m.category : m.category?.id
              return (
                <li key={m.id} className="galeri__card" data-id={m.id}>
                  <button
                    type="button"
                    className="galeri__thumb"
                    ref={(el) => {
                      if (el) thumbs.current.set(m.id, el)
                      else thumbs.current.delete(m.id)
                    }}
                    onClick={() => setEditing(editing === m.id ? null : m.id)}
                    aria-expanded={editing === m.id}
                    aria-label={`${label}, ${badge.label}: metni düzenle`}
                  >
                    {/* Already-resized CDN renditions; next/image would re-proxy them. */}
                    {src && <img src={src} alt="" loading="lazy" decoding="async" />}
                    <span className="galeri__badge" data-tone={badge.tone}>
                      {badge.label}
                    </span>
                  </button>

                  <div className="galeri__text">
                    <p className="galeri__name">{label}</p>
                    <p className={m.alt ? 'galeri__alt' : 'galeri__alt galeri__alt--empty'}>{m.alt || 'Alt metin yok'}</p>
                  </div>

                  {m.status !== 'approved' && <AiFacts review={aiReview(m, tags)} />}

                  <div className="galeri__langs">
                    <MediaLocalesSync
                      id={m.id}
                      sync={m.i18nSync as I18nSync | null}
                      // The editor may hold unsaved TR text: translating now would use the saved one.
                      blocked={editing === m.id ? 'Önce metni kaydedin ya da vazgeçin.' : null}
                      buttonClassName="galeri__btn"
                      statusClassName="galeri__langs-status"
                      onDone={() => void refresh(m.id)}
                    />
                  </div>

                  {cardError[m.id] && (
                    <p className="galeri__error" role="alert">
                      {cardError[m.id]}
                    </p>
                  )}

                  {editing === m.id && (
                    <Editor
                      item={m}
                      busy={busy === m.id}
                      onCancel={() => closeEditor(m.id)}
                      onSave={async (data) => {
                        if (await patch(m.id, data)) closeEditor(m.id)
                      }}
                    />
                  )}

                  {/* #284: one primary action; the rest sit under "Daha fazla". No Sil here: it comes with #286. */}
                  <div className="galeri__actions">
                    {aiStalled(m, now, aiEnabled) && (
                      <button type="button" className="galeri__btn" disabled={busy === m.id} onClick={() => void retryAi(m.id)}>
                        {busy === m.id ? 'Sıraya alınıyor…' : 'Tekrar dene'}
                      </button>
                    )}
                    {m.status !== 'approved' && (
                      <button
                        type="button"
                        className="galeri__btn galeri__btn--primary"
                        disabled={busy === m.id}
                        onClick={() => void patch(m.id, { status: 'approved' })}
                      >
                        Onayla
                      </button>
                    )}
                    <Popup
                      className="galeri__more"
                      buttonClassName="galeri__btn"
                      button={
                        <>
                          {/* The hidden copy carries the whole name: a separate ": label" span reads as "Daha fazla : label". */}
                          <span aria-hidden="true">Daha fazla</span>
                          <span className="galeri__sr">Daha fazla: {label}</span>
                        </>
                      }
                      horizontalAlign="right"
                      size="fit-content"
                      render={({ close }) => (
                        <PopupList.ButtonGroup className="galeri__menu">
                          {m.status !== 'hidden' && (
                            <PopupList.Button
                              onClick={() => {
                                close()
                                void patch(m.id, { status: 'hidden' })
                              }}
                            >
                              Gizle
                            </PopupList.Button>
                          )}
                          <PopupList.Button href={`/admin/collections/media/${m.id}`}>Düzenle</PopupList.Button>
                          {/* A plain link: PopupList.Button's next/link would route the attachment client-side. */}
                          <a className="popup-button-list__button" href={mediaDownloadHref(m.id)} download onClick={close} aria-label={`İndir: ${label}`}>
                            İndir
                          </a>
                          {cat && (
                            <PopupList.Button
                              onClick={() => {
                                close()
                                void startSort(cat)
                              }}
                            >
                              Sırala
                            </PopupList.Button>
                          )}
                        </PopupList.ButtonGroup>
                      )}
                    />
                  </div>
                </li>
              )
            })}
          </ol>
          {hasMore && (
            <button type="button" className="galeri__btn galeri__more-btn" disabled={loadingMore} onClick={() => void showMore()}>
              {loadingMore ? 'Yükleniyor…' : 'Daha fazla göster'}
            </button>
          )}
          {counts && items.length > 0 && (
            <p className="galeri__note galeri__shown">
              {items.length} / {Math.max(counts[view.filter], items.length)} fotoğraf gösteriliyor
            </p>
          )}
        </>
      )}
    </div>
  )
}

/** #192: the AI's confidence and category check, flagged when doubtful, and the tags "Onayla" will attach. */
function AiFacts({ review }: { review: ReturnType<typeof aiReview> }) {
  if (!review) return null
  const low = review.confidence !== undefined && review.confidence < 0.5
  return (
    <div className="galeri__ai" data-doubtful={review.doubtful || undefined}>
      {review.doubtful && (
        <p className="galeri__ai-flag">
          <strong>Kontrol edin:</strong>{' '}
          {[low && 'Yapay zekâ bu fotoğraftan emin değil.', review.categoryAgrees === false && 'Fotoğraf bu kategoriye uymuyor olabilir.'].filter(Boolean).join(' ')}
        </p>
      )}
      <dl className="galeri__ai-facts">
        {review.confidence !== undefined && (
          <div>
            <dt>Yapay zekâ güveni:</dt>
            <dd>
              {percent.format(review.confidence)}
              {low && ' (düşük)'}
            </dd>
          </div>
        )}
        {review.categoryAgrees !== undefined && (
          <div>
            <dt>Kategoriye uyuyor:</dt>
            <dd>{review.categoryAgrees ? 'Evet' : 'Hayır'}</dd>
          </div>
        )}
        <div>
          <dt>Onaylayınca eklenecek etiketler:</dt>
          <dd>{review.addTags.length ? review.addTags.join(', ') : 'Yok'}</dd>
        </div>
      </dl>
    </div>
  )
}

function Editor({
  item,
  busy,
  onCancel,
  onSave,
}: {
  item: Item
  busy: boolean
  onCancel: () => void
  onSave: (data: { title: string; alt: string; status?: 'approved' }) => Promise<void>
}) {
  const [title, setTitle] = useState(item.title ?? '')
  const [alt, setAlt] = useState(item.alt ?? '')
  const first = useRef<HTMLInputElement>(null)
  useEffect(() => first.current?.focus(), [])
  return (
    <form
      className="galeri__editor"
      onSubmit={(e) => {
        e.preventDefault()
        void onSave({ title, alt })
      }}
    >
      <label className="galeri__field">
        <span>Başlık</span>
        <input ref={first} value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label className="galeri__field">
        <span>Alt metin (fotoğrafta ne görünüyor?)</span>
        <textarea value={alt} maxLength={125} rows={3} onChange={(e) => setAlt(e.target.value)} />
        <small>{alt.length} / 125</small>
      </label>
      <div className="galeri__actions">
        {item.status !== 'approved' && (
          <button
            type="button"
            className="galeri__btn galeri__btn--primary"
            disabled={busy}
            onClick={() => void onSave({ title, alt, status: 'approved' })}
          >
            Kaydet ve onayla
          </button>
        )}
        <button type="submit" className="galeri__btn" disabled={busy}>
          Kaydet
        </button>
        <button type="button" className="galeri__btn" onClick={onCancel}>
          Vazgeç
        </button>
      </div>
    </form>
  )
}
