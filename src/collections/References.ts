import type { CollectionConfig } from 'payload'

import { hiddenFromEditor, isStaff, liveOrStaff } from '@/access'
import { revalidateAfterChange, revalidateAfterDelete } from '@/hooks/revalidate'
import { serverTrashTime, trashOrAdminDelete } from '@/hooks/trash'

export const References: CollectionConfig = {
  slug: 'references',
  // #282: delete = to the trash for 7 days (decision 69); no drafts, so Payload's own trash path is safe (as on tags).
  trash: true,
  labels: { singular: 'Referans', plural: 'Referanslar' },
  admin: { hidden: hiddenFromEditor, useAsTitle: 'name', defaultColumns: ['name', 'location'], group: 'İçerik', hideAPIURL: true },
  hooks: { beforeChange: [serverTrashTime], afterChange: [revalidateAfterChange('references')], afterDelete: [revalidateAfterDelete('references')] },
  access: { read: liveOrStaff, create: isStaff, update: isStaff, delete: trashOrAdminDelete },
  orderable: true,
  fields: [
    { name: 'name', type: 'text', required: true, label: 'Ad' },
    { name: 'location', type: 'text', localized: true, label: 'Konum' },
    { name: 'projects', type: 'join', collection: 'projects', on: 'reference', label: 'Projeler' },
    {
      name: 'logo',
      type: 'upload',
      relationTo: 'media',
      label: 'Logo (yalnızca izin varsa)',
      // #192: hidden in the admin: references show no logos (PLAN §6). Columns kept; no permission → never served.
      admin: { hidden: true },
      access: { read: ({ req, siblingData }) => Boolean(req.user) || Boolean(siblingData?.logoPermission) },
    },
    { name: 'logoPermission', type: 'checkbox', label: 'Logo kullanım izni alındı', admin: { hidden: true } },
  ],
}
