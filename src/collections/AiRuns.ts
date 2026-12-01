import type { Access, CollectionConfig, Where } from 'payload'

import { hiddenFromEditor, isAdmin, roleOf } from '@/access'

/** The admin reads every run, an editor only their own (#296). */
const ownOrAdmin: Access = ({ req }) => {
  const role = roleOf(req.user)
  if (role === 'admin') return true
  return role && req.user ? ({ user: { equals: req.user.id } } satisfies Where) : false
}

/**
 * #296: one row per wizard run (job + status), so a wizard that takes 20–60 s survives a closed page. Written only by
 * the server (POST /api/ai/runs, the wizard job); polled through GET /api/ai/runs/:id; listed on "Hazırlananlar".
 */
export const AiRuns: CollectionConfig = {
  slug: 'ai-runs',
  labels: { singular: 'Sihirbaz işi', plural: 'Sihirbaz işleri' },
  admin: {
    hidden: hiddenFromEditor,
    group: 'Yönetim',
    useAsTitle: 'kind',
    defaultColumns: ['kind', 'status', 'user', 'costUsd', 'createdAt'],
    hideAPIURL: true,
  },
  access: { read: ownOrAdmin, create: () => false, update: () => false, delete: isAdmin },
  fields: [
    { name: 'kind', type: 'select', required: true, index: true, label: 'Tür', options: [{ label: 'Rehber yazısı', value: 'wizardGuide' }, { label: 'Fotoğraflardan proje', value: 'draftProject' }, { label: 'Kategori metni', value: 'draftCategory' }] },
    {
      name: 'status',
      type: 'select',
      required: true,
      defaultValue: 'queued',
      index: true,
      label: 'Durum',
      options: [
        { label: 'Sırada', value: 'queued' },
        { label: 'Hazırlanıyor', value: 'running' },
        { label: 'Hazır', value: 'ready' },
        { label: 'Hazırlanamadı', value: 'failed' },
      ],
    },
    { name: 'input', type: 'json', label: 'Girdi' },
    { name: 'resultRef', type: 'text', label: 'Oluşan taslak', admin: { description: 'koleksiyon:id' } },
    // What the wizard screen shows after a run. #299: a project's checked künye with its sources, the questions, the gaps.
    // #302: a category text (shortDesc, Lexical body, faq), kept here until "Taslağı kaydet" writes it as a draft.
    { name: 'output', type: 'json', label: 'Hazırlanan çıktı' },
    { name: 'error', type: 'textarea', label: 'Hata' },
    // Not required: deleting a user keeps their runs (the column is set to null).
    { name: 'user', type: 'relationship', relationTo: 'users', index: true, label: 'Kullanıcı' },
    { name: 'costUsd', type: 'number', label: 'Maliyet (USD)' },
  ],
}
