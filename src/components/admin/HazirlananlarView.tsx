import type { AdminViewServerProps } from 'payload'
import { DefaultTemplate } from '@payloadcms/next/templates'
import { SetStepNav } from '@payloadcms/ui'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { SystemDateTimeProvider } from 'tsentials/time'

import { preparedGroups } from './kolay/prepared'
import './kolay/prepared.css'

const LIMIT = 30

/**
 * /admin/hazirlananlar (#296): the signed-in person's wizard runs, ready, in progress and failed, newest first, so a
 * draft prepared while the page was closed is found again. The admin sees every run (ai-runs read access).
 */
export async function HazirlananlarView({ initPageResult, params, searchParams }: AdminViewServerProps) {
  const { req, locale, permissions, visibleEntities } = initPageResult
  const user = req.user as { role?: string } | null
  if (!user?.role) redirect(`${req.payload.config.routes.admin}/login`)

  const runs = await req.payload.find({ collection: 'ai-runs', sort: '-createdAt', limit: LIMIT, depth: 0, overrideAccess: false, req })
  const groups = preparedGroups(runs.docs, req.payload.config.admin.components?.views ?? {}, SystemDateTimeProvider.utcNowMs(), req.payload.config.routes.admin)

  return (
    <DefaultTemplate
      i18n={req.i18n}
      locale={locale}
      params={params}
      payload={req.payload}
      permissions={permissions}
      req={req}
      searchParams={searchParams}
      user={req.user ?? undefined}
      visibleEntities={{ collections: visibleEntities?.collections, globals: visibleEntities?.globals }}
    >
      {/* #395: name this view, or the previous page's breadcrumb stays after a client navigation. */}
      <SetStepNav nav={[{ label: 'Hazırlananlar' }]} />
      <main className="prepared">
        <h1 className="prepared__title">Hazırlananlar</h1>
        {groups.length === 0 && <p className="prepared__empty">Henüz hazırlanan bir yazı yok.</p>}
        {groups.map((g) => (
          <section key={g.key} className="prepared__group" aria-labelledby={`prepared-${g.key}`}>
            <h2 id={`prepared-${g.key}`} className="prepared__heading">
              {g.title}
            </h2>
            <ul className="prepared__list">
              {g.items.map((i) => {
                const body = (
                  <>
                    <span className="prepared__topic">{i.topic}</span>
                    <span className="prepared__when">{i.when}</span>
                    {i.error && <span className="prepared__error">{i.error}</span>}
                  </>
                )
                return (
                  <li key={i.id} data-run={i.id}>
                    {i.href ? (
                      <Link className="prepared__item prepared__item--link" href={i.href} prefetch={false}>
                        {body}
                      </Link>
                    ) : (
                      <div className="prepared__item">{body}</div>
                    )}
                  </li>
                )
              })}
            </ul>
          </section>
        ))}
      </main>
    </DefaultTemplate>
  )
}
