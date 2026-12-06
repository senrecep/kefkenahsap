import { convertLexicalToPlaintext } from '@payloadcms/richtext-lexical/plaintext'
import { Err } from 'tsentials/errors'
import { Result } from 'tsentials/result'

/** Tool output reaches the model only between these markers; the system prompt says everything inside is data (#306). */
export const RESULT_OPEN = '<arac_sonucu>'
export const RESULT_CLOSE = '</arac_sonucu>'

/** JSON between the markers. "<" is escaped, so stored text (a caption, a tag name) can never close the block early. */
export const toolResult = (value: unknown) => `${RESULT_OPEN}\n${JSON.stringify(value).replace(/</g, '\\u003c')}\n${RESULT_CLOSE}`

const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max)}…` : s)
export const RICH_TEXT_CHARS = 3000

const isLexical = (v: unknown): v is { root: { type: 'root' } } =>
  Boolean(v && typeof v === 'object' && (v as { root?: { type?: unknown } }).root?.type === 'root')

/** A rich-text value as plain text, cut at `max` characters (keeps a step's input, and so its reservation, bounded). */
export const lexicalToText = (v: unknown, max = RICH_TEXT_CHARS) => (isLexical(v) ? cut(convertLexicalToPlaintext({ data: v as never }).trim(), max) : '')

/** The allow-listed fields of a document; rich text becomes plain text. Everything else never reaches the model. */
export function pickFields(doc: Record<string, unknown>, fields: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const f of fields) if (doc[f] !== undefined) out[f] = isLexical(doc[f]) ? lexicalToText(doc[f]) : doc[f]
  return out
}

export const truncate = cut

/**
 * Runs a read tool and wraps its value (toolResult). A failure is logged and the model gets a fixed Turkish note: no
 * exception text (SQL, stack) ever reaches it.
 */
export async function readTool(log: { error: (o: object, msg: string) => void }, name: string, read: () => Promise<unknown>, note = 'Bu bilgi şu an okunamadı.'): Promise<string> {
  const r = await Result.tryAsync(read, (e) => Err.unexpected('Agent.ToolFailed', String((e as Error)?.message ?? e).slice(0, 300)))
  if (r.ok) return toolResult(r.value)
  log.error({ tool: name, err: r.errors[0]?.description }, 'agent tool failed')
  return toolResult({ hata: note })
}

/** readTool for the draft tools (#308): same wrapping, a write's note. */
export const writeTool = (log: { error: (o: object, msg: string) => void }, name: string, write: () => Promise<unknown>) => readTool(log, name, write, 'Bu iş şu an yapılamadı.')
