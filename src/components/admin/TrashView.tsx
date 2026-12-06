import type { AdminViewServerProps, TypedUser } from 'payload'
import { DefaultTemplate } from '@payloadcms/next/templates'
import { SetStepNav } from '@payloadcms/ui'
import { redirect } from 'next/navigation'
import { SystemDateTimeProvider } from 'tsentials/time'

import { roleOf } from '@/access'
import { listTrash } from '@/lib/trash/center'
import { TrashClient } from './TrashClient'

/** /admin/cop-kutusu — #292: every content collection's trash in one list (decision 69), editor and admin. */
export async function TrashView({ initPageResult, params, searchParams }: AdminViewServerProps) {
  const { req, locale, permissions, visibleEntities } = initPageResult
  const role = roleOf(req.user)
  if (!role) redirect(`${req.payload.config.routes.admin}/login`)

  const rows = await listTrash(req.payload, req.user as TypedUser, SystemDateTimeProvider)
  if (!rows.ok) req.payload.logger.error({ err: rows.errors[0]?.description }, 'trash list failed')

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
      <SetStepNav nav={[{ label: 'Çöp kutusu' }]} />
      <TrashClient rows={rows.ok ? rows.value : []} failed={!rows.ok} isAdmin={role === 'admin'} />
    </DefaultTemplate>
  )
}
