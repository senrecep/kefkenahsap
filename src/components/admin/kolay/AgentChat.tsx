'use client'

import { Chat, useChat } from '@ai-sdk/react'
import { DefaultChatTransport, type UIMessage } from 'ai'
import { Check, ExternalLink, Eye, Loader, RotateCcw, Trash2, TriangleAlert, Undo2 } from 'lucide-react'
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'

import { whereUsedLines } from '@/lib/media/galeri'
import { canUndo } from '@/lib/agent/undoable'
import { activityText, type Card, cardCopy, cardDeadline, type CardState, chatErrorText, receiptText, restoredCard, type StoredCard, stoppedText, toolView } from './agentChat'
import { AskForm } from './AskForm'

/**
 * The confirmation card (surface brief Signature): the server's targets, where photos are used, one consequence line,
 * "Evet, {verb}" / "Vazgeç". "Evet" is POST /api/ai/agent/confirm (no model call); "Vazgeç" changes nothing. After 10
 * minutes from its arrival (or when the server says it expired) it goes passive and "Tekrar sor" asks the same again.
 */
function ConfirmCard({ card, api, onAskAgain, initial }: { card: Card; api: string; onAskAgain: () => void; initial?: CardState }) {
  const [state, setState] = useState<CardState>(initial ?? { kind: 'open' })
  // A reopened chat's pending card keeps the server's expiry (#384); a new one counts from its arrival.
  const [deadline] = useState(() => (initial?.kind === 'open' && initial.until) || cardDeadline(Date.now()))
  const copy = cardCopy(card)
  const live = state.kind === 'open' || state.kind === 'busy' || state.kind === 'error'

  useEffect(() => {
    if (!live) return
    const t = setTimeout(() => setState({ kind: 'expired' }), Math.max(0, deadline - Date.now()))
    return () => clearTimeout(t)
  }, [live, deadline])

  const yes = async () => {
    setState({ kind: 'busy' })
    try {
      const res = await fetch(`${api}/ai/agent/confirm`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ id: card.id }) })
      const body = (await res.json().catch(() => ({}))) as { status?: string; targets?: { id: number; ok: boolean; error?: string }[]; error?: string; code?: string }
      if (res.ok && body.targets) return setState({ kind: 'done', ...receiptText(card, { status: body.status ?? '', targets: body.targets }) })
      const note = body.error ?? 'İşlem tamamlanamadı. Tekrar deneyin.'
      // A 5xx may work on a retry; any refusal (expired, changed, already done, a broken rule) closes this card.
      setState(res.status >= 500 ? { kind: 'error', note } : { kind: 'expired', note })
    } catch {
      setState({ kind: 'error', note: 'Bağlantı kurulamadı. İnternet bağlantınızı kontrol edip tekrar deneyin.' })
    }
  }

  if (state.kind === 'done')
    return (
      <>
        <div className="kp-agent__receipt" role="status">
          <p>
            <Check aria-hidden size={24} strokeWidth={1.75} />
            {state.text}
          </p>
          {state.errors.length > 0 && (
            <ul className="kp-agent__errors">
              {state.errors.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          )}
        </div>
        {/* #384: only for reversible actions, and only when something was done. */}
        {canUndo(card.tool) && state.errors.length < card.targets.length && <UndoButton id={card.id} api={api} />}
      </>
    )
  if (state.kind === 'cancelled')
    return (
      <p className="kp-agent__receipt" role="status">
        Vazgeçildi
      </p>
    )

  return (
    <article className={`kp-agent__card${copy.danger ? ' kp-agent__card--danger' : ''}${state.kind === 'expired' ? ' kp-agent__card--passive' : ''}`} aria-label={copy.title} data-card={card.id}>
      <h3 className="kp-agent__card-title">{copy.title}</h3>
      {card.targets.length > 0 && (
        <ul className="kp-agent__targets">
          {card.targets.map((t) => {
            const uses = t.uses?.length ? whereUsedLines(t.uses) : []
            return (
              <li key={`${t.collection}-${t.id}`} className="kp-agent__target">
                {t.thumb ? <img src={t.thumb} alt="" loading="lazy" decoding="async" width={64} height={64} /> : null}
                <div>
                  <p className="kp-agent__target-title">{t.title || `#${t.id}`}</p>
                  {uses.length > 0 && <p className="kp-agent__target-meta">Kullanıldığı yerler: {uses.join(', ')}</p>}
                  {t.warnings?.map((w) => (
                    <p key={w} className="kp-agent__target-meta kp-agent__target-meta--warn">
                      {w}
                    </p>
                  ))}
                  {t.goesLive && <p className="kp-agent__target-meta">Yeniden sitede görünecek</p>}
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {copy.lines.map((l) => (
        <p key={l} className="kp-agent__card-line">
          {l}
        </p>
      ))}
      {copy.consequence && <p className="kp-agent__card-line">{copy.consequence}</p>}
      {state.kind === 'expired' ? (
        <>
          <p className="kp-agent__card-note" role="status">
            <TriangleAlert aria-hidden size={24} strokeWidth={1.75} />
            {state.note ?? 'Onayın süresi doldu; hiçbir şey değişmedi.'}
          </p>
          <div className="kp-agent__actions">
            <button type="button" className="kp-agent__btn" onClick={onAskAgain}>
              <RotateCcw aria-hidden size={24} strokeWidth={1.75} />
              Tekrar sor
            </button>
          </div>
        </>
      ) : (
        <>
          {state.kind === 'error' && (
            <p className="kp-agent__card-note kp-agent__card-note--error" role="alert">
              {state.note}
            </p>
          )}
          <div className="kp-agent__actions kp-agent__actions--even">
            <button type="button" className={`kp-agent__btn ${copy.danger ? 'kp-agent__btn--danger' : 'kp-agent__btn--primary'}`} onClick={yes} disabled={state.kind === 'busy'}>
              {copy.danger ? <Trash2 aria-hidden size={24} strokeWidth={1.75} /> : <Check aria-hidden size={24} strokeWidth={1.75} />}
              {state.kind === 'busy' ? 'Yapılıyor…' : copy.yes}
            </button>
            <button type="button" className="kp-agent__btn" onClick={() => setState({ kind: 'cancelled' })} disabled={state.kind === 'busy'}>
              Vazgeç
            </button>
          </div>
        </>
      )}
    </article>
  )
}

type UndoState = { kind: 'idle' } | { kind: 'busy' } | { kind: 'card'; card: Card } | { kind: 'error'; note: string }

/**
 * #384 (decision 104): "Geri al" asks the server for the reverse of agent-actions row `id` (POST /api/ai/agent/undo).
 * It comes back as a new confirmation card: nothing changes until its "Evet". "Tekrar sor" on it offers Geri al again.
 */
function UndoButton({ id, api }: { id: number; api: string }) {
  const [state, setState] = useState<UndoState>({ kind: 'idle' })
  if (state.kind === 'card') return <ConfirmCard card={state.card} api={api} onAskAgain={() => setState({ kind: 'idle' })} />
  const go = async () => {
    setState({ kind: 'busy' })
    try {
      const res = await fetch(`${api}/ai/agent/undo`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ id }) })
      const body = (await res.json().catch(() => ({}))) as Partial<Card> & { error?: string }
      if (res.ok && typeof body.id === 'number' && body.tool && Array.isArray(body.targets))
        return setState({ kind: 'card', card: { id: body.id, tool: body.tool, args: body.args, targets: body.targets, details: body.details ?? {} } })
      setState({ kind: 'error', note: body.error ?? 'Geri alınamadı. Tekrar deneyin.' })
    } catch {
      setState({ kind: 'error', note: 'Bağlantı kurulamadı. İnternet bağlantınızı kontrol edip tekrar deneyin.' })
    }
  }
  return (
    <>
      <div className="kp-agent__actions">
        <button type="button" className="kp-agent__btn" onClick={go} disabled={state.kind === 'busy'}>
          <Undo2 aria-hidden size={24} strokeWidth={1.75} />
          {state.kind === 'busy' ? 'Hazırlanıyor…' : 'Geri al'}
        </button>
      </div>
      {state.kind === 'error' && (
        <p className="kp-agent__card-note kp-agent__card-note--error" role="alert">
          {state.note}
        </p>
      )}
    </>
  )
}

/** Surface brief §5: the first screen's suggestions; a tap sends it as the message. */
export const SUGGESTIONS = ['Onay bekleyen fotoğrafları göster', "Bebek'teki işten proje yap", 'Kategorisiz fotoğrafları düzenle', 'Yeni bir rehber yazısı']

const textOf = (m: UIMessage) =>
  m.parts
    .map((p) => (p.type === 'text' ? p.text : ''))
    .join('')
    .trim()

type Props = { api: string; first?: string; id?: string; initialMessages?: UIMessage[]; cards?: Record<number, StoredCard> }

/**
 * #310: the chat itself, loaded only after the first message (AssistantBox). Model text is plain text, never markup.
 * #384: the Asistan screen opens it empty (suggestions) or with a saved chat (`id`, `initialMessages`, and each card's
 * status as the server last saw it in `cards`).
 */
export function AgentChat({ api, first, id, initialMessages, cards }: Props) {
  // Our own Chat: useChat stops a chat it made on unmount, and React's dev double mount would abort the first message.
  const [chat] = useState(
    () => new Chat({ ...(id ? { id } : {}), messages: initialMessages ?? [], transport: new DefaultChatTransport({ api: `${api}/ai/agent`, credentials: 'same-origin' }) }),
  )
  const [openedAt] = useState(() => Date.now())
  const { messages, sendMessage, status, error } = useChat({ chat })
  const [text, setText] = useState('')
  const sent = useRef(false)
  const busy = status === 'submitted' || status === 'streaming'

  useEffect(() => {
    if (sent.current || !first) return
    sent.current = true
    void sendMessage({ text: first })
  }, [first, sendMessage])

  return (
    <div className="kp-agent__chat">
      {!first && messages.length === 0 && (
        <ul className="kp-agent__pills" aria-label="Öneriler">
          {SUGGESTIONS.map((s) => (
            <li key={s}>
              <button type="button" className="kp-agent__pill" onClick={() => void sendMessage({ text: s })}>
                {s}
              </button>
            </li>
          ))}
        </ul>
      )}
      <ol className="kp-agent__log">
        {messages.map((m, i) => {
          if (m.role === 'user')
            return (
              <li key={m.id} className="kp-agent__msg kp-agent__msg--user">
                {textOf(m)}
              </li>
            )
          // "Tekrar sor" sends the request that produced this answer again.
          const ask = messages.slice(0, i).filter((x) => x.role === 'user').at(-1)
          const stopped = stoppedText((m.metadata as { stoppedBy?: unknown } | undefined)?.stoppedBy)
          return (
            <li key={m.id} className="kp-agent__msg">
              {m.parts.map((p, j) => {
                if (p.type === 'text') return p.text.trim() ? <p key={j} className="kp-agent__text">{p.text}</p> : null
                if (!p.type.startsWith('tool-') || !('state' in p)) return null
                const name = p.type.slice('tool-'.length)
                if (p.state === 'input-streaming' || p.state === 'input-available')
                  return (
                    <p key={j} className="kp-agent__activity">
                      <Loader aria-hidden size={24} strokeWidth={1.75} />
                      {activityText(name)}
                    </p>
                  )
                if (p.state === 'output-error')
                  return (
                    <p key={j} className="kp-agent__activity">
                      Bu adım yapılamadı.
                    </p>
                  )
                if (p.state !== 'output-available') return null
                const view = toolView(name, p.output)
                if (view.kind === 'card') {
                  const saved = initialMessages?.some((x) => x.id === m.id)
                  return (
                    <ConfirmCard
                      key={j}
                      card={view.card}
                      api={api}
                      initial={saved ? restoredCard(view.card, cards?.[view.card.id], openedAt) : undefined}
                      onAskAgain={() => ask && !busy && void sendMessage({ text: textOf(ask) })}
                    />
                  )
                }
                if (view.kind === 'note')
                  return (
                    <p key={j} className="kp-agent__activity">
                      {view.text}
                    </p>
                  )
                if (view.kind === 'links')
                  return (
                    <div key={j} className="kp-agent__links">
                      {view.preview && (
                        <Link className="kp-agent__btn" href={view.preview} prefetch={false}>
                          <Eye aria-hidden size={24} strokeWidth={1.75} />
                          Önizle
                        </Link>
                      )}
                      {view.form && (
                        <Link className="kp-agent__btn" href={view.form} prefetch={false}>
                          <ExternalLink aria-hidden size={24} strokeWidth={1.75} />
                          Formda aç
                        </Link>
                      )}
                      {view.undo && <UndoButton id={view.undo} api={api} />}
                    </div>
                  )
                return null
              })}
              {stopped && <p className="kp-agent__card-note">{stopped}</p>}
            </li>
          )
        })}
      </ol>
      {busy && (
        <p className="kp-agent__activity" role="status">
          <Loader aria-hidden size={24} strokeWidth={1.75} />
          Asistan yazıyor…
        </p>
      )}
      {error && (
        <p className="kp-agent__card-note kp-agent__card-note--error" role="alert">
          <TriangleAlert aria-hidden size={24} strokeWidth={1.75} />
          {chatErrorText(error)}
        </p>
      )}
      <AskForm
        value={text}
        busy={busy}
        onChange={setText}
        onSend={() => {
          void sendMessage({ text: text.trim() })
          setText('')
        }}
      />
    </div>
  )
}
