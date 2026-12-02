/** The collections with drafts (versions.drafts); the Homepage global always publishes every language and is not here. */
export const PUBLISH_COLLECTIONS = ['guides', 'pages', 'projects', 'categories', 'regions'] as const
export type PublishCollection = (typeof PUBLISH_COLLECTIONS)[number]
