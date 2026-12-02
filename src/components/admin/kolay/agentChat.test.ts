import { describe, expect, it } from 'vitest'

import { activityText, cardCopy, cardDeadline, cardIds, chatErrorText, receiptText, restoredCard, stoppedText, toolView, type Card } from './agentChat'

// Tool output exactly as toolResult writes it: JSON between the markers, "<" escaped.
const wrap = (v: unknown) => `<arac_sonucu>\n${JSON.stringify(v).replace(/</g, '\\u003c')}\n</arac_sonucu>`
const kart = {
  id: 9,
  islem: 'trashDocs',
  girdi: { collection: 'media', ids: [41, 40] },
  hedefler: [
    { collection: 'media', id: 41, title: 'Mutfak tezgâhı', thumb: 'https://cdn.example/41.webp', uses: [{ collection: 'projects', id: 5, title: 'Bebek villası', field: 'gallery' }] },
    { collection: 'media', id: 40, title: '<b>Ada</b>', uses: [] },
  ],
  ayrintilar: {},
  sonOnay: '2026-12-01T10:10:00.000Z',
}
const card = (over: Partial<Card> = {}): Card => ({ id: 9, tool: 'trashDocs', args: kart.girdi, targets: kart.hedefler, details: {}, ...over })

describe('toolView (#310: what a tool part shows in the chat)', () => {
  it('a card tool answer becomes the card, with the server-read targets (escaped "<" restored)', () => {
    expect(toolView('trashDocs', wrap({ kart, not: '…' }))).toEqual({ kind: 'card', card: card() })
    expect((toolView('trashDocs', wrap({ kart })) as { card: Card }).card.targets[1]!.title).toBe('<b>Ada</b>')
  })

  it("a tool's refusal is shown as the server wrote it", () => {
    expect(toolView('trashDocs', wrap({ hata: 'Bulunamayan kayıt: 3' }))).toEqual({ kind: 'note', text: 'Bulunamayan kayıt: 3' })
  })

  it('a draft tool gives "Önizle" / "Formda aç" only from its own admin links', () => {
    expect(toolView('createGuideDraft', wrap({ runId: 4, status: 'queued', preview: '/admin/yeni-yazi?run=4' }))).toEqual({ kind: 'links', preview: '/admin/yeni-yazi?run=4' })
    expect(toolView('updateFields', wrap({ collection: 'guides', id: 2, kept: ['title'], dropped: [], form: '/admin/collections/guides/2' }))).toEqual({
      kind: 'links',
      form: '/admin/collections/guides/2',
    })
    // Never a link to elsewhere, even if one ever got into a result.
    expect(toolView('updateFields', wrap({ form: '//evil.example/x' }))).toEqual({ kind: 'none' })
    expect(toolView('createGuideDraft', wrap({ preview: 'https://evil.example' }))).toEqual({ kind: 'none' })
    expect(toolView('createProjectDraft', wrap({ preview: null }))).toEqual({ kind: 'none' })
  })

  it('read tools and broken output show nothing of their own', () => {
    expect(toolView('searchMedia', wrap({ total: 1, items: [] }))).toEqual({ kind: 'none' })
    expect(toolView('trashDocs', 'not json')).toEqual({ kind: 'none' })
    expect(toolView('trashDocs', undefined)).toEqual({ kind: 'none' })
  })
})

