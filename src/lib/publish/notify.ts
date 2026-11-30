import type { PayloadRequest } from 'payload'
import { Err } from 'tsentials/errors'
import { ResultAsync } from 'tsentials/result'

import { localeName } from '@/i18n/localeNames'
import { routing } from '@/i18n/routing'
import { FONT, button, emailShell, esc } from '@/lib/email/layout'
import { publishedLocales } from '@/lib/i18n/published'

type Doc = Record<string, unknown> | null | undefined
const at = (doc: Doc, key: string, locale: string) => (doc?.[key] as Record<string, string | null> | null | undefined)?.[locale]

/** Locales live on the site, from a `locale=all` read of the main (published) doc: the site's own rule (slug + title). */
export const liveLocales = (doc: Doc, titleKey: string) =>
  doc?._status === 'published'
    ? publishedLocales(Object.fromEntries(routing.locales.map((l) => [l, { slug: at(doc, 'slug', l), title: at(doc, titleKey, l) }])))
    : []

/** Locales that went live with this save (#266): a first publish, or a language published later (TR live, then EN). */
export const newlyLive = (before: readonly string[], after: readonly string[]) => after.filter((l) => !before.includes(l))

export type PublishNotice = {
  kind: string
  title: string
  by: string
  locales: string[]
  pages: { locale: string; url: string }[]
  adminUrl: string
}

/** Pure renderer of the publish notification to the owner. Titles and names are admin input and are escaped. */
export function publishEmail(n: PublishNotice, siteUrl: string): { subject: string; html: string; text: string } {
  const langs = n.locales.map(localeName).join(', ')
  const subject = `Yayınlandı: ${n.kind} — ${n.title} (${langs})`
  const rows: [string, string][] = [
    ['Ne', `${n.kind}: ${n.title}`],
    ['Kim', n.by],
    ['Dil', langs],
  ]
  const detail = rows
    .map(
      ([k, v]) =>
        `<tr><td valign="top" width="96" style="padding:10px 12px 10px 0;border-top:1px solid #e4e1da;${FONT};font-size:14px;line-height:20px;color:#5c5f58">${k}</td>` +
        `<td valign="top" style="padding:10px 0;border-top:1px solid #e4e1da;${FONT};font-size:15px;line-height:22px;color:#1d1f1c;word-break:break-word">${esc(v)}</td></tr>`,
    )
    .join('')
  const pageLabel = (locale: string) => (n.pages.length > 1 ? `Sayfayı aç (${localeName(locale)})` : 'Sayfayı aç')
  const buttons = [...n.pages.map((p) => button(p.url, pageLabel(p.locale))), button(n.adminUrl, 'Panelde aç', true)]
  const footer = 'Bu e-posta kefkenahsap.com yönetim panelinden otomatik gönderildi.'

  const html = emailShell({
    title: subject,
    siteUrl,
    rows:
      `<tr><td style="padding:24px 24px 8px 24px;${FONT}">` +
      `<div style="font-size:22px;line-height:28px;font-weight:700;color:#1d1f1c">${esc(n.title)}</div>` +
      `<div style="font-size:16px;line-height:24px;color:#5c5f58;padding-top:2px">${esc(n.kind)} yayınlandı</div>` +
      `</td></tr>` +
      `<tr><td style="padding:16px 24px 8px 24px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${buttons.join('')}</table></td></tr>` +
      `<tr><td style="padding:8px 24px 24px 24px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${detail}</table></td></tr>`,
    footer,
  })
  const text = [
    subject,
    '',
    ...rows.map(([k, v]) => `${k}: ${v}`),
    '',
    ...n.pages.map((p) => `${pageLabel(p.locale)}: ${p.url}`),
    `Panelde aç: ${n.adminUrl}`,
    '',
    footer,
  ].join('\n')
  return { subject, html, text }
}

/**
 * Decision 72 (#266): tell the owner something went live. The publish hook calls it; publishes outside the publishDoc
 * seam (e.g. the home hero swap) call it directly. Best effort: skipped (and logged) without a recipient or Resend,
 * a send failure is a Result failure the caller logs, never a thrown error that would roll the publish back.
 */
export function notifyPublished(a: {
  req: PayloadRequest
  kind: string
  title: string
  locales: string[]
  /** Site-relative page path per newly live locale. */
  paths: Record<string, string>
  /** Site-relative admin path, e.g. /admin/collections/guides/7. */
  adminPath: string
}): ResultAsync<void> {
  const to = process.env.PUBLISH_NOTIFY_EMAIL || process.env.LEADS_NOTIFY_EMAIL
  const log = a.req.payload.logger
  if (!to || !process.env.RESEND_API_KEY) {
    log.warn({ kind: a.kind, adminPath: a.adminPath }, 'publish notification skipped: no recipient or RESEND_API_KEY')
    return ResultAsync.success(undefined)
  }
  const site = process.env.NEXT_PUBLIC_SITE_URL ?? ''
  const user = a.req.user as { name?: string | null; email?: string | null } | null | undefined
  const notice: PublishNotice = {
    kind: a.kind,
    title: a.title,
    by: user?.name || user?.email || 'Sistem',
    locales: a.locales,
    pages: a.locales.filter((l) => a.paths[l]).map((l) => ({ locale: l, url: `${site}${a.paths[l]}` })),
    adminUrl: `${site}${a.adminPath}`,
  }
  return ResultAsync.try(
    async () => {
      await a.req.payload.sendEmail({ to, ...publishEmail(notice, site) })
    },
    (e) => Err.unexpected('Publish.NotifyFailed', String((e as Error)?.message ?? e)),
  )
}
