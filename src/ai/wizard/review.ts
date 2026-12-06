// Rehber sihirbazı ekranı (#297): pure rules for the "Kontrol edin" step. Imported by the wizard's client component too,
// so nothing here may pull in Payload or server code.
import { Err } from 'tsentials/errors'
import { Result } from 'tsentials/result'

type Node = { type?: string; relationTo?: string; value?: unknown; text?: string; children?: Node[] }
type Body = { root?: Node } | null | undefined

const photoId = (n: Node): number | undefined => {
  if (n.type !== 'upload' || n.relationTo !== 'media') return undefined
  const v = typeof n.value === 'object' && n.value ? (n.value as { id?: unknown }).id : n.value
  return typeof v === 'number' ? v : undefined
}

const walk = (n: Node | undefined, visit: (n: Node) => void) => {
  if (!n) return
  visit(n)
  for (const c of n.children ?? []) walk(c, visit)
}

/** The photos placed in a guide body (media uploads), in reading order, each once, with the node's value (an id at depth 0, the doc when populated). */
export function bodyPhotos(body: Body): { id: number; value: unknown }[] {
  const found: { id: number; value: unknown }[] = []
  walk(body?.root, (n) => {
    const id = photoId(n)
    if (id !== undefined && !found.some((f) => f.id === id)) found.push({ id, value: n.value })
  })
  return found
}

export const bodyPhotoIds = (body: Body) => bodyPhotos(body).map((p) => p.id)

const prune = (n: Node, rejected: ReadonlySet<number>): Node =>
  n.children ? { ...n, children: n.children.filter((c) => !rejected.has(photoId(c) ?? NaN)).map((c) => prune(c, rejected)) } : n

/** The body without the photos the person did not approve; the preview and "Taslağı kaydet" both go through this. */
export function withoutPhotos<T extends Body>(body: T, rejected: ReadonlySet<number>): T {
  if (!body?.root || rejected.size === 0) return body
  return { ...body, root: prune(body.root, rejected) }
}

/** Everything the preview shows as text, for the claim check (claimFlags). */
export function guidePlainText(g: { title?: string | null; excerpt?: string | null; body?: unknown; faq?: { q?: string | null; a?: string | null }[] | null }): string {
  const parts: string[] = [g.title ?? '', g.excerpt ?? '']
  walk((g.body as Body)?.root, (n) => {
    if (typeof n.text === 'string') parts.push(n.text)
  })
  for (const f of g.faq ?? []) parts.push(f.q ?? '', f.a ?? '')
  return parts.filter(Boolean).join('\n')
}

export type SaveInput = { rejectedPhotoIds: number[]; rejectCover: boolean }

/** POST /api/ai/runs/:id/save body: the body photos and the cover the person unticked. Only these keys are read. */
export function parseSaveInput(body: unknown): Result<SaveInput> {
  const b = (body ?? {}) as { rejectedPhotoIds?: unknown; rejectCover?: unknown }
  const ids = b.rejectedPhotoIds ?? []
  const cover = b.rejectCover ?? false
  if (!Array.isArray(ids) || ids.some((id) => !Number.isSafeInteger(id) || (id as number) <= 0) || typeof cover !== 'boolean')
    return Result.failure(Err.validation('Wizard.BadRequest', 'bad save body'))
  return Result.success({ rejectedPhotoIds: ids as number[], rejectCover: cover })
}
