import type { PayloadRequest } from 'payload'

import { type CardContext, cardTools } from './cards'
import { getDocTool } from './getDoc'
import { listCategoriesTool } from './listCategories'
import { listTagsTool } from './listTags'
import { listTrashTool } from './listTrash'
import { searchMediaTool } from './searchMedia'
import { whereUsedTool } from './whereUsed'

/**
 * The agent's tools. The read tools (#306) read through the Local API as `req.user` (`overrideAccess: false`); the card
 * tools (#309) only open a pending card that "Evet" runs (src/lib/agent/confirm.ts).
 */
export const agentTools = (req: PayloadRequest, ctx?: CardContext) => ({
  searchMedia: searchMediaTool(req),
  getDoc: getDocTool(req),
  whereUsed: whereUsedTool(req),
  listCategories: listCategoriesTool(req),
  listTags: listTagsTool(req),
  listTrash: listTrashTool(req),
  ...cardTools(req, ctx),
})
