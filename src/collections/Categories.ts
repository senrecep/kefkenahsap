import type { CollectionConfig } from 'payload'

import { isAdmin, isStaff, notForEditor, notForEditorUnlessInvalid, publishedOrStaff, staffUpdatesUntrashed } from '@/access'
import { categoryTrashEndpoints } from '@/endpoints/trash'
import { editorPublishesDefaultLocaleOnly } from '@/access/publish'
import { notifyOnPublish, rememberLiveLocales } from '@/hooks/publishNotify'
import { slugFrom, trashedSlugGuard, validSlug } from '@/hooks/slug'
import { RESERVED_CATEGORY_SLUGS } from '@/lib/slug'
import { i18nSyncField, keepI18nSync, queueTranslateDoc } from '@/hooks/autoTranslate'
import { revalidateAfterChange, revalidateAfterDelete } from '@/hooks/revalidate'
import { adminRestoresOnly, serverTrashTime } from '@/hooks/trash'
import { publishEndpoint } from '@/endpoints/publish'
import { aiTranslateField, localeStatusField } from './aiFields'
import { seoField } from './seoField'

// An unchanged slug passes: before categories-rename.ts runs, the renamed category still holds its old (now reserved) slug.
const categorySlug = (v: unknown, { previousValue }: { previousValue?: unknown }) =>
  typeof v === 'string' && v !== previousValue && RESERVED_CATEGORY_SLUGS.has(v) ? 'Bu adres sitede başka bir sayfaya ait; farklı bir slug seçin.' : validSlug(v)

export const Categories: CollectionConfig = {
  slug: 'categories',
  // #281: delete = to the trash for 7 days (decision 69); the purgeTrash job (#280) deletes for good.
  trash: true,
  labels: { singular: 'Kategori', plural: 'Kategoriler' },
  admin: {
    useAsTitle: 'name',
    defaultColumns: ['name', '_status', 'updatedAt'],
    listSearchableFields: ['name', 'slug'],
    hideAPIURL: true,
    // #265: the editor gets a Turkish-only publish button (no "Tüm dilleri yayınla"); the admin keeps Payload's.
    components: { edit: { PublishButton: '/components/admin/PublishAllButton#LocalePublishButton' }, beforeList: ['/components/admin/EditorTrashRedirect#EditorTrashRedirect'] },
    group: 'İçerik',
    livePreview: {
      url: ({ data, locale }) =>
        `${process.env.NEXT_PUBLIC_SITE_URL}/${locale?.code ?? 'tr'}/${data?.slug ?? ''}?preview=1`,
    },
  },
  endpoints: [...categoryTrashEndpoints, publishEndpoint('categories')],
  hooks: {
    beforeOperation: [editorPublishesDefaultLocaleOnly],
    beforeChange: [adminRestoresOnly, serverTrashTime, trashedSlugGuard, rememberLiveLocales, keepI18nSync],
    afterChange: [revalidateAfterChange('categories', 'media'), notifyOnPublish, queueTranslateDoc('categories')],
    afterDelete: [revalidateAfterDelete('categories', 'media')],
  },
  // Drafts: Payload's trash PATCH re-saves the latest (EN AI) draft into the main row, so its Delete/Restore stay with the
  // admin (decision 93); staff trash through POST /api/categories/:id/trash, which writes only deleted_at (decision 92).
  access: { read: publishedOrStaff, create: isStaff, update: staffUpdatesUntrashed, delete: isAdmin },
  orderable: true,
  versions: { drafts: true },
  fields: [
    i18nSyncField,
    { name: 'name', type: 'text', localized: true, required: true, label: 'Ad' },
    localeStatusField,
    aiTranslateField,
    {
      name: 'slug',
      type: 'text',
      localized: true,
      unique: true,
      index: true,
      hooks: { beforeValidate: [slugFrom('name')] },
      validate: categorySlug,
      admin: { position: 'sidebar', description: 'Boş bırakılırsa addan üretilir.', condition: notForEditorUnlessInvalid('slug', (v) => categorySlug(v, {})) },
    },
    {
      // Unnamed tabs are layout only: the columns stay where they were (no migration).
      type: 'tabs',
      tabs: [
        {
          label: 'Metin',
          fields: [
            { name: 'shortDesc', type: 'textarea', localized: true, label: 'Kısa açıklama (cevap-önce giriş)' },
            { name: 'body', type: 'richText', localized: true, label: 'Açıklama (300–600 kelime)' },
            {
              name: 'faq',
              type: 'array',
              label: 'Sık sorulan sorular',
              labels: { singular: 'Soru', plural: 'Sorular' },
              localized: true,
              fields: [
                { name: 'q', type: 'text', required: true, label: 'Soru' },
                { name: 'a', type: 'textarea', required: true, label: 'Cevap' },
              ],
            },
          ],
        },
        {
          label: 'Görseller',
          fields: [
            { name: 'cover', type: 'upload', relationTo: 'media', label: 'Kapak görseli' },
            {
              name: 'media',
              type: 'join',
              collection: 'media',
              on: 'category',
              orderable: true,
              defaultLimit: 200,
              label: 'Görseller (sürükleyerek sıralayın)',
            },
          ],
        },
        {
          label: 'Fiyat',
          fields: [
            {
              name: 'priceGuide',
              type: 'group',
              label: 'Fiyat rehberi (boşsa gösterilmez)',
              fields: [
                { type: 'row', fields: [
                  { name: 'min', type: 'number', label: 'En az' },
                  { name: 'max', type: 'number', label: 'En çok' },
                  { name: 'unit', type: 'select', label: 'Birim', options: [
                    { label: 'm²', value: 'm2' }, { label: 'metre', value: 'm' }, { label: 'adet', value: 'piece' },
                  ] },
                  { name: 'currency', type: 'select', label: 'Para birimi', defaultValue: 'TRY', options: ['TRY', 'EUR', 'USD'] },
                ] },
                { name: 'note', type: 'textarea', localized: true, label: 'Not (fiyatı ne belirler?)' },
                { name: 'updatedAt', type: 'date', label: 'Fiyat güncelleme tarihi' },
              ],
            },
          ],
        },
        { label: 'SEO', admin: { condition: notForEditor }, fields: [seoField(true)] },
      ],
    },
  ],
}
