import { convertLexicalToMarkdown, convertMarkdownToLexical, editorConfigFactory, type SanitizedServerEditorConfig } from '@payloadcms/richtext-lexical'
import type { SanitizedConfig } from 'payload'

import { guideBodyFeatures } from '@/collections/Guides'
import { cleanBodyMarkdown } from './guide'

/**
 * What wizard Markdown may turn into (karar 23): the guides editor minus links, quotes, code, H1 and the like. The
 * guides editor itself keeps its defaults until prod content is scanned (karar 91), so only the wizard is narrowed.
 */
const WIZARD_FEATURES = new Set(['paragraph', 'bold', 'italic', 'unorderedList', 'orderedList', 'upload'])

export const wizardGuideEditorConfig = (config: SanitizedConfig) =>
  editorConfigFactory.fromFeatures({
    config,
    features: ({ defaultFeatures }) => guideBodyFeatures({ defaultFeatures: defaultFeatures.filter((f) => WIZARD_FEATURES.has(f.key)) }),
  })

const CATEGORY_FEATURES = new Set(['paragraph', 'heading', 'bold', 'italic', 'unorderedList', 'orderedList'])

/** #302: the categories body editor (the default one) minus tables, links, uploads, quotes and the like. */
export const categoryEditorConfig = (config: SanitizedConfig) =>
  editorConfigFactory.fromFeatures({ config, features: ({ defaultFeatures }) => defaultFeatures.filter((f) => CATEGORY_FEATURES.has(f.key)) })

/** Model Markdown → guide body. Photos outside `allowed` are dropped before conversion (cleanBodyMarkdown). */
export const wizardGuideBody = (editorConfig: SanitizedServerEditorConfig, markdown: string, allowed: Set<number>) =>
  convertMarkdownToLexical({ editorConfig, markdown: cleanBodyMarkdown(markdown, allowed) })

/** Guide body → Markdown (for "AI ile yeniden yaz"); unpopulated uploads come out as `![media:N]()`. */
export const wizardGuideMarkdown = (editorConfig: SanitizedServerEditorConfig, data: Parameters<typeof convertLexicalToMarkdown>[0]['data']) =>
  convertLexicalToMarkdown({ editorConfig, data })
