import type { PayloadRequest } from 'payload'

import { type CardContext, cardTools } from './cards'
import { createGuideDraftTool, createProjectDraftTool, draftCategoryTextTool } from './createDrafts'
import { getDocTool } from './getDoc'
import { listCategoriesTool } from './listCategories'
import { listTagsTool } from './listTags'
import { listTrashTool } from './listTrash'
import { searchMediaTool } from './searchMedia'
import { updateFieldsTool } from './updateFields'
import { whereUsedTool } from './whereUsed'

/**
 * The agent's tools: reads (#306) and draft writes (#308) go through the Local API as `req.user` (`overrideAccess: false`);
 * a draft tool never publishes. The card tools (#309) only open a pending card that "Evet" runs (src/lib/agent/confirm.ts).
 */
export const agentTools = (req: PayloadRequest, ctx?: CardContext) => ({
  searchMedia: searchMediaTool(req),
  getDoc: getDocTool(req),
  whereUsed: whereUsedTool(req),
  listCategories: listCategoriesTool(req),
  listTags: listTagsTool(req),
  listTrash: listTrashTool(req),
  createGuideDraft: createGuideDraftTool(req, ctx),
  createProjectDraft: createProjectDraftTool(req, ctx),
  draftCategoryText: draftCategoryTextTool(req, ctx),
  updateFields: updateFieldsTool(req, ctx),
  ...cardTools(req, ctx),
})