describe('cardCopy (the card in the editor’s words; trash is the red one)', () => {
  it('trash', () => {
    expect(cardCopy(card())).toEqual({
      title: '2 fotoğraf çöp kutusuna taşınsın mı?',
      consequence: 'Çöp kutusuna gider, 7 gün içinde geri alabilirsiniz.',
      yes: 'Evet, çöpe at',
      danger: true,
      lines: [],
    })
  })

  it('publish and restore say what goes live', () => {
    expect(cardCopy(card({ tool: 'publish', args: { collection: 'guides', ids: [2], locale: 'tr' }, targets: [{ collection: 'guides', id: 2, title: 'Deck bakımı' }] }))).toMatchObject({
      title: '1 yazı yayınlansın mı?',
      consequence: 'Sitede herkes görecek.',
      yes: 'Evet, yayınla',
      danger: false,
    })
    const restore = card({ tool: 'restoreFromTrash', args: { collection: 'projects', ids: [1, 2] }, targets: [{ collection: 'projects', id: 1, title: 'A', goesLive: true }, { collection: 'projects', id: 2, title: 'B', goesLive: false }] })
    expect(cardCopy(restore)).toMatchObject({ title: '2 proje geri yüklensin mi?', consequence: '1 kayıt yeniden sitede görünecek.', yes: 'Evet, geri yükle' })
  })

  it('photo writes name what they write, from the server-read names and the stored text fields', () => {
    expect(cardCopy(card({ tool: 'setCategory', args: { ids: [1], category: 3 }, details: { category: { id: 3, title: 'Mutfak' } } }))).toMatchObject({
      title: '2 fotoğrafın kategorisi değişsin mi?',
      lines: ['Yeni kategori: Mutfak'],
      yes: 'Evet, değiştir',
    })
    expect(cardCopy(card({ tool: 'addTags', args: { ids: [1], tags: [4, 5] }, details: { tags: [{ id: 4, title: 'iroko' }, { id: 5, title: 'teras' }] } }))).toMatchObject({
      lines: ['Eklenecek etiketler: iroko, teras'],
      consequence: 'Fotoğrafların mevcut etiketleri kalır.',
    })
    expect(cardCopy(card({ tool: 'updateMediaFields', args: { ids: [1], data: { alt: 'Tezgâh', status: 'approved' } } }))).toMatchObject({ lines: ['Tarif: Tezgâh'] })
    expect(cardCopy(card({ tool: 'createTag', args: { name: 'iroko', axis: 'wood' }, targets: [] }))).toMatchObject({ title: '«iroko» etiketi oluşturulsun mu?', yes: 'Evet, oluştur' })
  })
})

describe('receiptText (the one line the card turns into after "Evet")', () => {
  it('all done', () => {
    expect(receiptText(card(), { status: 'executed', targets: [{ id: 41, ok: true }, { id: 40, ok: true }] })).toEqual({ text: '2 fotoğraf çöp kutusuna taşındı', errors: [] })
  })

  it('some failed: the count of what worked, and each failure by title', () => {
    expect(receiptText(card(), { status: 'failed', targets: [{ id: 41, ok: true }, { id: 40, ok: false, error: 'Önce yeni ana sayfa fotoğrafı seçin.' }] })).toEqual({
      text: '1 fotoğraf çöp kutusuna taşındı; 1 kayıt yapılamadı',
      errors: ['<b>Ada</b>: Önce yeni ana sayfa fotoğrafı seçin.'],
    })
  })
})

describe('cardDeadline (#310: the card times itself from when it arrived, not from the server clock)', () => {
  it('arrival + 10 minutes', () => {
    expect(cardDeadline(1_000)).toBe(1_000 + 600_000)
  })
})

