import { FONT, button, emailShell, esc } from '@/lib/email/layout'

import type { AlertThreshold } from './budget'

const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık']
const usd = (n: number) => `${n.toFixed(2).replace('.', ',')} $`
const pad = (n: number) => String(n).padStart(2, '0')

/** Pure renderer for the monthly AI budget alert (#271). Dates are UTC, like the budget month. */
export function budgetAlertEmail(a: { threshold: AlertThreshold; spentUsd: number; budgetUsd: number; at: Date; siteUrl: string }) {
  const y = a.at.getUTCFullYear()
  const m = a.at.getUTCMonth()
  const month = `${MONTHS[m]} ${y}`
  const next = `1 ${MONTHS[(m + 1) % 12]} ${m === 11 ? y + 1 : y}`
  const pct = a.budgetUsd > 0 ? Math.round((a.spentUsd / a.budgetUsd) * 100) : 100
  const settings = `${a.siteUrl}/admin/globals/aiSettings`
  const subject = a.threshold === 100 ? `AI bütçesi doldu (${month})` : `AI bütçesinin %80’i kullanıldı (${month})`
  const lines = [
    `${month} AI harcaması: ${usd(a.spentUsd)} / ${usd(a.budgetUsd)} (%${pct}).`,
    a.threshold === 100
      ? `Yeni AI işleri yeni ay başlayana kadar (${next}) durdu.`
      : `Kalan: ${usd(Math.max(0, a.budgetUsd - a.spentUsd))}. Bütçe dolunca AI işleri ay sonuna kadar durur.`,
    'Bütçeyi AI Ayarları’ndan değiştirebilirsiniz.',
    `Tarih: ${pad(a.at.getUTCDate())}.${pad(m + 1)}.${y}`,
  ]
  const footer = 'Bu e-posta kefkenahsap.com yönetim panelinden otomatik gönderildi.'
  const html = emailShell({
    title: subject,
    siteUrl: a.siteUrl,
    rows:
      `<tr><td style="padding:24px 24px 8px 24px;${FONT}"><div style="font-size:22px;line-height:28px;font-weight:700;color:#1d1f1c">${esc(subject)}</div></td></tr>` +
      lines.map((l) => `<tr><td style="padding:4px 24px;${FONT};font-size:16px;line-height:24px;color:#1d1f1c">${esc(l)}</td></tr>`).join('') +
      `<tr><td style="padding:16px 24px 24px 24px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${button(settings, 'AI Ayarları’nı aç')}</table></td></tr>`,
    footer,
  })
  const text = [subject, '', ...lines, '', `AI Ayarları: ${settings}`, '', footer].join('\n')
  return { subject, html, text }
}
