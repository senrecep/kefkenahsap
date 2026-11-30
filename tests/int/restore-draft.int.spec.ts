// #298 (decision 81): "Önceki sürüme dön" on guides and projects always restores as a draft, whatever `?draft=` says.
// The published record stays as it was until someone publishes the restored draft.
import { createLocalReq, getPayload, type Payload, type PayloadRequest } from 'payload'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const stamp = Date.now()
let payload: Payload
let editorReq: PayloadRequest
const cleanup: { collection: 'guides' | 'projects' | 'users'; id: number }[] = []

// The first matching endpoint is the one Payload's REST router runs (handleEndpoints uses `find`).
const restoreEndpoint = (collection: 'guides' | 'projects') => {
  const { endpoints } = payload.collections[collection].config
  const e = (Array.isArray(endpoints) ? endpoints : []).find((x: { path: string; method: string }) => x.path === '/versions/:id' && x.method === 'post')
  if (!e) throw new Error('no restore endpoint')
  return e as { handler: (req: PayloadRequest) => Promise<Response> }
}
const restore = async (collection: 'guides' | 'projects', versionId: number | string, query: Record<string, string>) =>
  restoreEndpoint(collection).handler(
    Object.assign(await createLocalReq({ user: editorReq.user as never }, payload), { method: 'POST', routeParams: { id: String(versionId), collection }, query }) as never,
  )

beforeAll(async () => {
  const { default: config } = await import('@/payload.config')
  payload = await getPayload({ config: await config })
  const editor = await payload.create({ collection: 'users', data: { email: `restore-${stamp}@test.local`, password: 'x-strong-pass', name: 'Editör', role: 'editor' } })
  cleanup.push({ collection: 'users', id: editor.id })
  editorReq = await createLocalReq({ user: { ...editor, collection: 'users' } }, payload)
})
afterAll(async () => {
  for (const c of cleanup.reverse()) await payload.delete({ collection: c.collection, id: c.id }).catch(() => {})
})

describe('restore a version as a draft (#298)', () => {
  for (const collection of ['guides', 'projects'] as const) {
    it(`${collection}: ?draft=false still creates a draft; the published record is unchanged`, async () => {
      const doc = await payload.create({ collection, locale: 'tr', data: { title: `Eski başlık ${stamp}`, _status: 'published' } })
      cleanup.push({ collection, id: doc.id })
      const [v1] = (await payload.findVersions({ collection, where: { parent: { equals: doc.id } }, sort: '-updatedAt', limit: 1 })).docs
      await payload.update({ collection, id: doc.id, locale: 'tr', data: { title: `Yeni başlık ${stamp}`, _status: 'published' } })

      const res = await restore(collection, v1!.id, { draft: 'false' })
      expect(res.status).toBe(200)
      // The admin toasts `message`: it must say the restore is a draft, or the editor thinks nothing happened.
      expect(((await res.json()) as { message: string }).message).toBe("Sürüm taslak olarak geri yüklendi; yayınlamak için Yayınla'ya basın.")

      const published = await payload.find({ collection, where: { id: { equals: doc.id } }, locale: 'tr', draft: false, overrideAccess: false })
      expect(published.docs[0]?.title).toBe(`Yeni başlık ${stamp}`)
      const [latest] = (await payload.findVersions({ collection, where: { parent: { equals: doc.id } }, sort: '-updatedAt', limit: 1, locale: 'tr' })).docs
      expect(latest?.version._status).toBe('draft')
      expect(latest?.version.title).toBe(`Eski başlık ${stamp}`)
    })
  }
})
