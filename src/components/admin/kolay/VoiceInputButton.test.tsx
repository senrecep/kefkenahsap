// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { VoiceInputButton } from './VoiceInputButton'

type Handler = ((e: unknown) => void) | null
class FakeRecognition {
  static last: FakeRecognition | undefined
  lang = ''
  interimResults = false
  continuous = false
  onresult: Handler = null
  onerror: Handler = null
  onend: Handler = null
  start = vi.fn()
  stop = vi.fn(() => this.onend?.({}))
  // Per spec, abort() ends the session too.
  abort = vi.fn(() => this.onend?.({}))
  constructor() {
    FakeRecognition.last = this
  }
}
const w = window as unknown as Record<string, unknown>
const result = (transcript: string, isFinal: boolean) => ({ isFinal, 0: { transcript } })

afterEach(() => {
  cleanup()
  delete w.SpeechRecognition
  delete w.webkitSpeechRecognition
  FakeRecognition.last = undefined
})

describe('VoiceInputButton', () => {
  it('renders nothing when the browser has no Web Speech API', () => {
    const { container } = render(<VoiceInputButton value="" onChange={() => {}} />)
    expect(container.innerHTML).toBe('')
  })

  it('is a named toggle button, not pressed until tapped', () => {
    w.webkitSpeechRecognition = FakeRecognition
    render(<VoiceInputButton value="" onChange={() => {}} />)
    const button = screen.getByRole('button', { name: 'Sesle yazın' })
    expect(button.getAttribute('type')).toBe('button')
    expect(button.getAttribute('aria-pressed')).toBe('false')
  })

  it('listens in Turkish with interim results and shows that it is listening', () => {
    w.SpeechRecognition = FakeRecognition
    render(<VoiceInputButton value="" onChange={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Sesle yazın' }))
    const rec = FakeRecognition.last!
    expect(rec.start).toHaveBeenCalledOnce()
    expect([rec.lang, rec.interimResults, rec.continuous]).toEqual(['tr-TR', true, true])
    expect(screen.getByRole('button', { name: 'Sesle yazın' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('status').textContent).toBe('Dinliyorum… bitince dokunun')
  })

  it('writes interim and final words after the text already in the box, and stops on the second tap', () => {
    w.SpeechRecognition = FakeRecognition
    const onChange = vi.fn()
    render(<VoiceInputButton value="Bebek’te iş." onChange={onChange} />)
    const button = screen.getByRole('button', { name: 'Sesle yazın' })
    fireEvent.click(button)
    act(() => FakeRecognition.last!.onresult?.({ results: [result('teras', true), result('deck', false)] }))
    expect(onChange).toHaveBeenLastCalledWith('Bebek’te iş. teras deck')
    fireEvent.click(button)
    expect(FakeRecognition.last!.stop).toHaveBeenCalledOnce()
    expect(button.getAttribute('aria-pressed')).toBe('false')
    expect(screen.getByRole('status').textContent).toBe('')
  })

  it('goes back to idle when the browser ends the session on its own after silence', () => {
    w.SpeechRecognition = FakeRecognition
    render(<VoiceInputButton value="" onChange={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Sesle yazın' }))
    act(() => FakeRecognition.last!.onend?.({}))
    expect(screen.getByRole('button', { name: 'Sesle yazın' }).getAttribute('aria-pressed')).toBe('false')
  })

  it('says in plain Turkish what to do when microphone permission is refused', () => {
    w.SpeechRecognition = FakeRecognition
    render(<VoiceInputButton value="" onChange={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Sesle yazın' }))
    act(() => {
      FakeRecognition.last!.onerror?.({ error: 'not-allowed' })
      FakeRecognition.last!.onend?.({})
    })
    expect(screen.getByRole('status').textContent).toBe('Mikrofon izni verilmedi. Adres çubuğunun başındaki simgeye tıklayıp mikrofona izin verin.')
  })

  it('stops listening when the editor types in the box, so later speech cannot overwrite the edit', () => {
    w.SpeechRecognition = FakeRecognition
    const onChange = vi.fn()
    const { rerender } = render(<VoiceInputButton value="Ön" onChange={onChange} />)
    fireEvent.click(screen.getByRole('button', { name: 'Sesle yazın' }))
    const rec = FakeRecognition.last!
    act(() => rec.onresult?.({ results: [result('teras', true)] }))
    expect(onChange).toHaveBeenLastCalledWith('Ön teras')
    rerender(<VoiceInputButton value="Ön teras" onChange={onChange} />)
    expect(rec.abort).not.toHaveBeenCalled()
    rerender(<VoiceInputButton value="Ön teras, elle düzeltme" onChange={onChange} />)
    expect(rec.abort).toHaveBeenCalledOnce()
    act(() => rec.onresult?.({ results: [result('teras', true), result('deck', true)] }))
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Sesle yazın' }).getAttribute('aria-pressed')).toBe('false')
  })

  it('starts a new session on a tap while the stopped one is still finishing, and the old end does not reset it', () => {
    w.SpeechRecognition = FakeRecognition
    const onChange = vi.fn()
    render(<VoiceInputButton value="" onChange={onChange} />)
    const button = screen.getByRole('button', { name: 'Sesle yazın' })
    fireEvent.click(button)
    const first = FakeRecognition.last!
    first.stop.mockImplementation(() => {}) // Chrome delivers the last results before onend
    fireEvent.click(button)
    act(() => first.onresult?.({ results: [result('son söz', true)] }))
    expect(onChange).toHaveBeenLastCalledWith('son söz')
    fireEvent.click(button)
    const second = FakeRecognition.last!
    expect(second).not.toBe(first)
    expect(second.start).toHaveBeenCalledOnce()
    act(() => first.onend?.({}))
    expect(button.getAttribute('aria-pressed')).toBe('true')
  })

  it('aborts the recognition when the box goes away', () => {
    w.SpeechRecognition = FakeRecognition
    const { unmount } = render(<VoiceInputButton value="" onChange={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Sesle yazın' }))
    unmount()
    expect(FakeRecognition.last!.abort).toHaveBeenCalledOnce()
  })
})
