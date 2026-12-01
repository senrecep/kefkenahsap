'use client'

import { type ComponentType, useState } from 'react'

import { AskForm } from './AskForm'
import './agent.css'

type Chat = ComponentType<{ api: string; first: string }>

/**
 * #310: the editor home's assistant box. It turns into the chat in place on the first message. The chat (useChat, the
 * AI SDK's client part) is imported only then: never in a public bundle, and not in the home's first load either
 * (decision 83, spike #304 §5).
 */
export function AssistantBox({ api }: { api: string }) {
  const [text, setText] = useState('')
  const [first, setFirst] = useState<string>()
  const [AgentChat, setAgentChat] = useState<Chat>()
  const [failed, setFailed] = useState(false)
  const start = () => {
    setFailed(false)
    setFirst(text.trim())
    import('./AgentChat').then(
      (m) => setAgentChat(() => m.AgentChat),
      () => {
        setFirst(undefined)
        setFailed(true)
      },
    )
  }
  return (
    <section className="kp-agent" aria-label="Asistan">
      {first === undefined ? (
        <>
          <AskForm value={text} onChange={setText} onSend={start} />
          {failed && (
            <p className="kp-agent__card-note kp-agent__card-note--error" role="alert">
              Asistan açılamadı. İnternet bağlantınızı kontrol edip tekrar deneyin.
            </p>
          )}
        </>
      ) : AgentChat ? (
        <AgentChat api={api} first={first} />
      ) : (
        <p className="kp-agent__activity" role="status">
          Asistan açılıyor…
        </p>
      )}
    </section>
  )
}
