// #381 (decision 100): the nightly purgeAgentActions job deletes agent cards (#305) that are still `pending` after their
// expiresAt. Finished audit rows (executed, rejected, failed, expired) stay, whatever their expiresAt.
// The fake clock also sweeps other suites' expired pending cards in this DB: assertions are on this file's ids only.
import { getPayload, type Payload } from 'payload'
import { createFakeDateTimeProvider } from 'tsentials/time'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { runPurgeAgentActions } from '@/jobs/purgeAgentActions'
import config from '@/payload.config'

let payload: Payload
const ids: number[] = []
const NOW = new Date('2030-06-01T03:45:00.000Z')
const MINUTE = 60_000

async function card(status: 'pending' | 'executed' | 'rejected' | 'failed' | 'expired', expiresAt: Date) {
  const doc = await payload.create({
    collection: 'agent-actions',
    data: { status, tool: 'trashDocs', args: { collection: 'guides', ids: [1] }, argsHash: `int-purge-${status}`, expiresAt: expiresAt.toISOString() },
  })
  ids.push(doc.id)
  return doc.id
}
const exists = async (id: number) => (await payload.find({ collection: 'agent-actions', where: { id: { equals: id } }, depth: 0 })).totalDocs === 1

beforeAll(async () => {
  payload = await getPayload({ config })
})
afterAll(async () => {
  await payload.delete({ collection: 'agent-actions', where: { id: { in: ids } } })
})

describe('purgeAgentActions', () => {
  it('deletes expired pending cards and keeps unexpired and finished ones', async () => {
    const expired = await card('pending', new Date(NOW.getTime() - MINUTE))
    const live = await card('pending', new Date(NOW.getTime() + MINUTE))
    const finished = await Promise.all((['executed', 'rejected', 'failed', 'expired'] as const).map((s) => card(s, new Date(NOW.getTime() - 60 * MINUTE))))

    const deleted = await runPurgeAgentActions(payload, createFakeDateTimeProvider(NOW))

    expect(deleted).toBeGreaterThanOrEqual(1)
    expect(await exists(expired)).toBe(false)
    expect(await exists(live)).toBe(true)
    for (const id of finished) expect(await exists(id)).toBe(true)
  })

  it('is scheduled nightly in the jobs config', () => {
    const task = payload.config.jobs.tasks?.find((t) => t.slug === 'purgeAgentActions')
    expect(task?.schedule?.[0]?.cron).toMatch(/^\d+ \d+ \* \* \*$/)
  })
})
