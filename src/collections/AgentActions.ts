import type { CollectionConfig } from 'payload'

import { hiddenFromEditor, isAdmin } from '@/access'
import { ACTION_STATUSES } from '@/lib/agent/actions'

const STATUS_LABELS: Record<(typeof ACTION_STATUSES)[number], string> = {
  pending: 'Onay bekliyor',
  executed: 'Yapıldı',
  rejected: 'Reddedildi',
  failed: 'Hata',
  expired: 'Süresi doldu',
}

/**
 * #305 (decision 79): the audit log of the agent's write tools. A card tool only writes a `pending` row
 * (openAgentAction); "Evet" runs it at POST /api/ai/agent/confirm. A draft tool writes a finished row per call (#311,
 * recordAgentWrite). Only the server writes rows (Local API); the admin reads.
 */
export const AgentActions: CollectionConfig = {
  slug: 'agent-actions',
  labels: { singular: 'Asistan işlemi', plural: 'Asistan işlemleri' },
  admin: {
    hidden: hiddenFromEditor,
    group: 'Yönetim',
    useAsTitle: 'tool',
    defaultColumns: ['tool', 'status', 'user', 'createdAt'],
    hideAPIURL: true,
  },
  access: { read: isAdmin, create: () => false, update: () => false, delete: () => false },
  fields: [
    { name: 'status', type: 'select', required: true, defaultValue: 'pending', index: true, label: 'Durum', options: ACTION_STATUSES.map((value) => ({ value, label: STATUS_LABELS[value] })) },
    { name: 'tool', type: 'text', required: true, label: 'Araç' },
    { name: 'args', type: 'json', required: true, label: 'Girdi' },
    { name: 'preview', type: 'json', label: 'Kartta gösterilen hedefler' },
    // Not required: deleting a user keeps their audit rows (FK on delete set null).
    { name: 'user', type: 'relationship', relationTo: 'users', label: 'Kullanıcı' },
    { name: 'conversationId', type: 'text', index: true, label: 'Sohbet' },
    { name: 'expiresAt', type: 'date', required: true, label: 'Son onay zamanı', admin: { date: { pickerAppearance: 'dayAndTime' } } },
    { name: 'argsHash', type: 'text', required: true, label: 'Girdi özeti' },
    { name: 'result', type: 'json', label: 'Sonuç' },
    { name: 'usage', type: 'relationship', relationTo: 'ai-usage', label: 'AI kullanımı' },
  ],
}
