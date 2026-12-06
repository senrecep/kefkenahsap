import type { CollectionConfig } from 'payload'

import { roleOf } from '@/access'

/**
 * #384 (decision 104): the Asistan's saved chats, for "Geçmiş". Each person reads only their own, admin included;
 * only the server writes (the agent endpoint, when an answer ends). `conversationId` is the chat's id, unique per user
 * only: the lookup is always by id and user, so someone else's id only makes a row of one's own.
 */
export const AgentConversations: CollectionConfig = {
  slug: 'agent-conversations',
  labels: { singular: 'Asistan sohbeti', plural: 'Asistan sohbetleri' },
  admin: { hidden: true, useAsTitle: 'title', defaultColumns: ['title', 'updatedAt'] },
  indexes: [{ fields: ['user', 'conversationId'], unique: true }],
  access: {
    read: ({ req }) => (req.user && roleOf(req.user) ? { user: { equals: req.user.id } } : false),
    create: () => false,
    update: () => false,
    delete: () => false,
  },
  fields: [
    // Not required, as in agent-actions: deleting a user must not fail on their chats (FK on delete set null; nobody reads those rows).
    { name: 'user', type: 'relationship', relationTo: 'users', index: true, label: 'Kullanıcı' },
    { name: 'conversationId', type: 'text', required: true, index: true, label: 'Sohbet' },
    { name: 'title', type: 'text', required: true, label: 'Başlık' },
    { name: 'messages', type: 'json', required: true, label: 'Mesajlar' },
  ],
}
