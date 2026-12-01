import type { PayloadRequest } from 'payload'

import { createGuideDraftTool, createProjectDraftTool, draftCategoryTextTool } from './createDrafts'
import { getDocTool } from './getDoc'
import { listCategoriesTool } from './listCategories'
import { listTagsTool } from './listTags'
import { listTrashTool } from './listTrash'
import { searchMediaTool } from './searchMedia'
import { updateFieldsTool } from './updateFields'
import { whereUsedTool } from './whereUsed'

/**
 * The agent's tools: reads (#306) and draft writes (#308). Every one goes through the Local API as `req.user`
 * (`overrideAccess: false`); a draft tool never publishes, and card-only writes (#309) are not here.
 */
export const agentTools = (req: PayloadRequest) => ({
  searchMedia: searchMediaTool(req),
  getDoc: getDocTool(req),
  whereUsed: whereUsedTool(req),
  listCategories: listCategoriesTool(req),
  listTags: listTagsTool(req),
  listTrash: listTrashTool(req),
  createGuideDraft: createGuideDraftTool(req),
  createProjectDraft: createProjectDraftTool(req),
  draftCategoryText: draftCategoryTextTool(req),
  updateFields: updateFieldsTool(req),
})
