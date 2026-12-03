/**
 * #384 (decision 104): the agent actions "Geri al" can reverse, client-safe (no node imports). The others keep no
 * previous state (category, tags, texts, approval), take every language offline (unpublish), may have found an
 * existing tag (createTag) or have no draft of their own (category text).
 */
export const UNDO_TOOLS = { trashDocs: 'restoreFromTrash', restoreFromTrash: 'trashDocs', publish: 'unpublish' } as const
export const UNDO_DRAFT_TOOLS = ['createGuideDraft', 'createProjectDraft'] as const

export const canUndo = (tool: string) => Object.hasOwn(UNDO_TOOLS, tool) || (UNDO_DRAFT_TOOLS as readonly string[]).includes(tool)

/**
 * The done targets "Geri al" reverses. A publish only those that were drafts before it (`wasDraft`, stored at "Evet"):
 * there is no localized status, so unpublishing a page that was already live would take down more than the agent did.
 */
export const undoIds = (tool: string, targets: { id: number; ok: boolean; wasDraft?: boolean }[]): number[] =>
  Object.hasOwn(UNDO_TOOLS, tool) ? targets.filter((t) => t.ok && (tool !== 'publish' || t.wasDraft === true)).map((t) => t.id) : []
