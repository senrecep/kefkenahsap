'use client'

import { CheckboxInput, ConfirmationModal, Popup, PopupList, toast, useModal } from '@payloadcms/ui'
import Link from 'next/link'
import type { Where } from 'payload'
import { useCallback, useEffect, useRef, useState } from 'react'

import type { Media } from '@/payload-types'
import { BULK_MAX, checkApprovable, type BulkAction } from '@/lib/media/bulk'
import { aiReview, aiStalled, fitWithin, mediaBadge, mediaWhere, PAGE_SIZE, type PhotoFilter, reorder, stillQueued, trashLabel, whereParams } from '@/lib/media/galeri'
import { createPool, dropNames, LEFTOVER_KEY, parseLeftover, runProgress, serial, UPLOAD_CONCURRENCY } from '@/lib/media/uploadPool'
import type { I18nSync } from '@/lib/media/i18nSync'
import type { TagRef } from '@/lib/media/taxonomy'
import { MediaLocalesSync } from './ai/MediaLocalesSync'
import { mediaDownloadHref } from './MediaDownload'
import { DeleteDialog, PurgeDialog, type TrashPhoto } from './PhotoTrashDialogs'
import './galeri.css'

type Option = { id: number; name: string }
type Item = Pick<
  Media,
  'id' | 'status' | 'title' | 'alt' | 'aiSuggestion' | 'aiFailure' | 'updatedAt' | 'i18nSync' | 'tags' | 'url' | 'filename' | 'sizes' | '_media_media_order' | 'category' | 'deletedAt'
>
type QueueEntry = { key: string; name: string; run: number; state: 'waiting' | 'working' | 'done' | 'error'; message?: string }
type Upload = { file: File; key: string; target: { category: number; project?: number; skipWatermark?: boolean } }
type View = { filter: PhotoFilter; category?: number; q: string }
type Page = { docs: Item[]; hasNextPage: boolean }
type BulkReport = { done: number[]; skipped: { id: number; code: string; reason: string }[]; failed: { id: number; message: string }[] }
type ReadyList = { ready: Item[]; skipped: { item: Item; reason: string }[] }

const MAX_EDGE = 2560
// #287: while a card says "Yapay zekâ hazırlıyor", its state is re-read this often (only while the tab is visible).
const POLL_MS = 5_000
const READY_FLASH_MS = 4_000
const percent = new Intl.NumberFormat('tr', { style: 'percent' })
const STORE_KEY = 'galeri.secim'
const APPROVE_ALL_MODAL = 'galeri-approve-all'
const NETWORK_ERROR = 'Bağlantı kurulamadı. İnternetinizi kontrol edip tekrar deneyin.'
// #284: pill, label, empty-state text. Labels follow the Kolay Panel state table (surface brief).
const FILTERS: [PhotoFilter, string, string][] = [
  ['all', 'Tümü', 'Henüz fotoğraf yok.'],
  ['pending', 'Onay bekleyen', 'Onay bekleyen fotoğraf yok.'],
  ['approved', 'Sitede', 'Sitede fotoğraf yok.'],
  ['hidden', 'Gizli', 'Gizli fotoğraf yok.'],
  ['uncategorized', 'Kategorisiz', 'Kategorisiz fotoğraf yok.'],
  ['trash', 'Çöp kutusu', 'Çöp kutusu boş. Sildiğiniz fotoğraflar burada 7 gün durur.'],
]
// #286: "Geri al" stays well past the 10 s an older user needs to find it, and until closed (Payload's default is 4 s).
const UNDO_MS = 30_000

/** fetch + Payload error unwrapping; throws an Error with a Turkish, user-facing message. */
async function api<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, { credentials: 'include', ...init })
  } catch {
    throw new Error(NETWORK_ERROR)
  }
  const body = await res.json().catch(() => ({}))
  // Payload errors, then our endpoints' `{ message }` (replace-hero's 409 on a pending homepage draft).
  if (!res.ok) throw new Error(body?.errors?.[0]?.message || body?.error || body?.message || 'İşlem tamamlanamadı. Tekrar deneyin.')
  return body as T
}

