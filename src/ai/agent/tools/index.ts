import type { PayloadRequest } from 'payload'

import { getDocTool } from './getDoc'
import { listCategoriesTool } from './listCategories'
import { listTagsTool } from './listTags'
import { listTrashTool } from './listTrash'
import { searchMediaTool } from './searchMedia'
import { whereUsedTool } from './whereUsed'

/** The agent's tools (#306: read only). Every one reads through the Local API as `req.user` (`overrideAccess: false`). */
export const agentTools = (req: PayloadRequest) => ({
  searchMedia: searchMediaTool(req),
  getDoc: getDocTool(req),
  whereUsed: whereUsedTool(req),
  listCategories: listCategoriesTool(req),
  listTags: listTagsTool(req),
  listTrash: listTrashTool(req),
})
