'use client'

import { FileText } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'

import { restoreCalls, TRASH_KINDS, type TrashCollection, type TrashRef, type TrashRow } from '@/lib/trash/center'
import { api } from './api'
import { PurgeDialog } from './PhotoTrashDialogs'
import './galeri.css'

type BulkReport = { done: number[]; skipped: { id: number; reason: string }[]; failed: { id: number; message: string }[] }
type Note = { text: string; problems: string[] }
const keyOf = (r: TrashRef) => `${r.collection}:${r.id}`

/**
 * #292: Çöp kutusu (surface brief §3). A hairline list of everything in the trash with its type and days left, a green
 * "Geri yükle" per row and for the selected rows (each collection's own restore path, src/lib/trash/center.ts).
 * "Kalıcı sil" and "Çöpü boşalt" are rendered for the admin only; the server refuses them to the editor anyway.
 */
export function TrashClient({ rows: initial, failed, isAdmin }: { rows: TrashRow[]; failed: boolean; isAdmin: boolean }) {
  const router = useRouter()
  const [rows, setRows] = useState(initial)
  const [filter, setFilter] = useState<TrashCollection | 'all'>('all')
  const [selected, setSelected] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<Note | null>(null)
  const [purging, setPurging] = useState<TrashRow | 'all' | null>(null)

  // A server refresh (after "Çöpü boşalt") brings the list as it is now.
  useEffect(() => setRows(initial), [initial])

  const kinds = TRASH_KINDS.filter((k) => rows.some((r) => r.collection === k.collection))
  const active = filter !== 'all' && kinds.some((k) => k.collection === filter) ? filter : 'all'
  const shown = active === 'all' ? rows : rows.filter((r) => r.collection === active)
  // Only what the filter shows: a hidden selected row is never restored.
  const picked = shown.filter((r) => selected.includes(keyOf(r)))

  async function restore(refs: TrashRef[]) {
    if (!refs.length || busy) return
    setBusy(true)
    setNote(null)
    const done = new Set<string>()
    const problems: string[] = []
    const title = (r: TrashRef) => rows.find((x) => keyOf(x) === keyOf(r))?.title ?? `#${r.id}`
    for (const call of restoreCalls(refs)) {
      try {
        const res = await api<BulkReport>(call.path, call.init)
        if (call.path !== '/api/media/bulk') call.refs.forEach((r) => done.add(keyOf(r)))
        else {
          res.done.forEach((id) => done.add(keyOf({ collection: 'media', id })))
          for (const s of [...res.skipped.map((x) => ({ id: x.id, why: x.reason })), ...res.failed.map((x) => ({ id: x.id, why: x.message }))])
            problems.push(`${title({ collection: 'media', id: s.id })}: ${s.why}`)
        }
      } catch (e) {
        call.refs.forEach((r) => problems.push(`${title(r)}: ${(e as Error).message}`))
      }
    }
    setRows((list) => list.filter((r) => !done.has(keyOf(r))))
    setSelected((list) => list.filter((k) => !done.has(k)))
    setNote({ text: [`${done.size} öğe geri yüklendi.`, problems.length ? `${problems.length} öğe geri yüklenemedi:` : ''].filter(Boolean).join(' '), problems })
    setBusy(false)
  }

  async function purge(target: TrashRow | 'all'): Promise<string | null> {
    try {
      if (target === 'all') {
        const { deleted } = await api<{ deleted: number }>('/api/trash/empty', { method: 'POST' })
        setNote({ text: `${deleted} öğe kalıcı olarak silindi.`, problems: [] })
        setSelected([])
        router.refresh()
      } else {
        await api(`/api/${target.collection}/${target.id}?trash=true`, { method: 'DELETE' })
        setRows((list) => list.filter((r) => keyOf(r) !== keyOf(target)))
        setSelected((list) => list.filter((k) => k !== keyOf(target)))
        setNote({ text: '1 öğe kalıcı olarak silindi.', problems: [] })
      }
    } catch (e) {
      return (e as Error).message
    }
    setPurging(null)
    return null
  }

  return (
    <div className="galeri cop">
      <h1 className="galeri__title">Çöp kutusu</h1>
      <p className="galeri__note">Sildiğiniz şeyler burada 7 gün durur, sonra kendiliğinden silinir. Bu sürede geri yükleyebilirsiniz.</p>
      {failed && (
        <p className="galeri__error" role="alert">
          Çöp kutusu okunamadı. Sayfayı yenileyin.
        </p>
      )}

      <div role="status" className="galeri__bulk-note">
        {note && (
          <>
            <p>{note.text}</p>
            {note.problems.length > 0 && (
              <ul>
                {note.problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>

      {!rows.length && !failed && <p className="galeri__empty">Çöp kutusu boş. Sildiğiniz şeyler burada 7 gün durur.</p>}

      {rows.length > 0 && (
        <>
          <div className="galeri__toolbar">
            <div className="galeri__chips" role="group" aria-label="Türe göre göster">
              {[{ collection: 'all' as const, kind: 'Tümü' }, ...kinds].map((k) => (
                <button key={k.collection} type="button" className="galeri__chip" aria-pressed={active === k.collection} onClick={() => setFilter(k.collection)}>
                  {k.kind}
                  <span className="galeri__count">{k.collection === 'all' ? rows.length : rows.filter((r) => r.collection === k.collection).length}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="galeri__select-row">
            <button type="button" className="galeri__btn galeri__btn--primary" disabled={busy || !picked.length} onClick={() => void restore(picked)}>
              {busy ? 'Geri yükleniyor…' : `Seçilenleri geri yükle (${picked.length})`}
            </button>
            {isAdmin && (
              <button type="button" className="galeri__btn galeri__btn--danger" disabled={busy} onClick={() => setPurging('all')}>
                Çöpü boşalt
              </button>
            )}
          </div>

          <ul className="galeri__sortlist">
            {shown.map((r) => {
              const key = keyOf(r)
              return (
                <li key={key} className="galeri__row cop__row">
                  <label className="cop__pick">
                    <input type="checkbox" checked={selected.includes(key)} onChange={(e) => setSelected((list) => (e.target.checked ? [...list, key] : list.filter((k) => k !== key)))} />
                    <span className="galeri__sr">Seç: {r.title}</span>
                  </label>
                  {r.thumb ? (
                    <img src={r.thumb} alt="" loading="lazy" decoding="async" />
                  ) : (
                    <span className="galeri__row-blank cop__icon" aria-hidden>
                      <FileText size={28} strokeWidth={1.75} />
                    </span>
                  )}
                  <span className="galeri__row-text">
                    <strong className="cop__title">{r.title}</strong>
                    <span>
                      {r.kind} · <span className="galeri__trash-left">{r.left}</span>
                    </span>
                  </span>
                  <span className="cop__actions">
                    <button type="button" className="galeri__btn galeri__btn--primary" disabled={busy} onClick={() => void restore([r])} aria-label={`Geri yükle: ${r.title}`}>
                      Geri yükle
                    </button>
                    {isAdmin && (
                      <button type="button" className="galeri__btn galeri__btn--danger" disabled={busy} onClick={() => setPurging(r)} aria-label={`Kalıcı sil: ${r.title}`}>
                        Kalıcı sil
                      </button>
                    )}
                  </span>
                </li>
              )
            })}
          </ul>
        </>
      )}

      {purging &&
        (purging === 'all' ? (
          <PurgeDialog
            photo={{ name: '' }}
            heading="Çöp kutusu boşaltılsın mı?"
            // No count: the server empties what is in the trash now, which may be more than this list.
            body="Çöp kutusundaki her şey kalıcı olarak silinir. Bu işlem geri alınamaz."
            confirm="Çöpü boşalt"
            onPurge={() => purge('all')}
            onClose={() => setPurging(null)}
          />
        ) : (
          <PurgeDialog
            photo={{ name: purging.title }}
            {...(purging.collection === 'media' ? {} : { body: `“${purging.title}” kalıcı olarak silinir. Bu işlem geri alınamaz.` })}
            onPurge={() => purge(purging)}
            onClose={() => setPurging(null)}
          />
        ))}
    </div>
  )
}
