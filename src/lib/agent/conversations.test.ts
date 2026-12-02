import type { UIMessage } from 'ai'
import { describe, expect, it } from 'vitest'

import { MAX_MESSAGE_CHARS } from '@/ai/agent/limits'

import { MAX_SAVED_MESSAGES, nextHistory } from './conversations'

const user = (id: string, text: string): UIMessage => ({ id, role: 'user', parts: [{ type: 'text', text }] })
const reply = (id: string, text: string): UIMessage => ({ id, role: 'assistant', parts: [{ type: 'text', text }] })

describe('nextHistory (#384): what a saved chat becomes after an answer', () => {
  it('the stored row + the new user text + the server reply; nothing else from the client is kept', () => {
    const stored = [user('u1', 'Merhaba'), reply('a1', 'Tamam.')]
    const sent: UIMessage = {
      id: 'u2',
      role: 'user',
      parts: [{ type: 'text', text: 'Teşekkürler' }, { type: 'file', mediaType: 'image/png', url: 'data:image/png;base64,AAAA' }],
    }
    expect(nextHistory(stored, sent, reply('a2', 'Rica ederim.'))).toEqual([...stored, user('u2', 'Teşekkürler'), reply('a2', 'Rica ederim.')])
  })

  it('the user message is rebuilt clean: string text only, cut to the message limit, a short id (else a new one)', () => {
    const sent = { id: 'x'.repeat(500), role: 'user', parts: [{ type: 'text', text: 'Mer', junk: 'y'.repeat(1000) }, { type: 'text', text: { not: 'text' } }, { type: 'text', text: 'haba' }] }
    const [saved] = nextHistory([], sent as never, reply('a', 'ok'))
    expect(saved).toEqual({ id: expect.stringMatching(/^[\w-]{1,64}$/), role: 'user', parts: [{ type: 'text', text: 'Merhaba' }] })
    const long = nextHistory([], user('u1', 'ç'.repeat(MAX_MESSAGE_CHARS + 50)), reply('a', 'ok'))[0]!
    expect((long.parts[0] as { text: string }).text).toHaveLength(MAX_MESSAGE_CHARS)
    expect(long.id).toBe('u1')
  })

  it('a user message the row already has (sent again) drops what came after it, so nothing is doubled', () => {
    const stored = [user('u1', 'Merhaba'), reply('a1', 'Tamam.'), user('u2', 'Sil'), reply('a2', 'Kart açtım.')]
    expect(nextHistory(stored, user('u2', 'Sil'), reply('a3', 'Yeni kart.'))).toEqual([user('u1', 'Merhaba'), reply('a1', 'Tamam.'), user('u2', 'Sil'), reply('a3', 'Yeni kart.')])
  })

  it(`keeps the last ${MAX_SAVED_MESSAGES} messages`, () => {
    const stored = Array.from({ length: MAX_SAVED_MESSAGES }, (_, i) => user(`m${i}`, `${i}`))
    const out = nextHistory(stored, user('new', 'son'), reply('r', 'ok'))
    expect(out).toHaveLength(MAX_SAVED_MESSAGES)
    expect(out.at(-1)!.id).toBe('r')
    expect(out[0]!.id).toBe('m2')
  })
})
