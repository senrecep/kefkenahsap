import type { CollectionConfig } from 'payload'

import { hiddenFromEditor, isStaff, liveOrStaff } from '@/access'
import { slugFrom, trashedSlugGuard, validSlug } from '@/hooks/slug'
import { revalidateAfterChange, revalidateAfterDelete } from '@/hooks/revalidate'
import { serverTrashTime, trashOrAdminDelete } from '@/hooks/trash'
import { tagQuickEndpoint } from '@/endpoints/tagQuick'
import { i18nSyncField, keepI18nSync, queueTranslateDoc } from '@/hooks/autoTranslate'

export const Tags: CollectionConfig = {
  slug: 'tags',
  // #281: delete = to the trash for 7 days (decision 69); no drafts, so Payload's own trash path is safe (as on media).
  trash: true,
  labels: { singular: 'Etiket', plural: 'Etiketler' },
  admin: { hidden: hiddenFromEditor, useAsTitle: 'name', defaultColumns: ['name', 'axis'], group: 'İçerik', hideAPIURL: true },
  hooks: { beforeChange: [serverTrashTime, trashedSlugGuard, keepI18nSync], afterChange: [revalidateAfterChange('tags', 'media'), queueTranslateDoc('tags')], afterDelete: [revalidateAfterDelete('tags', 'media')] },
  access: { read: liveOrStaff, create: isStaff, update: isStaff, delete: trashOrAdminDelete },
  // #300: hidden from the editor's menu only; he creates tags inline in Fotoğraflar.
  endpoints: [tagQuickEndpoint],
  fields: [
    i18nSyncField,
    { name: 'name', type: 'text', localized: true, required: true, label: 'Ad' },
    { name: 'slug', type: 'text', localized: true, unique: true, index: true, hooks: { beforeValidate: [slugFrom('name')] }, validate: validSlug },
    {
      name: 'axis',
      type: 'select',
      required: true,
      label: 'Eksen',
      options: [
        { label: 'Ürün türü', value: 'type' },
        { label: 'Ahşap türü', value: 'wood' },
        { label: 'Mekan', value: 'setting' },
        { label: 'Renk / finish', value: 'finish' },
        { label: 'Aşama (öncesi/sonrası/süreç/detay)', value: 'stage' },
      ],
    },
    { name: 'description', type: 'textarea', localized: true, label: 'Açıklama' },
  ],
}
