import type { CollectionConfig } from 'payload'

import { isAdmin } from '@/access'

/**
 * #279 (decision 71): one row per old WP photo that went to the trash or was deleted for good. Its old URLs keep
 * reaching the category page in one hop after the file is gone (src/proxy.ts via GET /api/media/tombstones).
 * Written and removed only by the media hooks (Local API); not editable anywhere.
 */
export const LegacyTombstones: CollectionConfig = {
  slug: 'legacy-tombstones',
  labels: { singular: 'Silinen eski fotoğraf adresi', plural: 'Silinen eski fotoğraf adresleri' },
  admin: { hidden: true, useAsTitle: 'seedKey' },
  access: { read: isAdmin, create: () => false, update: () => false, delete: () => false },
  fields: [
    { name: 'seedKey', type: 'text', required: true, unique: true, index: true },
    // The photo's file name stems (current and retired) at the time it went away.
    { name: 'stems', type: 'json' },
    { name: 'seoFilename', type: 'text' },
    // Null once the category itself is deleted: the target becomes the gallery (decision 91).
    { name: 'category', type: 'relationship', relationTo: 'categories' },
    { name: 'categorySlug', type: 'text' },
  ],
}
