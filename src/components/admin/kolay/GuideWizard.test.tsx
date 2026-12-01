// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const refresh = vi.fn()
// Stable like Next's own router: a new object per render would restart the poll effect.
const router = { refresh, push: vi.fn() }
vi.mock('next/navigation', () => ({ useRouter: () => router }))

import { GuideWizard } from './GuideWizard'

const run = { id: 5, status: 'queued', error: null, input: null, createdAt: new Date(0).toISOString() }
const preparing = () => render(<GuideWizard admin="/admin" api="/api" locale="tr" photos={[]} maxPhotos={6} run={run} budget={null} />)

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  refresh.mockReset()
})

describe('GuideWizard preparing poll (#297)', () => {
  it('a refused poll (session gone, 403/404) stops polling and refreshes once, so the server view says why', async () => {
    const fetch = vi.fn(async () => new Response('', { status: 401 }))
    vi.stubGlobal('fetch', fetch)
    preparing()
    await act(() => vi.advanceTimersByTimeAsync(3000))
    expect(refresh).toHaveBeenCalledTimes(1)
    await act(() => vi.advanceTimersByTimeAsync(9000))
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('a network failure or a body that is not JSON keeps polling quietly', async () => {
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValueOnce(new Response('<html>', { status: 200 }))
      .mockResolvedValue(Response.json({ status: 'running' }))
    vi.stubGlobal('fetch', fetch)
    preparing()
    await act(() => vi.advanceTimersByTimeAsync(9000))
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(refresh).not.toHaveBeenCalled()
  })

  it('a finished run refreshes the page', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ status: 'ready' })))
    preparing()
    await act(() => vi.advanceTimersByTimeAsync(3000))
    expect(refresh).toHaveBeenCalledTimes(1)
  })
})
