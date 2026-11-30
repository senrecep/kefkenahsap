import type { ServerProps } from 'payload'

import { TabBarClient } from './TabBarClient'
import { shellTabs } from './tabs'
import './tabbar.css'

/** Editor's phone bottom bar (admin.components.header; hidden from 1024px up by CSS). Tabs follow the registered views. */
export function TabBar({ payload, user }: ServerProps) {
  const tabs = shellTabs(user, payload.config.admin.components?.views ?? {}, payload.config.routes.admin)
  return tabs.length > 0 ? <TabBarClient tabs={tabs} /> : null
}