describe('chat errors and early stops in Turkish', () => {
  it('a refused request shows the endpoint’s own Turkish text', () => {
    expect(chatErrorText(new Error(JSON.stringify({ error: 'Bu ay için yapay zekâ bütçesi doldu.', code: 'AI.BudgetExceeded' })))).toBe('Bu ay için yapay zekâ bütçesi doldu.')
  })

  it('the stream’s own Turkish error passes; anything else (network, English) becomes a fixed text', () => {
    expect(chatErrorText(new Error('Asistan şu an yanıt veremiyor. Biraz sonra tekrar deneyin.'))).toBe('Asistan şu an yanıt veremiyor. Biraz sonra tekrar deneyin.')
    expect(chatErrorText(new Error('Failed to fetch'))).toBe('Asistana ulaşılamadı. İnternet bağlantınızı kontrol edip tekrar deneyin.')
    expect(chatErrorText(new Error('{"message":"x"}'))).toBe('Asistana ulaşılamadı. İnternet bağlantınızı kontrol edip tekrar deneyin.')
  })

  it('an answer stopped between steps says why', () => {
    expect(stoppedText('AI.AgentCapReached')).toBe('Yanıt yarıda kaldı: asistanın bu ayki harcama tavanı doldu.')
    expect(stoppedText('AI.BudgetExceeded')).toBe('Yanıt yarıda kaldı: bu ayki yapay zekâ bütçesi doldu.')
    expect(stoppedText('AI.Whatever')).toBe('Yanıt yarıda kaldı: bu ayki yapay zekâ bütçesi yetmedi.')
    expect(stoppedText(null)).toBeUndefined()
  })

  it('a running tool shows one plain line', () => {
    expect(activityText('searchMedia')).toBe('Fotoğraflara bakıyorum…')
    expect(activityText('trashDocs')).toBe('Onay kartını hazırlıyorum…')
    expect(activityText('unknownTool')).toBe('Çalışıyorum…')
  })
})

describe('#384: Geri al and restored chats', () => {
  it('a guide or project draft offers "Geri al" by its audit row; other draft tools do not', () => {
    expect(toolView('createGuideDraft', wrap({ runId: 4, preview: '/admin/yeni-yazi?run=4', islem: 77 }))).toEqual({ kind: 'links', preview: '/admin/yeni-yazi?run=4', undo: 77 })
    expect(toolView('draftCategoryText', wrap({ runId: 5, preview: '/admin/kategori-metni?run=5', islem: 78 }))).toEqual({ kind: 'links', preview: '/admin/kategori-metni?run=5' })
  })

  it('cardIds: the cards of a saved chat, from its tool outputs only', () => {
    const messages = [
      { id: 'u', role: 'user', parts: [{ type: 'text', text: 'sil' }] },
      { id: 'a', role: 'assistant', parts: [{ type: 'tool-trashDocs', state: 'output-available', output: wrap({ kart }) }, { type: 'tool-searchMedia', state: 'output-available', output: wrap({ items: [] }) }] },
    ]
    expect(cardIds(messages as never)).toEqual([9])
  })

  it('restoredCard: a reopened chat shows each card as the server last saw it', () => {
    const now = Date.parse('2026-12-01T10:05:00.000Z')
    const until = '2026-12-01T10:10:00.000Z'
    const c = card()
    expect(restoredCard(c, { status: 'pending', expiresAt: until }, now)).toEqual({ kind: 'open', until: Date.parse(until) })
    expect(restoredCard(c, { status: 'pending', expiresAt: '2026-12-01T10:00:00.000Z' }, now)).toEqual({ kind: 'expired' })
    expect(restoredCard(c, { status: 'executed', expiresAt: until, result: { targets: [{ id: 41, ok: true }, { id: 40, ok: true }] } }, now)).toEqual({
      kind: 'done',
      text: '2 fotoğraf çöp kutusuna taşındı',
      errors: [],
      undo: true,
    })
    // #384: a publish of an already-live page has nothing "Geri al" could reverse, so no button.
    const pub = card({ tool: 'publish', args: { collection: 'projects', ids: [41], locale: 'tr' } })
    const live = restoredCard(pub, { status: 'executed', expiresAt: until, result: { targets: [{ id: 41, ok: true }] } }, now)
    expect(live.kind === 'done' && live.undo).toBe(false)
    const fresh = restoredCard(pub, { status: 'executed', expiresAt: until, result: { targets: [{ id: 41, ok: true, wasDraft: true }] } }, now)
    expect(fresh.kind === 'done' && fresh.undo).toBe(true)
    // Refused, expired, or purged by the nightly sweep (decision 100): passive, "Tekrar sor" stays.
    for (const row of [{ status: 'rejected', expiresAt: until }, { status: 'expired', expiresAt: until }, undefined]) expect(restoredCard(c, row, now)).toEqual({ kind: 'expired' })
  })
})
