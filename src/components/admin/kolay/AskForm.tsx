'use client'

import { Send } from 'lucide-react'
import { useEffect, useState } from 'react'

import { MAX_MESSAGE_CHARS } from '@/ai/agent/limits'
import { VoiceInputButton } from './VoiceInputButton'

/**
 * #310: the "Ne yapmak istiyorsunuz?" box (surface brief FIRST VIEWPORT, §6): a text box that dictation can fill, the
 * mic, a green Gönder. Enter sends, Shift+Enter is a new line; never while an IME (Android dictation) is composing.
 */
export function AskForm({ value, onChange, onSend, busy }: { value: string; onChange: (v: string) => void; onSend: () => void; busy?: boolean }) {
  const ready = !busy && value.trim().length > 0
  // The mic joins after hydration: its support check differs between server and browser, and on the home that
  // mismatch re-rendered the page while a card link was being tapped (the tap was lost).
  const [mounted, setMounted] = useState(false)
  useEffect(() => {
    const id = requestAnimationFrame(() => setMounted(true))
    return () => cancelAnimationFrame(id)
  }, [])
  return (
    <form
      className="kp-agent__ask"
      onSubmit={(e) => {
        e.preventDefault()
        if (ready) onSend()
      }}
    >
      <label className="kp-agent__label" htmlFor="kp-agent-input">
        Ne yapmak istiyorsunuz?
      </label>
      <div className="kp-agent__row">
        <textarea
          id="kp-agent-input"
          className="kp-agent__input"
          rows={2}
          maxLength={MAX_MESSAGE_CHARS}
          placeholder="Örnek: «Mutfak fotoğraflarından ikisini sil»"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return
            e.preventDefault()
            if (ready) onSend()
          }}
        />
        {mounted && <VoiceInputButton value={value} onChange={(t) => onChange(t.slice(0, MAX_MESSAGE_CHARS))} />}
        <button type="submit" className="kp-agent__btn kp-agent__btn--primary" disabled={!ready}>
          <Send aria-hidden size={24} strokeWidth={1.75} />
          Gönder
        </button>
      </div>
    </form>
  )
}
