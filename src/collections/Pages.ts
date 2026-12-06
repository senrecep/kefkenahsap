import type { CollectionConfig } from 'payload'

import { hiddenFromEditor, isAdmin, isStaff, publishedOrStaff, staffUpdatesUntrashed } from '@/access'
import { editorPublishesDefaultLocaleOnly } from '@/access/publish'
import { notifyOnPublish, rememberLiveLocales } from '@/hooks/publishNotify'
import { slugFrom, trashedSlugGuard, validSlug } from '@/hooks/slug'
import { adminRestoresOnly, serverTrashTime } from '@/hooks/trash'
import { pageTrashEndpoints } from '@/endpoints/trash'
import { i18nSyncField, keepI18nSync, queueTranslateDoc } from '@/hooks/autoTranslate'
import { revalidateAfterChange, revalidateAfterDelete } from '@/hooks/revalidate'
import { cmsPagePath } from '@/lib/i18n/cms-pages'
import { publishEndpoint } from '@/endpoints/publish'
import { aiTranslateField, localeStatusField } from './aiFields'
import { seoField } from './seoField'

/** Simple content pages: Hakkımızda, KVKK, Çerez Politikası, Süreç. */
export const Pages: CollectionConfig = {
  slug: 'pages',
  // #282: delete = to the trash for 7 days (decision 69); the purgeTrash job (#280) deletes for good.
  trash: true,
  labels: { singular: 'Sayfa', plural: 'Sayfalar' },
  admin: {
    hidden: hiddenFromEditor,
    useAsTitle: 'title',
    defaultColumns: ['title', '_status', 'updatedAt'],
    hideAPIURL: true,
    // #265: the editor gets a Turkish-only publish button (no "Tüm dilleri yayınla"); the admin keeps Payload's.
    components: { edit: { PublishButton: '/components/admin/PublishAllButton#LocalePublishButton' }, beforeList: ['/components/admin/EditorTrashRedirect#EditorTrashRedirect'] },
    group: 'İçerik',
    livePreview: {
      url: ({ data, locale }) =>
        `${process.env.NEXT_PUBLIC_SITE_URL}${cmsPagePath(locale?.code ?? 'tr', data?.slug ?? '')}?preview=1`,
    },
  },
  endpoints: [...pageTrashEndpoints, publishEndpoint('pages')],
  hooks: { beforeOperation: [editorPublishesDefaultLocaleOnly], beforeChange: [adminRestoresOnly, serverTrashTime, trashedSlugGuard, rememberLiveLocales, keepI18nSync], afterChange: [revalidateAfterChange('pages'), notifyOnPublish, queueTranslateDoc('pages')], afterDelete: [revalidateAfterDelete('pages')] },
  // Drafts: Payload's Delete/Restore stay with the admin (decision 93); staff trash through POST /api/pages/:id/trash (decision 92).
  access: { read: publishedOrStaff, create: isStaff, update: staffUpdatesUntrashed, delete: isAdmin },
  versions: { drafts: true },
  fields: [
    i18nSyncField,
    { name: 'title', type: 'text', localized: true, required: true, label: 'Başlık' },
    localeStatusField,
    aiTranslateField,
    { name: 'slug', type: 'text', localized: true, unique: true, index: true, hooks: { beforeValidate: [slugFrom('title')] }, validate: validSlug, admin: { position: 'sidebar' } },
    { name: 'body', type: 'richText', localized: true, label: 'İçerik' },
    seoField(),
  ],
}
