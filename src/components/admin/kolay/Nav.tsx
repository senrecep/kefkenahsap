import type { ComponentProps } from 'react'
import { DefaultNav } from '@payloadcms/next/rsc'

import { navEntities } from './nav'

/** #293: Payload's nav with the editor's entities cut to decision 67's menu (a real cut, not CSS). The phone drawer is this same nav. */
export function Nav(props: ComponentProps<typeof DefaultNav>) {
  return <DefaultNav {...props} visibleEntities={props.visibleEntities && navEntities(props.user, props.visibleEntities)} />
}
