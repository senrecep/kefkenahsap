'use client'

import type { UIMessage } from 'ai'
import { History, Plus } from 'lucide-react'
import Link from 'next/link'
import { useState } from 'react'

import { AgentChat } from './AgentChat'
import type { StoredCard } from './agentChat'
import './agent.css'

type Past = { id: number; title: string; updatedAt: string }

// The business is in Istanbul: a fixed zone, so the server and the phone print the same time.
const when = new Intl.DateTimeFormat('tr-TR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Istanbul' })

/** #384: the Asistan screen: "Yeni sohbet", "Geçmiş" (own last 20 chats) and the chat itself. */
export function AsistanClient(p: { api: string; self: string; past: Past[]; current?: { id: number; conversationId: string; messages: UIMessage[] }; missing: boolean; cards: Record<number, StoredCard> }) {
  const [open, setOpen] = useState(false)
  return (
    <section className="kp-agent kp-agent--full" aria-labelledby="kp-asistan-title">
      <header className="kp-agent__head">
        <h1 id="kp-asistan-title" className="kp-agent__title">
          Asistan
        </h1>
        <div className="kp-agent__head-actions">
          {/* A full load: the same URL must still start an empty chat. */}
          <a className="kp-agent__btn" href={p.self}>
            <Plus aria-hidden size={24} strokeWidth={1.75} />
            Yeni sohbet
          </a>
          <button type="button" className="kp-agent__btn" aria-expanded={open} aria-controls="kp-asistan-history" onClick={() => setOpen((o) => !o)}>
            <History aria-hidden size={24} strokeWidth={1.75} />
            Geçmiş
          </button>
        </div>
      </header>
      {open && (
        <nav id="kp-asistan-history" className="kp-agent__history" aria-label="Geçmiş sohbetler">
          {p.past.length ? (
            <ul>
              {p.past.map((c) => (
                <li key={c.id}>
                  <Link className="kp-agent__past" href={`${p.self}?sohbet=${c.id}`} prefetch={false} aria-current={c.id === p.current?.id ? 'page' : undefined}>
                    <span className="kp-agent__past-title">{c.title}</span>
                    <span className="kp-agent__past-date">{when.format(new Date(c.updatedAt))}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="kp-agent__activity">Henüz kayıtlı sohbet yok.</p>
          )}
        </nav>
      )}
      {p.missing && (
        <p className="kp-agent__card-note kp-agent__card-note--error" role="alert">
          Bu sohbet bulunamadı. Yeni bir sohbet başlatabilirsiniz.
        </p>
      )}
      <AgentChat key={p.current?.conversationId ?? 'new'} api={p.api} id={p.current?.conversationId} initialMessages={p.current?.messages} cards={p.cards} />
    </section>
  )
}