// #286: Payload leaves trashed photos out of every read unless trash=true (Çöp kutusu).
const trashParam = (filter: PhotoFilter) => (filter === 'trash' ? 'trash=true' : '')
const findMedia = (where: Where, rest: string, filter?: PhotoFilter) =>
  api<Page>(`/api/media?${[whereParams(where), rest, filter && trashParam(filter), 'depth=0&locale=tr'].filter(Boolean).join('&')}`)
// Inside one category the grid shows the site order; across categories the newest photos come first; the trash, the latest trashed.
const sortOf = (v: View) => (v.filter === 'trash' ? '-deletedAt' : v.category && v.filter !== 'uncategorized' ? '_media_media_order' : '-createdAt')
const loadCategory = async (id: number) => (await findMedia({ category: { equals: id } }, 'sort=_media_media_order&pagination=false')).docs

/** Per-pill totals under the chosen category and search. `locale` is required: a title/alt search fails without it. */
async function countAll(v: View): Promise<Record<PhotoFilter, number>> {
  const totals = await Promise.all(
    FILTERS.map(([filter]) =>
      api<{ totalDocs: number }>(`/api/media/count?${[whereParams(mediaWhere({ ...v, filter })), trashParam(filter), 'locale=tr'].filter(Boolean).join('&')}`).then(
        (r) => [filter, r.totalDocs] as const,
      ),
    ),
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

const nameOf = (m: Item) => m.title || m.filename || `Görsel ${m.id}`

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
  isAdmin,
  projects,
  tags,
}: {
  aiEnabled: boolean
  categories: Option[]
  isAdmin: boolean
  initialFilter: PhotoFilter
  projects: Option[]
  tags: TagRef[]
}) {
  // #216: the clock moves on every minute, so a card whose job is stuck past 15 minutes flips to the failed state.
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
  // #287: per photo, whether a tagImage job is still queued (from /api/media/ai-status); unknown until the first poll.
  const [jobs, setJobs] = useState<Record<number, boolean>>({})
  const [ready, setReady] = useState<number[]>([])
  const [announcement, setAnnouncement] = useState('')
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
  // #285: select mode is entered with the visible "Seç" button only (no long press, PLAN §15).
  const [selecting, setSelecting] = useState(false)
  const [selected, setSelected] = useState<number[]>([])
  const [bulkBusy, setBulkBusy] = useState(false)
  const [bulkNote, setBulkNote] = useState<{ text: string; problems: string[] } | null>(null)
  const [moveOpen, setMoveOpen] = useState(false)
  const [moveTo, setMoveTo] = useState<number | undefined>(categories[0]?.id)
  const [readyList, setReadyList] = useState<ReadyList | null>(null)
  // #286: the photos the Sil dialog is open for, and the one the admin's "Kalıcı sil" dialog is open for.
  const [deleting, setDeleting] = useState<TrashPhoto[] | null>(null)
  const [purging, setPurging] = useState<TrashPhoto | null>(null)
  const { openModal } = useModal()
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
    Promise.all([findMedia(mediaWhere(view), `sort=${sortOf(view)}&limit=${limit}`, view.filter), countAll(view)])
      .then(([page, totals]) => {
        if (!live) return
        setItems(page.docs)
        setJobs(stillQueued)
        setHasMore(page.hasNextPage)
        setCounts(totals)
      })
      .catch((e: Error) => live && setLoadError(e.message))
      .finally(() => live && setLoading(false))
    return () => {
      live = false
    }
  }, [view, reloads])

  // #285: a new view starts with nothing selected; a selection never reaches photos the editor cannot see.
  useEffect(() => setSelected([]), [view])

  // #285: "Tümünü onayla" covers every pending photo of this view (all pages), split by the same rule the server checks.
  // `counts` changes after every approve, so the list follows.
  // shortcut: refetches the whole pending list on every approve/hide, fine at today's volume; if the backlog grows to
  // hundreds, take the button count from a count query and fetch the list (sizes.w320 only) when the modal opens.
  useEffect(() => {
    if (view.filter !== 'pending') return setReadyList(null)
    let live = true
    findMedia(mediaWhere(view), 'pagination=false&select[status]=true&select[alt]=true&select[title]=true&select[filename]=true&select[aiSuggestion]=true&select[sizes]=true&select[url]=true')
      .then(({ docs }) => {
        if (!live) return
        const list: ReadyList = { ready: [], skipped: [] }
        for (const m of docs) {
          const r = checkApprovable(m, { onlyReady: true })
          if (r.ok) list.ready.push(m)
          else list.skipped.push({ item: m, reason: r.errors[0]!.description })
        }
        setReadyList(list)
      })
      .catch(() => live && setReadyList(null))
    return () => {
      live = false
    }
  }, [view, counts])

  const refreshCounts = useCallback(() => {
    const v = viewRef.current
    countAll(v)
      .then((totals) => viewRef.current === v && setCounts(totals))
      .catch(() => {
        // The pill numbers are a hint; the next view change reads them again.
      })
  }, [])

  // #287: the cards still waiting for the AI; polling runs only while there is one. A job writes TR first and the
  // suggestion last, without a transaction: a card with text whose job is still queued keeps polling until it is done.
  // A trashed photo shows "Çöp kutusunda", never an AI state, so the trash view does not poll.
  const busyIds = items
    .filter((m) => {
      if (view.filter === 'trash') return false
      const tone = mediaBadge(m, now, aiEnabled, jobs[m.id]).tone
      return tone === 'busy' || (tone === 'wait' && jobs[m.id] === true)
    })
    .map((m) => m.id)
    .join(',')
  useEffect(() => {
    if (!busyIds) return
    let live = true
    const poll = async () => {
      if (document.visibilityState !== 'visible') return
      try {
        const { docs } = await api<{ docs: (Item & { jobQueued: boolean })[] }>(`/api/media/ai-status?ids=${busyIds}`)
        if (!live) return
        setJobs((j) => ({ ...j, ...Object.fromEntries(docs.map((d) => [d.id, d.jobQueued])) }))
        // Only a changed photo is replaced: a new i18nSync object would restart its card's translation polling.
        setItems((list) => list.map((m) => docs.find((d) => d.id === m.id && d.updatedAt !== m.updatedAt) ?? m))
        const done = docs.filter((d) => !d.jobQueued && mediaBadge(d, Date.now(), aiEnabled, false).tone === 'wait')
        if (!done.length) return
        const ids = done.map((d) => d.id)
        setReady((r) => [...r, ...ids])
        // Not cleared on cleanup: busyIds shrinking as this card finishes re-runs the effect, and the flash must still end.
        setTimeout(() => setReady((r) => r.filter((id) => !ids.includes(id))), READY_FLASH_MS)
        setAnnouncement(`${done.map(nameOf).join(', ')}: yapay zekâ önerisi hazır, onayınızı bekliyor.`)
      } catch {
        // Offline for a moment: the next tick tries again.
      }
    }
    // Right away too: a new upload's job is committed by now, and this request kicks the job runner (see the endpoint).
    void poll()
    const timer = setInterval(poll, POLL_MS)
    document.addEventListener('visibilitychange', poll)
    return () => {
      live = false
      clearInterval(timer)
      document.removeEventListener('visibilitychange', poll)
    }
  }, [busyIds, aiEnabled])

  /** "Daha fazla göster": the next page, minus what is already on screen (see mediaWhere `exclude`). */
  async function showMore() {
    const v = view
    setLoadingMore(true)
    setLoadError('')
    try {
      const page = await findMedia(mediaWhere({ ...v, exclude: items.map((m) => m.id) }), `sort=${sortOf(v)}&limit=${PAGE_SIZE}`, v.filter)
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
      setJobs((j) => ({ ...j, [id]: true }))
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

  function toggle(id: number) {
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))
  }

  function endSelect() {
    setSelecting(false)
    setSelected([])
    setMoveOpen(false)
  }

  /**
   * #285: one bulk action over `ids`, sent in chunks of BULK_MAX; the cards update in place (none vanishes).
   * #286: a trashed or restored photo leaves the grid (it left this list for good); a trash offers "Geri al".
   */
  async function runBulk(action: BulkAction, ids: number[], category?: number) {
    if (!ids.length || bulkBusy) return
    setBulkBusy(true)
    setBulkNote(null)
    const report: BulkReport = { done: [], skipped: [], failed: [] }
    let error = ''
    try {
      for (let i = 0; i < ids.length; i += BULK_MAX) {
        const r = await api<BulkReport>('/api/media/bulk', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action, ids: ids.slice(i, i + BULK_MAX), category }),
        })
        report.done.push(...r.done)
        report.skipped.push(...r.skipped)
        report.failed.push(...r.failed)
      }
    } catch (e) {
      error = (e as Error).message
    }
    const change: Partial<Item> = action === 'category' ? { category } : { status: action === 'hide' ? 'hidden' : 'approved' }
    const leaves = action === 'trash' || action === 'restore'
    setItems((list) => (leaves ? list.filter((m) => !report.done.includes(m.id)) : list.map((m) => (report.done.includes(m.id) ? { ...m, ...change } : m))))
    const left = selected.filter((id) => !report.done.includes(id))
    setSelected(left)
    if (!left.length) setMoveOpen(false)
    const known = new Map([...items, ...(readyList?.skipped.map((s) => s.item) ?? [])].map((m) => [m.id, nameOf(m)]))
    const name = (id: number) => known.get(id) ?? `Görsel ${id}`
    const verb =
      action === 'category'
        ? `“${categories.find((c) => c.id === category)?.name ?? ''}” kategorisine taşındı`
        : action === 'hide'
          ? 'gizlendi'
          : action === 'trash'
            ? 'çöp kutusuna taşındı'
            : action === 'restore'
              ? 'geri yüklendi'
              : 'onaylandı'
    setBulkNote({
      text: [`${report.done.length} fotoğraf ${verb}.`, report.skipped.length + report.failed.length ? `${report.skipped.length + report.failed.length} fotoğraf atlandı:` : '', error]
        .filter(Boolean)
        .join(' '),
      problems: [...report.skipped.map((s) => `${name(s.id)}: ${s.reason}`), ...report.failed.map((f) => `${name(f.id)}: ${f.message}`)],
    })
    if (report.done.length) refreshCounts()
    setBulkBusy(false)
    if (action === 'trash' && report.done.length) {
      const back = report.done
      toast.success(`${back.length} fotoğraf çöp kutusuna taşındı`, {
        duration: UNDO_MS,
        classNames: { actionButton: 'galeri-toast__undo' },
        action: { label: 'Geri al', onClick: () => void undoTrash(back) },
      })
    }
  }

  /** #286: the toast's "Geri al": the same restore as Çöp kutusu, then the grid reloads with the photos back in place. */
  async function undoTrash(ids: number[]) {
    try {
      const r = await api<BulkReport>('/api/media/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'restore', ids }),
      })
      toast.success(`${r.done.length} fotoğraf geri alındı`)
    } catch (e) {
      toast.error((e as Error).message)
    }
    depth.current = Math.max(items.length + ids.length, PAGE_SIZE)
    setReloads((n) => n + 1)
  }

  /** #286: admin only; Payload's DELETE with trash=true deletes the photo and its files for good. */
  async function purge(id: number): Promise<string | null> {
    try {
      await api(`/api/media/${id}?trash=true`, { method: 'DELETE' })
    } catch (e) {
      return (e as Error).message
    }
    setPurging(null)
    setItems((list) => list.filter((m) => m.id !== id))
    setBulkNote({ text: '1 fotoğraf kalıcı olarak silindi.', problems: [] })
    refreshCounts()
    return null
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
  const trashPhoto = (m: Item): TrashPhoto => ({ id: m.id, name: nameOf(m), thumb: m.sizes?.w320?.url || m.url || '' })
  const inTrash = view.filter === 'trash'
  const filtered = view.filter !== 'all' || !!view.category || !!view.q
  const emptyText = view.q
    ? `“${view.q}” için fotoğraf bulunamadı.`
    : view.category && view.filter === 'all'
      ? 'Bu kategoride henüz fotoğraf yok.'
      : FILTERS.find(([key]) => key === view.filter)?.[2]
  const sortName = categories.find((c) => c.id === sortCat)?.name

  return (
    <div className="galeri" data-selecting={selecting || undefined}>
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

      {/* #287: one region for every card that turns ready, so a screen reader hears it once. */}
      <p className="galeri__sr" role="status" aria-live="polite">
        {announcement}
      </p>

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
              const badge = mediaBadge(m, now, aiEnabled, jobs[m.id])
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

          {items.length > 0 && (
            <div className="galeri__select-row">
              {selecting ? (
                <button type="button" className="galeri__btn" onClick={() => setSelected(items.map((m) => m.id))}>
                  Tümünü seç ({items.length})
                </button>
              ) : (
                <button
                  type="button"
                  className="galeri__btn"
                  onClick={() => {
                    setSelecting(true)
                    setEditing(null)
                    setBulkNote(null)
                  }}
                >
                  Seç
                </button>
              )}
              {!selecting && !!readyList?.ready.length && (
                <button type="button" className="galeri__btn galeri__btn--primary" disabled={bulkBusy} onClick={() => openModal(APPROVE_ALL_MODAL)}>
                  Tümünü onayla ({readyList.ready.length})
                </button>
              )}
            </div>
          )}
          {/* Always mounted so screen readers announce the bulk result. */}
          <div className="galeri__bulk-note" role="status">
            {bulkNote && (
              <>
                <p>{bulkNote.text}</p>
                {bulkNote.problems.length > 0 && (
                  <ul>
                    {bulkNote.problems.map((p) => (
                      <li key={p}>{p}</li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>
          {readyList && (
            <ConfirmationModal
              modalSlug={APPROVE_ALL_MODAL}
              className="galeri__confirm"
              heading={`${readyList.ready.length} fotoğraf onaylansın mı?`}
              body={<ApproveAllBody list={readyList} nameOf={nameOf} />}
              confirmLabel="Evet, hepsini onayla"
              confirmingLabel="Onaylanıyor…"
              cancelLabel="Vazgeç"
              onConfirm={() =>
                runBulk(
                  'approveReady',
                  readyList.ready.map((m) => m.id),
                )
              }
            />
          )}

          {deleting && (
            <DeleteDialog
              api={api}
              photos={deleting}
              onClose={() => setDeleting(null)}
              onTrash={async (ids) => {
                setDeleting(null)
                await runBulk('trash', ids)
              }}
            />
          )}
          {purging && <PurgeDialog photo={purging} onClose={() => setPurging(null)} onPurge={() => purge(purging.id)} />}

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
              const badge = inTrash ? { tone: 'muted' as const, label: 'Çöp kutusunda' } : mediaBadge(m, now, aiEnabled, jobs[m.id])
              const src = m.sizes?.w640?.url || m.url || ''
              const label = nameOf(m)
              const cat = typeof m.category === 'number' ? m.category : m.category?.id
              return (
                <li key={m.id} className="galeri__card" data-id={m.id} data-selected={(selecting && selected.includes(m.id)) || undefined} data-ready={ready.includes(m.id) || undefined}>
                  <button
                    type="button"
                    className="galeri__thumb"
                    ref={(el) => {
                      if (el) thumbs.current.set(m.id, el)
                      else thumbs.current.delete(m.id)
                    }}
                    // Çöp kutusu has no text editor: a trashed photo is restored first.
                    disabled={inTrash && !selecting}
                    onClick={() => (selecting ? toggle(m.id) : setEditing(editing === m.id ? null : m.id))}
                    aria-expanded={selecting || inTrash ? undefined : editing === m.id}
                    aria-pressed={selecting ? selected.includes(m.id) : undefined}
                    aria-label={selecting ? `${label}, ${badge.label}: seç` : inTrash ? `${label}, ${badge.label}` : `${label}, ${badge.label}: metni düzenle`}
                  >
                    {selecting && (
                      <span className="galeri__tick" aria-hidden="true">
                        {selected.includes(m.id) ? '✓' : ''}
                      </span>
                    )}
                    {/* Already-resized CDN renditions; next/image would re-proxy them. */}
                    {src && <img src={src} alt="" loading="lazy" decoding="async" />}
                    <span className="galeri__badge" data-tone={badge.tone}>
                      {badge.label}
                    </span>
                  </button>

                  <div className="galeri__text">
                    <p className="galeri__name">{label}</p>
                    <p className={m.alt ? 'galeri__alt' : 'galeri__alt galeri__alt--empty'}>{m.alt || 'Alt metin yok'}</p>
                    {inTrash && <p className="galeri__trash-left">{trashLabel(m.deletedAt, now)}</p>}
                  </div>

                  {inTrash ? (
                    <>
                      {cardError[m.id] && (
                        <p className="galeri__error" role="alert">
                          {cardError[m.id]}
                        </p>
                      )}
                      <div className="galeri__actions">
                        <button
                          type="button"
                          className="galeri__btn galeri__btn--primary"
                          disabled={bulkBusy}
                          onClick={() => void runBulk('restore', [m.id])}
                          aria-label={`Geri yükle: ${label}`}
                        >
                          Geri yükle
                        </button>
                        {/* Decision 86: only the admin deletes for good; the editor never sees the button. */}
                        {isAdmin && (
                          <button type="button" className="galeri__btn galeri__btn--danger" onClick={() => setPurging(trashPhoto(m))} aria-label={`Kalıcı sil: ${label}`}>
                            Kalıcı sil
                          </button>
                        )}
                      </div>
                    </>
                  ) : (
                    <>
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

                      {/* #284/#286 (decision 91): primary Onayla, secondary Sil (red outline, after it), the rest under "Daha fazla". */}
                      <div className="galeri__actions">
                        {aiStalled(m, now, aiEnabled, jobs[m.id]) && (
                          <button type="button" className="galeri__btn" disabled={busy === m.id} onClick={() => void retryAi(m.id)}>
                            {busy === m.id ? 'Sıraya alınıyor…' : 'Tekrar dene'}
                          </button>
                        )}
                        {m.status !== 'approved' && (
                          <button type="button" className="galeri__btn galeri__btn--primary" disabled={busy === m.id} onClick={() => void patch(m.id, { status: 'approved' })}>
                            Onayla
                          </button>
                        )}
                        <button
                          type="button"
                          className="galeri__btn galeri__btn--danger"
                          disabled={busy === m.id || bulkBusy}
                          onClick={() => setDeleting([trashPhoto(m)])}
                          aria-label={`Sil: ${label}`}
                        >
                          Sil
                        </button>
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
                    </>
                  )}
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
          {selecting && (
            <div className="galeri__bulkbar" role="region" aria-label="Toplu işlem">
              {moveOpen && (
                <form
                  className="galeri__bulk-move"
                  onSubmit={(e) => {
                    e.preventDefault()
                    void runBulk('category', selected, moveTo)
                  }}
                >
                  <label className="galeri__field">
                    <span>Taşınacak kategori</span>
                    <select value={moveTo ?? ''} onChange={(e) => setMoveTo(Number(e.target.value))}>
                      {categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button type="submit" className="galeri__btn galeri__btn--primary" disabled={bulkBusy || !selected.length || !moveTo}>
                    Taşı
                  </button>
                  <button type="button" className="galeri__btn" onClick={() => setMoveOpen(false)}>
                    Vazgeç
                  </button>
                </form>
              )}
              <div className="galeri__bulk-row">
                <p className="galeri__bulk-count">{selected.length} fotoğraf seçildi</p>
                {inTrash ? (
                  <button type="button" className="galeri__btn galeri__btn--primary" disabled={bulkBusy || !selected.length} onClick={() => void runBulk('restore', selected)}>
                    Geri yükle
                  </button>
                ) : (
                  <>
                    <button type="button" className="galeri__btn galeri__btn--primary" disabled={bulkBusy || !selected.length} onClick={() => void runBulk('approve', selected)}>
                      Onayla
                    </button>
                    <button
                      type="button"
                      className="galeri__btn galeri__bulk-wide"
                      aria-expanded={moveOpen}
                      disabled={bulkBusy || !selected.length}
                      onClick={() => setMoveOpen((o) => !o)}
                    >
                      Kategori
                    </button>
                    <button type="button" className="galeri__btn galeri__bulk-wide" disabled={bulkBusy || !selected.length} onClick={() => void runBulk('hide', selected)}>
                      Gizle
                    </button>
                    {/* Phones: Kategori and Gizle sit under "Diğer" so the bar keeps one row (surface brief §2). */}
                    <Popup
                      className="galeri__bulk-narrow"
                      buttonClassName="galeri__btn"
                      button="Diğer"
                      disabled={bulkBusy || !selected.length}
                      horizontalAlign="right"
                      verticalAlign="top"
                      size="fit-content"
                      render={({ close }) => (
                        <PopupList.ButtonGroup className="galeri__menu">
                          <PopupList.Button
                            onClick={() => {
                              close()
                              setMoveOpen(true)
                            }}
                          >
                            Kategoriye taşı
                          </PopupList.Button>
                          <PopupList.Button
                            onClick={() => {
                              close()
                              void runBulk('hide', selected)
                            }}
                          >
                            Gizle
                          </PopupList.Button>
                        </PopupList.ButtonGroup>
                      )}
                    />
                    <button
                      type="button"
                      className="galeri__btn galeri__btn--danger"
                      disabled={bulkBusy || !selected.length}
                      onClick={() => setDeleting(items.filter((m) => selected.includes(m.id)).map(trashPhoto))}
                    >
                      Sil
                    </button>
                  </>
                )}
                <button type="button" className="galeri__btn galeri__btn--icon" aria-label="Seçimi bitir" onClick={endSelect}>
                  ×
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}

/** #285: what "Tümünü onayla" will approve (a thumbnail strip) and what it leaves out, with the reason. */
function ApproveAllBody({ list, nameOf }: { list: ReadyList; nameOf: (m: Item) => string }) {
  return (
    <div className="galeri__approve-all">
      <p>Onaylanan fotoğraflar sitede görünür. Türkçe metni ve yapay zekâ önerisi hazır olanlar onaylanır.</p>
      <ul className="galeri__strip">
        {list.ready.map((m) => (
          <li key={m.id}>
            <img src={m.sizes?.w320?.url || m.url || ''} alt={nameOf(m)} loading="lazy" decoding="async" />
          </li>
        ))}
      </ul>
      {list.skipped.length > 0 && (
        <>
          <p>Bunlar atlanacak ({list.skipped.length}):</p>
          <ul className="galeri__skipped">
            {list.skipped.map(({ item, reason }) => (
              <li key={item.id}>
                {nameOf(item)}: {reason}
              </li>
            ))}
          </ul>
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
