import { addDataAndFileToRequest, type Endpoint } from 'payload'
import { ErrorMetadata } from 'tsentials/errors'

import { positiveId } from '@/ai/guard'
import { publishDoc, type PublishCollection } from '@/lib/publish/publishDoc'

const STATUS: Record<string, number> = { 'Publish.Forbidden': 403, 'Publish.NotFound': 404, 'Publish.Invalid': 400, 'Publish.InvalidLocale': 400, 'Publish.Locked': 423 }

/**
 * #380 (decision 98): PATCH /api/<collection>/:id/publish = the editor's "Yayınla: TR" (PublishAllButton), where both
 * wizards send their draft. It takes the admin Form's body (the unsaved edits) and publishes through publishDoc, so the
 * rules (only the request's language, the editor guard, the publish e-mail) live in one place. Answers in Payload REST's
 * update shape: `{ doc, message }`, or `{ message }` / `{ errors }` that the Form toasts and marks on the fields.
 */
export const publishEndpoint = (collection: PublishCollection): Endpoint => ({
  path: '/:id/publish',
  method: 'patch',
  handler: async (req) => {
    if (!req.user) return Response.json({ message: 'Bu işlem için yönetim paneline giriş yapın.' }, { status: 401 })
    const id = positiveId(req.routeParams?.id)
    if (id === undefined) return Response.json({ message: 'Yayınlanacak kayıt bulunamadı.' }, { status: 404 })
    await addDataAndFileToRequest(req)
    // depth 0 and the lock check like the REST call it replaces: the edit view rebuilds its form state from `doc`.
    const r = await publishDoc({ req, collection, id, data: req.data, depth: 0, overrideLock: false })
    if (r.ok) return Response.json({ doc: r.value, message: 'Yayınlandı.' })
    const [e] = r.errors
    const status = STATUS[e?.code ?? ''] ?? 500
    if (e?.code === 'Publish.Invalid') return Response.json({ errors: [{ message: e.description, data: { errors: e.metadata ? ErrorMetadata.toRecord(e.metadata).errors : [] } }] }, { status })
    return Response.json({ message: e?.description ?? 'Yayınlanamadı.' }, { status })
  },
})
