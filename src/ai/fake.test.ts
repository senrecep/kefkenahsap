import { describe, expect, it } from 'vitest'

import { agentScript } from './fake'

// A provider prompt as the AI SDK sends it: tool results are text parts wrapped in the result markers (toolResult).
const user = (text: string) => ({ role: 'user', content: [{ type: 'text', text }] })
const tool = (toolName: string, value: unknown) => ({
  role: 'tool',
  content: [{ type: 'tool-result', toolCallId: 'x', toolName, output: { type: 'text', value: `<arac_sonucu>\n${JSON.stringify(value)}\n</arac_sonucu>` } }],
})
const call = (toolName: string) => ({ role: 'assistant', content: [{ type: 'tool-call', toolCallId: 'x', toolName, input: {} }] })
const ask = 'Mutfak fotoğraflarından ikisini sil'

describe('agentScript (#310: the fake agent the E2E drives, used only when a test set no `respond`)', () => {
  it('answers plain text to anything it has no script for', () => {
    expect(agentScript([user('Merhaba')])).toEqual({ text: 'Tamam.' })
  })

  it('"<kategori> fotoğraflarından ikisini sil": lists the categories first', () => {
    expect(agentScript([user(ask)])).toEqual({ tools: [{ toolName: 'listCategories', input: {} }] })
  })

  it('then searches that category for the asked count (Turkish case-insensitive name match)', () => {
    const cats = { items: [{ id: 3, name: 'Deck' }, { id: 7, name: 'Mutfak Dolabı' }] }
    const p = [user(ask), call('listCategories'), tool('listCategories', cats)]
    expect(agentScript(p)).toEqual({ tools: [{ toolName: 'searchMedia', input: { categoryId: 7, limit: 2 } }] })
    expect(agentScript([user('MUTFAK fotoğraflarından 3 sil'), call('listCategories'), tool('listCategories', cats)])).toEqual({
      tools: [{ toolName: 'searchMedia', input: { categoryId: 7, limit: 3 } }],
    })
  })

  it('then opens the trash card for the photos it found', () => {
    const p = [user(ask), call('listCategories'), tool('listCategories', { items: [{ id: 7, name: 'Mutfak' }] }), call('searchMedia'), tool('searchMedia', { total: 5, items: [{ id: 41 }, { id: 40 }] })]
    expect(agentScript(p)).toEqual({ tools: [{ toolName: 'trashDocs', input: { collection: 'media', ids: [41, 40] } }] })
  })

  it('ends in text after the card, or when the category or the photos are not there', () => {
    expect(agentScript([user(ask), call('trashDocs'), tool('trashDocs', { kart: { id: 1 } })])).toEqual({ text: 'Onay kartını hazırladım, onaylarsanız yapılacak.' })
    expect(agentScript([user(ask), call('listCategories'), tool('listCategories', { items: [{ id: 3, name: 'Deck' }] })])).toEqual({ text: 'Bu kategoriyi bulamadım.' })
    expect(agentScript([user(ask), call('searchMedia'), tool('searchMedia', { total: 0, items: [] })])).toEqual({ text: 'Fotoğraf bulamadım.' })
  })

  it('reads only the last request: an earlier finished one does not leak into a new ask', () => {
    const before = [user(ask), call('trashDocs'), tool('trashDocs', { kart: { id: 1 } }), { role: 'assistant', content: [{ type: 'text', text: 'Onay kartını hazırladım' }] }]
    expect(agentScript([...before, user(ask)])).toEqual({ tools: [{ toolName: 'listCategories', input: {} }] })
  })
})
