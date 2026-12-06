import type { AdminViewServerProps } from 'payload'
import { DefaultTemplate } from '@payloadcms/next/templates'
import { SetStepNav } from '@payloadcms/ui'
import type { UIMessage } from 'ai'
import { redirect } from 'next/navigation'

import { positiveId } from '@/ai/guard'
import { cardIds, type StoredCard } from './kolay/agentChat'
import { AsistanClient } from './kolay/AsistanClient'

const one = (v: unknown) => (Array.isArray(v) ? v[0] : v)
/** Surface brief §5: Geçmiş lists the last 20 chats. */
const HISTORY = 20

/**
 * /admin/asistan (#384, decision 104): the full-screen assistant. Geçmiş = the person's own last 20 chats (read with
 * their access: a chat is only ever its owner's); `?sohbet=<id>` reopens one, each card as the server last saw it.
 */
export async function AsistanView({ initPageResult, params, searchParams }: AdminViewServerProps) {
  const { req, locale, permissions, visibleEntities } = initPageResult
  const { payload } = req
  const admin = payload.config.routes.admin
  if (!(req.user as { role?: string } | null)?.role) redirect(`${admin}/login`)
  const as = { depth: 0, overrideAccess: false, req } as const

  const past = await payload.find({ collection: 'agent-conversations', sort: '-updatedAt', limit: HISTORY, pagination: false, select: { title: true, updatedAt: true }, ...as })
  const chatId = positiveId(one(searchParams?.sohbet))
  const chat = chatId ? await payload.findByID({ collection: 'agent-conversations', id: chatId, disableErrors: true, ...as }) : null
  const messages = (chat?.messages ?? []) as UIMessage[]
  const ids = cardIds(messages)
  // agent-actions is admin-read; only this person's own cards are read here.
  const rows = ids.length
    ? await payload.find({
        collection: 'agent-actions',
        where: { and: [{ id: { in: ids } }, { user: { equals: req.user!.id } }] },
        depth: 0,
        pagination: false,
        select: { status: true, expiresAt: true, result: true },
      })
    : { docs: [] }
  const cards = Object.fromEntries(rows.docs.map((r) => [r.id, { status: r.status, expiresAt: r.expiresAt, result: r.result } satisfies StoredCard]))

  return (
    <DefaultTemplate
      i18n={req.i18n}
      locale={locale}
      params={params}
      payload={payload}
      permissions={permissions}
      req={req}
      searchParams={searchParams}
      user={req.user ?? undefined}
      visibleEntities={{ collections: visibleEntities?.collections, globals: visibleEntities?.globals }}
    >
      {/* #395: name this view, or the previous page's breadcrumb stays after a client navigation. */}
      <SetStepNav nav={[{ label: 'Asistan' }]} />
      <AsistanClient
        api={payload.config.routes.api}
        self={`${admin}/asistan`}
        past={past.docs.map((d) => ({ id: d.id, title: d.title, updatedAt: d.updatedAt }))}
        current={chat ? { id: chat.id, conversationId: chat.conversationId, messages } : undefined}
        missing={Boolean(chatId && !chat)}
        cards={cards}
      />
    </DefaultTemplate>
  )
}
