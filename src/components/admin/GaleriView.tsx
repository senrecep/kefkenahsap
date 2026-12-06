import type { AdminViewServerProps } from 'payload'
import { DefaultTemplate } from '@payloadcms/next/templates'
import { SetStepNav } from '@payloadcms/ui'
import { redirect } from 'next/navigation'

import { aiAvailable } from '@/ai/models'
import { MAX_WIZARD_PHOTOS } from '@/ai/wizard/runs'
import { filterFromParam, mediaWhere, openingFilter } from '@/lib/media/galeri'
import { GaleriClient } from './GaleriClient'
import { viewHref } from './kolay/tabs'

/** /admin/galeri — Fotoğraflar: mobile-first upload, review and ordering of all media (PLAN §4 "Admin deneyimi", karar 68). */
export async function GaleriView({ initPageResult, params, searchParams }: AdminViewServerProps) {
  const { req, locale, permissions, visibleEntities } = initPageResult
  const user = req.user as { role?: string } | null
  if (!user?.role) redirect(`${req.payload.config.routes.admin}/login`)

  const query = { depth: 0, limit: 200, locale: 'tr', overrideAccess: false, pagination: false, req } as const
  const [categories, projects, tags, aiSettings, pending] = await Promise.all([
    req.payload.find({ ...query, collection: 'categories', sort: '_order', select: { name: true } }),
    req.payload.find({ ...query, collection: 'projects', sort: '-updatedAt', select: { title: true } }),
    // #192: the same tag list the approve hook matches against (attachSuggestedTags), for the "will attach" preview.
    req.payload.find({ ...query, collection: 'tags', limit: 0, select: { axis: true, slug: true, name: true } }),
    req.payload.findGlobal({ slug: 'aiSettings', depth: 0, select: { enabled: true } }),
    // Karar 91: the opening pill is decided here, so the first paint already shows it.
    req.payload.count({ collection: 'media', where: mediaWhere({ filter: 'pending' }), overrideAccess: false, req }),
  ])

  const projectHref = viewHref(req.payload.config.admin.components?.views ?? {}, ['yeni-proje'], req.payload.config.routes.admin)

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
      <SetStepNav nav={[{ label: 'Fotoğraflar' }]} />
      <GaleriClient
        aiEnabled={aiAvailable(aiSettings.enabled)}
        isAdmin={user.role === 'admin'}
        projectWizard={projectHref ? { href: projectHref, max: MAX_WIZARD_PHOTOS } : undefined}
        // #291: a ?durum= link (editor home cards; ?durum=cop from Payload's media trash URLs, #286/#289) picks the pill; otherwise karar 91's opening rule.
        initialFilter={filterFromParam(searchParams?.durum) ?? openingFilter(pending.totalDocs)}
        categories={categories.docs.map((c) => ({ id: c.id, name: c.name || `#${c.id}` }))}
        projects={projects.docs.map((p) => ({ id: p.id, name: p.title || `#${p.id}` }))}
        tags={tags.docs.map((t) => ({ id: t.id, axis: t.axis, slug: t.slug ?? '', name: t.name }))}
      />
    </DefaultTemplate>
  )
}
