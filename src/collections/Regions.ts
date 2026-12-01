import type { CollectionConfig } from 'payload'

import { hiddenFromEditor, isAdmin, isStaff, publishedOrStaff, staffUpdatesUntrashed } from '@/access'
import { editorPublishesDefaultLocaleOnly } from '@/access/publish'
import { notifyOnPublish, rememberLiveLocales } from '@/hooks/publishNotify'
import { slugFrom, trashedSlugGuard, validSlug } from '@/hooks/slug'
import { adminRestoresOnly, serverTrashTime } from '@/hooks/trash'
import { trashEndpoints } from '@/endpoints/trash'
import { i18nSyncField, keepI18nSync, queueTranslateDoc } from '@/hooks/autoTranslate'
import { revalidateAfterChange, revalidateAfterDelete } from '@/hooks/revalidate'

/**
 * Bölge sayfaları (/tr/bolgeler/<slug>, /en/areas/<slug>; decision #25). The body is written by hand, never templated.
 * Projects join here through their own "Bölge" field. A region is indexed only once it passes the publish gate
 * (src/lib/regions/gate.ts: ≥3 published projects + ≥250 words); otherwise the page is noindex and unlisted.
 */
export const Regions: CollectionConfig = {
  slug: 'regions',
  // #282: delete = to the trash for 7 days (decision 69); the purgeTrash job (#280) deletes for good.
  trash: true,
  labels: { singular: 'Bölge', plural: 'Bölgeler' },
  admin: {
    hidden: hiddenFromEditor,
    useAsTitle: 'name',
    defaultColumns: ['name', 'updatedAt', '_status'],
    group: 'İçerik',
    hideAPIURL: true,
    // #265: the editor gets a Turkish-only publish button (no "Tüm dilleri yayınla"); the admin keeps Payload's.
    components: { edit: { PublishButton: '/components/admin/PublishAllButton#LocalePublishButton' }, beforeList: ['/components/admin/EditorTrashRedirect#EditorTrashRedirect'] },
    description: 'En az 3 yayında proje ve 250 kelimelik kendi metni olan bölge arama motorlarına açılır; diğerleri gizli (noindex) kalır.',
    livePreview: {
      url: ({ data, locale }) => {
        const code = locale?.code ?? 'tr'
        return `${process.env.NEXT_PUBLIC_SITE_URL}/${code}/${code === 'tr' ? 'bolgeler' : 'areas'}/${data?.slug ?? ''}?preview=1`
      },
    },
  },
  endpoints: trashEndpoints({ collection: 'regions', label: 'Bölge' }),
  hooks: { beforeOperation: [editorPublishesDefaultLocaleOnly], beforeChange: [adminRestoresOnly, serverTrashTime, trashedSlugGuard, rememberLiveLocales, keepI18nSync], afterChange: [revalidateAfterChange('regions'), notifyOnPublish, queueTranslateDoc('regions')], afterDelete: [revalidateAfterDelete('regions')] },
  // Drafts: Payload's Delete/Restore stay with the admin (decision 93); staff trash through POST /api/regions/:id/trash (decision 92).
  access: { read: publishedOrStaff, create: isStaff, update: staffUpdatesUntrashed, delete: isAdmin },
  versions: { drafts: true },
  fields: [
    i18nSyncField,
    { name: 'name', type: 'text', localized: true, required: true, label: 'Bölge adı' },
    {
      name: 'slug',
      type: 'text',
      localized: true,
      unique: true,
      index: true,
      hooks: { beforeValidate: [slugFrom('name')] },
      validate: validSlug,
      admin: { position: 'sidebar', description: 'Boş bırakılırsa addan üretilir.' },
    },
    { name: 'body', type: 'richText', localized: true, label: 'Metin (elle yazılır, en az 250 kelime)' },
    { name: 'projects', type: 'join', collection: 'projects', on: 'region', label: 'Projeler (projenin "Bölge" alanından)' },
  ],
}
