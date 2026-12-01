import { expect, it, vi } from 'vitest'

import { trashEmptyEndpoint } from './trashEmpty'

it('answers a failed trash read with a Turkish { message } and 500, not a generic error (#292)', async () => {
  const req = {
    user: { role: 'admin' },
    payload: {
      config: { collections: [{ slug: 'projects', trash: true }] },
      find: vi.fn(async () => {
        throw new Error('connection refused')
      }),
      logger: { error: vi.fn() },
    },
  }
  const res = (await trashEmptyEndpoint.handler(req as never)) as Response
  expect(res.status).toBe(500)
  expect(await res.json()).toEqual({ message: 'Çöp kutusu boşaltılamadı. Tekrar deneyin.' })
  expect(res.headers.get('Cache-Control')).toBe('private, no-store')
})
