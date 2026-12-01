import type { ServerProps } from 'payload'
import Link from 'next/link'

import { roleOf } from '@/access'
import { pendingTranslations } from '@/ai/translate/pending'
import { localeName } from '@/i18n/localeNames'

/**
 * #303 (decisions 80/86): "Çevirisi bekleyenler" on the admin dashboard. Only the admin publishes languages other than
 * Turkish, so only the admin sees it. Each row opens the document; the admin switches language, checks and publishes.
 */
export async function TranslationsPending({ payload, user }: ServerProps) {
  if (roleOf(user) !== 'admin') return null
  const r = await pendingTranslations(payload)
  if (!r.ok) {
    payload.logger.warn({ err: r.errors[0] }, 'translate: could not list pending translations')
    return null
  }
  const items = r.value
  return (
    <section className="translations-pending" aria-labelledby="translations-pending-title">
      <h2 id="translations-pending-title" className="translations-pending__title">
        Çevirisi bekleyenler ({items.length})
      </h2>
      {items.length === 0 ? (
        <p className="translations-pending__empty">Bekleyen çeviri yok.</p>
      ) : (
        <>
          <p className="translations-pending__hint">Yapay zekâ bu dilleri taslak olarak yazdı. Açın, dili seçip kontrol edin, sonra o dili yayınlayın.</p>
          <ul className="translations-pending__list">
            {items.map((p) => (
              <li key={`${p.collection}:${p.id}`} className="translations-pending__row">
                <Link href={`/admin/collections/${p.collection}/${p.id}`} prefetch={false} className="translations-pending__link">
                  {p.title || 'Başlıksız'}
                </Link>
                <span className="translations-pending__meta">
                  {String(payload.collections[p.collection]?.config.labels.singular ?? p.collection)} · {p.locales.map(localeName).join(', ')}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}
