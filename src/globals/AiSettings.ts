import type { GlobalConfig } from 'payload'

import { hiddenFromEditor, isAdmin } from '@/access'

const chain = (name: string, label: string) => ({
  name,
  type: 'text' as const,
  hasMany: true,
  label,
  admin: { components: { Field: '/components/admin/ai/ModelChainField#ModelChainField' } },
})

export const AiSettings: GlobalConfig = {
  slug: 'aiSettings',
  label: 'AI Ayarları',
  admin: { hidden: hiddenFromEditor, group: 'Yönetim', hideAPIURL: true },
  access: { read: isAdmin, update: isAdmin },
  fields: [
    { name: 'enabled', type: 'checkbox', defaultValue: true, label: 'Yeni yüklemelerde otomatik öneri üret' },
    { name: 'costPanel', type: 'ui', admin: { components: { Field: '/components/admin/ai/AiCostPanel#AiCostPanel' } } },
    { name: 'monthlyBudgetUsd', type: 'number', defaultValue: 25, label: 'Aylık bütçe (USD); dolunca AI işleri durur' },
    // #271: send record of the owner's budget e-mails ({ "2026-11:80": iso }). Written only by an atomic SQL claim
    // (notifyBudget); never by the form, so a stale admin save cannot wipe it and resend an e-mail.
    { name: 'alertsSent', type: 'json', access: { update: () => false }, admin: { hidden: true } },
    chain('tagImage', 'Görsel etiketleme modelleri'),
    chain('translate', 'Çeviri modelleri'),
    chain('draftGuide', 'Rehber taslağı modelleri'),
    chain('draftProjectStory', 'Proje hikayesi taslağı modelleri'),
    chain('wizardGuide', 'Rehber sihirbazı modelleri'),
    chain('draftProject', 'Fotoğraflardan proje modelleri'),
    chain('draftCategory', 'Kategori metni modelleri'),
    chain('suggestTagAxis', 'Etiket türü önerisi modelleri'),
    chain('agent', 'Asistan modelleri'),
    // Decision 89: the agent's own monthly cap, counted inside the monthly budget above.
    { name: 'agentMonthlyCapUsd', type: 'number', defaultValue: 10, min: 0, label: 'Asistanın aylık tavanı (USD); aylık bütçenin içinden, dolunca asistan durur' },
    {
      name: 'glossary',
      type: 'array',
      label: 'Terim sözlüğü (TR → EN)',
      labels: { singular: 'Terim', plural: 'Terimler' },
      fields: [{ type: 'row', fields: [{ name: 'tr', type: 'text', required: true, label: 'Türkçe' }, { name: 'en', type: 'text', required: true, label: 'İngilizce' }] }],
    },
  ],
}
