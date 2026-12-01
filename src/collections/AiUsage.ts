import type { CollectionConfig } from 'payload'

import { hiddenFromEditor, isAdmin } from '@/access'

/** One row per AI call (cost from OpenRouter usage accounting). Read by the budget check and the admin cost panel (F2). */
export const AiUsage: CollectionConfig = {
  slug: 'ai-usage',
  labels: { singular: 'AI kullanımı', plural: 'AI kullanımı' },
  admin: {
    hidden: hiddenFromEditor,
    group: 'Yönetim',
    useAsTitle: 'task',
    listSearchableFields: ['task', 'docRef'],
    defaultColumns: ['task', 'model', 'costUsd', 'ok', 'createdAt'],
    hideAPIURL: true,
  },
  access: { read: isAdmin, create: () => false, update: () => false, delete: isAdmin },
  fields: [
    { name: 'task', type: 'text', required: true, index: true, label: 'İş' },
    { name: 'model', type: 'text', label: 'Model' },
    { name: 'ok', type: 'checkbox', label: 'Başarılı' },
    { name: 'costUsd', type: 'number', label: 'Maliyet (USD)' },
    { name: 'inputTokens', type: 'number', label: 'Giden token' },
    { name: 'outputTokens', type: 'number', label: 'Gelen token' },
    { name: 'docRef', type: 'text', label: 'Kayıt', admin: { description: 'koleksiyon:id' } },
    { name: 'error', type: 'textarea', label: 'Hata' },
    // #268: a row is written `reserved` at its worst-case cost before the model call (reserveBudget), then `settled` at the real cost.
    {
      name: 'state',
      type: 'select',
      defaultValue: 'settled',
      label: 'Durum',
      options: [
        { label: 'Ayrıldı', value: 'reserved' },
        { label: 'Kesinleşti', value: 'settled' },
      ],
    },
    { name: 'user', type: 'relationship', relationTo: 'users', label: 'Kullanıcı' },
    {
      name: 'source',
      type: 'select',
      label: 'Kaynak',
      options: [
        { label: 'Buton', value: 'button' },
        { label: 'Sihirbaz', value: 'wizard' },
        { label: 'Asistan', value: 'agent' },
        { label: 'Arka plan işi', value: 'job' },
      ],
    },
    { name: 'conversationId', type: 'text', label: 'Sohbet' },
  ],
}
