import type { CollectionConfig } from 'payload'

import { hiddenFromEditor, isStaff } from '@/access'
import { slugFrom, validSlug } from '@/hooks/slug'
import { revalidateAfterChange, revalidateAfterDelete } from '@/hooks/revalidate'
import { tagQuickEndpoint } from '@/endpoints/tagQuick'

export const Tags: CollectionConfig = {
  slug: 'tags',
  labels: { singular: 'Etiket', plural: 'Etiketler' },
  admin: { hidden: hiddenFromEditor, useAsTitle: 'name', defaultColumns: ['name', 'axis'], group: 'İçerik', hideAPIURL: true },
  hooks: { afterChange: [revalidateAfterChange('tags', 'media')], afterDelete: [revalidateAfterDelete('tags', 'media')] },
  access: { read: () => true, create: isStaff, update: isStaff, delete: isStaff },
  // #300: hidden from the editor's menu only; he creates tags inline in Fotoğraflar.
  endpoints: [tagQuickEndpoint],
  fields: [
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
