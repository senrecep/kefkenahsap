'use client'

import { Mic, Square } from 'lucide-react'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'

import { mergeTranscript, micErrorMessage, speechRecognitionCtor, type SpeechResultLike } from './voice'
import './voice.css'

type Recognition = {
  lang: string
  interimResults: boolean
  continuous: boolean
  onresult: ((e: { results: ArrayLike<SpeechResultLike> }) => void) | null
  onerror: ((e: { error: string }) => void) | null
  onend: (() => void) | null
  start(): void
  stop(): void
  abort(): void
}
type RecognitionCtor = new () => Recognition

const ctor = () => (typeof window === 'undefined' ? undefined : speechRecognitionCtor<RecognitionCtor>(window as never))
const noop = () => () => {}

/**
 * #294: mic button for long text boxes (surface brief §6). Controlled: interim words go into the box as they come and
 * stay there when listening ends; it never submits. Renders nothing where the Web Speech API is missing (the
 * keyboard's own dictation still works). The accessible name stays constant; aria-pressed and the status line carry
 * the listening state.
 */
export function VoiceInputButton({ value, onChange }: { value: string; onChange: (text: string) => void }) {
  // Server and first client render say "unsupported", so hydration matches; the real check runs on the client.
  const supported = useSyncExternalStore(noop, () => Boolean(ctor()), () => false)
  const [listening, setListening] = useState(false)
  const [message, setMessage] = useState<string>()
  // The session whose results still land in the box; it stays set after a stop so Chrome's last words arrive.
  const rec = useRef<Recognition | null>(null)
  // The last text this button sent; a different `value` means the editor typed, so dictation must not overwrite it.
  const sent = useRef(value)
  // Results arrive after renders; they call the newest onChange, not the one from the tap.
  const latestOnChange = useRef(onChange)
  useEffect(() => {
    latestOnChange.current = onChange
  })
  useEffect(() => {
    const r = rec.current
    if (!r || value === sent.current) return
    r.onresult = null
    r.abort() // its onend resets the button
  }, [value])
  useEffect(() => () => rec.current?.abort(), [])

  if (!supported) return null

  const toggle = () => {
    if (listening) {
      rec.current?.stop()
      setListening(false)
      return
    }
    const Ctor = ctor()
    if (!Ctor) return
    // A stopped session may still be finishing; drop it so its late events cannot touch the new one.
    rec.current?.abort()
    const r = new Ctor()
    // The editor dictates Turkish source text whatever the admin UI locale; other languages come from auto-translate (PLAN §15.2 Faz 5).
    r.lang = 'tr-TR'
    r.interimResults = true
    r.continuous = true
    const base = value
    sent.current = value
    r.onresult = (e) => {
      if (rec.current !== r) return
      sent.current = mergeTranscript(base, e.results)
      latestOnChange.current(sent.current)
    }
    r.onerror = (e) => {
      if (rec.current === r) setMessage(micErrorMessage(e.error))
    }
    r.onend = () => {
      if (rec.current !== r) return
      rec.current = null
      setListening(false)
    }
    rec.current = r
    setMessage(undefined)
    setListening(true)
    r.start()
  }

  const Icon = listening ? Square : Mic
  return (
    <span className="kp-voice">
      <button type="button" className="kp-voice__button" aria-label="Sesle yazın" aria-pressed={listening} onClick={toggle}>
        <Icon aria-hidden size={24} strokeWidth={1.75} />
      </button>
      <span role="status" className={message && !listening ? 'kp-voice__status kp-voice__status--error' : 'kp-voice__status'}>
        {listening ? 'Dinliyorum… bitince dokunun' : (message ?? '')}
      </span>
    </span>
  )
}
