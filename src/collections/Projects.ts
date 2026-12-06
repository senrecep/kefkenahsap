import type { CollectionConfig, FieldAccess } from 'payload'

import { isAdmin, isStaff, notForEditor, notForEditorUnlessInvalid, publishedOrStaff, staffUpdatesUntrashed } from '@/access'
import { editorPublishesDefaultLocaleOnly } from '@/access/publish'
import { linkMediaOnPublish } from '@/hooks/projectMedia'
import { notifyOnPublish, rememberLiveLocales } from '@/hooks/publishNotify'
import { slugFrom, trashedSlugGuard, validSlug } from '@/hooks/slug'
import { adminRestoresOnly, serverTrashTime } from '@/hooks/trash'
import { restoreAsDraftEndpoint } from '@/endpoints/restoreAsDraft'
import { trashEndpoints } from '@/endpoints/trash'
import { i18nSyncField, keepI18nSync, queueTranslateDoc } from '@/hooks/autoTranslate'
import { revalidateAfterChange, revalidateAfterDelete } from '@/hooks/revalidate'
import { publishEndpoint } from '@/endpoints/publish'
import { aiDraftField, aiTranslateField, localeStatusField } from './aiFields'

// Testimonial text is readable by the public only with recorded consent (API and frontend alike).
const consentedOrStaff: FieldAccess = ({ req, siblingData }) => Boolean(req.user) || Boolean(siblingData?.consentGiven)

export const Projects: CollectionConfig = {
  slug: 'projects',
  // #282: delete = to the trash for 7 days (decision 69); the purgeTrash job (#280) deletes for good.
  trash: true,
  labels: { singular: 'Proje', plural: 'Projeler' },
  admin: {
    useAsTitle: 'title',
    defaultColumns: ['title', '_status', 'categories', 'updatedAt'],
    listSearchableFields: ['title', 'slug'],
    hideAPIURL: true,
    // #265: the editor gets a Turkish-only publish button (no "Tüm dilleri yayınla"); the admin keeps Payload's.
    components: { edit: { PublishButton: '/components/admin/PublishAllButton#LocalePublishButton' }, beforeList: ['/components/admin/EditorTrashRedirect#EditorTrashRedirect'] },
    group: 'İçerik',
    livePreview: {
      url: ({ data, locale }) => {
        const code = locale?.code ?? 'tr'
        const base = code === 'tr' ? 'projeler' : 'projects'
        return `${process.env.NEXT_PUBLIC_SITE_URL}/${code}/${base}/${data?.slug ?? ''}?preview=1`
      },
    },
  },
  endpoints: [...trashEndpoints({ collection: 'projects', label: 'Proje' }), restoreAsDraftEndpoint('projects'), publishEndpoint('projects')],
  hooks: { beforeOperation: [editorPublishesDefaultLocaleOnly], beforeChange: [adminRestoresOnly, serverTrashTime, trashedSlugGuard, rememberLiveLocales, keepI18nSync], afterChange: [linkMediaOnPublish, revalidateAfterChange('projects', 'references'), notifyOnPublish, queueTranslateDoc('projects')], afterDelete: [revalidateAfterDelete('projects', 'references')] },
  // Drafts: Payload's Delete/Restore stay with the admin (decision 93); staff trash through POST /api/projects/:id/trash (decision 92).
  access: { read: publishedOrStaff, create: isStaff, update: staffUpdatesUntrashed, delete: isAdmin },
  versions: { drafts: true },
  fields: [
    i18nSyncField,
    { name: 'title', type: 'text', localized: true, required: true, label: 'Başlık' },
    localeStatusField,
    aiTranslateField,
    {
      name: 'slug',
      type: 'text',
      localized: true,
      unique: true,
      index: true,
      hooks: { beforeValidate: [slugFrom('title')] },
      validate: validSlug,
      admin: { position: 'sidebar', condition: notForEditorUnlessInvalid('slug', validSlug) },
    },
    { name: 'featured', type: 'checkbox', label: 'Öne çıkan', admin: { position: 'sidebar' } },
    {
      // Unnamed tabs are layout only: the columns stay where they were (no migration).
      type: 'tabs',
      tabs: [
        {
          label: 'Metin',
          fields: [
            { name: 'story', type: 'richText', localized: true, label: 'Hikaye (kısa)' },
            aiDraftField,
            {
              name: 'testimonial',
              type: 'group',
              label: 'Müşteri yorumu (yalnızca izinle yayınlanır)',
              fields: [
                { name: 'quote', type: 'textarea', localized: true, label: 'Yorum', access: { read: consentedOrStaff } },
                { type: 'row', fields: [
                  { name: 'author', type: 'text', label: 'Müşterinin adı', access: { read: consentedOrStaff } },
                  { name: 'role', type: 'text', localized: true, label: 'Kim olduğu (ör. ev sahibi)', access: { read: consentedOrStaff } },
                ] },
                { name: 'consentGiven', type: 'checkbox', label: 'Müşteri yayın izni verdi' },
              ],
            },
          ],
        },
        {
          label: 'Görseller',
          fields: [
            { name: 'cover', type: 'upload', relationTo: 'media', label: 'Kapak' },
            { name: 'gallery', type: 'upload', relationTo: 'media', hasMany: true, label: 'Galeri (sürükleyerek sıralayın)' },
          ],
        },
        {
          label: 'Künye',
          fields: [
            { name: 'categories', type: 'relationship', relationTo: 'categories', hasMany: true, label: 'Kategoriler' },
            { name: 'tags', type: 'relationship', relationTo: 'tags', hasMany: true, label: 'Etiketler' },
            { type: 'row', fields: [
              { name: 'city', type: 'text', label: 'İl' },
              { name: 'district', type: 'text', label: 'İlçe' },
              { name: 'region', type: 'relationship', relationTo: 'regions', label: 'Bölge' },
              { name: 'year', type: 'number', label: 'Yıl', min: 1980, max: 2100 },
            ] },
            { type: 'row', fields: [
              { name: 'areaValue', type: 'number', label: 'Alan / uzunluk', admin: { condition: notForEditor } },
              { name: 'areaUnit', type: 'select', label: 'Birim', admin: { condition: notForEditor }, options: [
                { label: 'm²', value: 'm2' }, { label: 'metre', value: 'm' }, { label: 'adet', value: 'piece' },
              ] },
              { name: 'duration', type: 'text', localized: true, label: 'Süre (ör. 3 hafta)', admin: { condition: notForEditor } },
            ] },
            { name: 'woodSpecies', type: 'relationship', relationTo: 'tags', hasMany: true, label: 'Ahşap türü',
              filterOptions: { axis: { equals: 'wood' } } },
            { name: 'finish', type: 'text', localized: true, label: 'Finish / renk' },
            { name: 'reference', type: 'relationship', relationTo: 'references', label: 'Referans', admin: { condition: notForEditor } },
            {
              name: 'mapPin',
              type: 'group',
              label: 'Yaklaşık konum (opsiyonel, tam adres değil)',
              admin: { condition: notForEditor },
              fields: [{ type: 'row', fields: [{ name: 'lat', type: 'number', label: 'Enlem' }, { name: 'lng', type: 'number', label: 'Boylam' }] }],
            },
          ],
        },
      ],
    },
  ],
}
