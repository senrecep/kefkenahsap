import { describe, expect, it } from 'vitest'
import { createFakeDateTimeProvider } from 'tsentials/time'

import { trashTimestamp } from './time'

const NOW = '2026-11-30T09:15:00.000Z'
const clock = createFakeDateTimeProvider(new Date(NOW))
const EARLIER = '2026-11-28T10:00:00.000Z'

describe('trashTimestamp (decision 69: the 7 days start at the server time)', () => {
  it('leaves a write without deletedAt alone', () => {
    expect(trashTimestamp({ operation: 'update', sent: undefined, previous: null, clock })).toBeUndefined()
    expect(trashTimestamp({ operation: 'update', sent: undefined, previous: EARLIER, clock })).toBeUndefined()
  })

  it('trashing writes the server time, whatever the client sent (a backdated value would skip the 7 days)', () => {
    expect(trashTimestamp({ operation: 'update', sent: '2020-01-01T00:00:00.000Z', previous: null, clock })).toBe(NOW)
    expect(trashTimestamp({ operation: 'update', sent: '2099-01-01T00:00:00.000Z', previous: undefined, clock })).toBe(NOW)
  })

  it('a trashed document keeps its first trash time', () => {
    expect(trashTimestamp({ operation: 'update', sent: '2020-01-01T00:00:00.000Z', previous: EARLIER, clock })).toBe(EARLIER)
  })

  it('restore clears it', () => {
    expect(trashTimestamp({ operation: 'update', sent: null, previous: EARLIER, clock })).toBeNull()
  })

  it('a new document is never created in the trash', () => {
    expect(trashTimestamp({ operation: 'create', sent: '2020-01-01T00:00:00.000Z', previous: undefined, clock })).toBeNull()
  })
})
