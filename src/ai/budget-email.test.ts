import { describe, expect, it } from 'vitest'

import { budgetAlertEmail } from './budget-email'

const site = 'https://kefkenahsap.com'
const at = new Date('2026-11-14T09:05:00Z')

describe('budgetAlertEmail (#271)', () => {
  it('80%: Turkish subject and body with the month, the amounts in Turkish format and the date', () => {
    const m = budgetAlertEmail({ threshold: 80, spentUsd: 20.256, budgetUsd: 25, at, siteUrl: site })
    expect(m.subject).toBe('AI bütçesinin %80’i kullanıldı (Kasım 2026)')
    expect(m.text).toContain('Kasım 2026 AI harcaması: 20,26 $ / 25,00 $ (%81).')
    expect(m.text).toContain('Kalan: 4,74 $.')
    expect(m.text).toContain('Bütçe dolunca AI işleri ay sonuna kadar durur.')
    expect(m.text).toContain('Tarih: 14.11.2026')
    expect(m.text).toContain(`${site}/admin/globals/aiSettings`)
    expect(m.html).toContain('20,26 $ / 25,00 $')
    expect(m.html).toContain(`${site}/admin/globals/aiSettings`)
  })

  it('100%: says the AI has stopped until the new month', () => {
    const m = budgetAlertEmail({ threshold: 100, spentUsd: 24.3, budgetUsd: 25, at: new Date('2027-01-31T22:00:00Z'), siteUrl: site })
    expect(m.subject).toBe('AI bütçesi doldu (Ocak 2027)')
    expect(m.text).toContain('Ocak 2027 AI harcaması: 24,30 $ / 25,00 $ (%97).')
    expect(m.text).toContain('Yeni AI işleri yeni ay başlayana kadar (1 Şubat 2027) durdu.')
    // Budget months are UTC: 22:00 UTC on the 31st is still January.
    expect(m.text).toContain('Tarih: 31.01.2027')
  })
})
