'use client'

import { Chat, useChat } from '@ai-sdk/react'
import { DefaultChatTransport, type UIMessage } from 'ai'
import { Check, ExternalLink, Eye, Loader, RotateCcw, Trash2, TriangleAlert } from 'lucide-react'
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'

import { whereUsedLines } from '@/lib/media/galeri'
import { activityText, type Card, cardCopy, cardDeadline, chatErrorText, receiptText, stoppedText, toolView } from './agentChat'
import { AskForm } from './AskForm'

type CardState = { kind: 'open' } | { kind: 'busy' } | { kind: 'done'; text: string; errors: string[] } | { kind: 'cancelled' } | { kind: 'expired'; note?: string } | { kind: 'error'; note: string }

/**
 * The confirmation card (surface brief Signature): the server's targets, where photos are used, one consequence line,
 * "Evet, {verb}" / "Vazgeç". "Evet" is POST /api/ai/agent/confirm (no model call); "Vazgeç" changes nothing. After 10
 * minutes from its arrival (or when the server says it expired) it goes passive and "Tekrar sor" asks the same again.
 */
function ConfirmCard({ card, api, onAskAgain }: { card: Card; api: string; onAskAgain: () => void }) {
  const [state, setState] = useState<CardState>({ kind: 'open' })
  const [receivedAt] = useState(() => Date.now())
  const copy = cardCopy(card)
  const live = state.kind === 'open' || state.kind === 'busy' || state.kind === 'error'

  useEffect(() => {
    if (!live) return
    const t = setTimeout(() => setState({ kind: 'expired' }), Math.max(0, cardDeadline(receivedAt) - Date.now()))
    return () => clearTimeout(t)
  }, [live, receivedAt])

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

const textOf = (m: UIMessage) =>
  m.parts
    .map((p) => (p.type === 'text' ? p.text : ''))
    .join('')
    .trim()

/** #310: the chat itself, loaded only after the first message (AssistantBox). Model text is plain text, never markup. */
export function AgentChat({ api, first }: { api: string; first: string }) {
  // Our own Chat: useChat stops a chat it made on unmount, and React's dev double mount would abort the first message.
  const [chat] = useState(() => new Chat({ transport: new DefaultChatTransport({ api: `${api}/ai/agent`, credentials: 'same-origin' }) }))
  const { messages, sendMessage, status, error } = useChat({ chat })
  const [text, setText] = useState('')
  const sent = useRef(false)
  const busy = status === 'submitted' || status === 'streaming'

  useEffect(() => {
    if (sent.current) return
    sent.current = true
    void sendMessage({ text: first })
  }, [first, sendMessage])

  return (
    <div className="kp-agent__chat">
      <ol className="kp-agent__log" aria-live="polite">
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
                if (view.kind === 'card') return <ConfirmCard key={j} card={view.card} api={api} onAskAgain={() => ask && !busy && void sendMessage({ text: textOf(ask) })} />
                if (view.kind === 'note')
                  return (
                    <p key={j} className="kp-agent__activity">
                      {view.text}
                    </p>
                  )
                if (view.kind === 'links')
                  return (
                    <p key={j} className="kp-agent__links">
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
                    </p>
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
