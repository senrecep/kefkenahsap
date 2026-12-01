import type { ServerProps } from 'payload'
import { CircleAlert, Clock, FilePen, FolderPlus, ImagePlus, Inbox, ListChecks, NotebookPen, Trash2, TriangleAlert, type LucideIcon } from 'lucide-react'
import Link from 'next/link'
import { SystemDateTimeProvider } from 'tsentials/time'

import { roleOf } from '@/access'
import { AssistantBox } from './kolay/AssistantBox'
import { budgetLine, homeCards, type HomeCardKey } from './kolay/home'
import { budgetUsedPct, homeCounts } from './kolay/homeData'
import './kolay/home.css'

const icons: Record<HomeCardKey, LucideIcon> = {
  addPhotos: ImagePlus,
  pending: Clock,
  leads: Inbox,
  failed: TriangleAlert,
  guide: FilePen,
  project: FolderPlus,
  categoryText: NotebookPen,
  prepared: ListChecks,
  trash: Trash2,
}
// Wider than a phone card and Chrome has no Turkish hyphenation dictionary: a soft hyphen at the syllable boundary.
const shy: Partial<Record<HomeCardKey, string>> = { failed: 'Hazırlana\u00ADmayanlar' }

/**
 * #291: dashboard for the everyday jobs (surface brief "FIRST VIEWPORT"): a greeting and big action cards with what waits.
 * Cards whose screen is not built yet stay out (src/components/admin/kolay/home.ts). #310: the assistant box sits between
 * the greeting and the cards; its chat opens in place (there is no `asistan` view yet).
 */
export async function EditorHome({ payload, user }: ServerProps) {
  if (!user) return null
  const [counts, usedPct] = await Promise.all([homeCounts(payload, user, SystemDateTimeProvider), budgetUsedPct(payload, SystemDateTimeProvider)])
  const cards = homeCards(payload.config.admin.components?.views ?? {}, counts, payload.config.routes.admin)
  const budget = budgetLine(roleOf(user), usedPct)
  const firstName = typeof user.name === 'string' ? user.name.trim().split(/\s+/)[0] : ''
  return (
    <section className="editor-home" aria-labelledby="editor-home-title">
      <h2 id="editor-home-title" className="editor-home__greeting">
        {firstName ? `Merhaba, ${firstName}` : 'Merhaba'}
      </h2>
      <AssistantBox api={payload.config.routes.api} />
      <ul className="editor-home__cards">
        {cards.map(({ key, label, href, count }) => {
          const Icon = icons[key]
          return (
            <li key={key}>
              <Link className="editor-home__card" href={href} prefetch={false} data-card={key}>
                <Icon aria-hidden size={24} strokeWidth={1.75} />
                <span className="editor-home__label">{shy[key] ?? label}</span>
                {count !== undefined && <span className={count > 0 ? 'editor-home__count editor-home__count--on' : 'editor-home__count'}>{count}</span>}
              </Link>
            </li>
          )
        })}
      </ul>
      {budget && (
        <p className={`editor-home__budget editor-home__budget--${budget.tone}`}>
          <CircleAlert aria-hidden size={24} strokeWidth={1.75} />
          {budget.text}
        </p>
      )}
    </section>
  )
}
