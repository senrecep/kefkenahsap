// #384 (owner 2026-12-03): the nightly purgeAgentConversations job deletes Asistan chats whose last message (updatedAt,
// bumped by every save) is more than 12 months old, owner-emptied ones included. Newer chats stay.
// The fake clock is in the past, so only this file's back-dated rows are old enough to go; other suites' rows stay.
import { getPayload, type Payload } from 'payload'
import { createFakeDateTimeProvider } from 'tsentials/time'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { runPurgeAgentConversations } from '@/jobs/purgeAgentConversations'
import config from '@/payload.config'

let payload: Payload
const ids: number[] = []
const NOW = new Date('2000-06-15T03:50:00.000Z')

async function chat(updatedAt: string) {
  const doc = await payload.create({
    collection: 'agent-conversations',
    data: { conversationId: `int-purge-${updatedAt}`, title: 'Eski sohbet', messages: [] },
  })
  ids.push(doc.id)
  // Back-dated directly: Payload stamps updatedAt itself on every write.
  await payload.db.updateOne({ collection: 'agent-conversations', id: doc.id, data: { updatedAt } })
  return doc.id
}
const exists = async (id: number) => (await payload.find({ collection: 'agent-conversations', where: { id: { equals: id } }, depth: 0 })).totalDocs === 1

beforeAll(async () => {
  payload = await getPayload({ config })
})
afterAll(async () => {
  await payload.delete({ collection: 'agent-conversations', where: { id: { in: ids } } })
})

describe('purgeAgentConversations', () => {
  it('deletes chats idle for more than 12 months and keeps newer ones', async () => {
    const old = await chat('1999-06-15T03:49:00.000Z')
    const recent = await chat('1999-06-15T03:51:00.000Z')

    const deleted = await runPurgeAgentConversations(payload, createFakeDateTimeProvider(NOW))

    expect(deleted).toBeGreaterThanOrEqual(1)
    expect(await exists(old)).toBe(false)
    expect(await exists(recent)).toBe(true)
  })

  it('is scheduled nightly in the jobs config', () => {
    const task = payload.config.jobs.tasks?.find((t) => t.slug === 'purgeAgentConversations')
    expect(task?.schedule?.[0]?.cron).toMatch(/^\d+ \d+ \* \* \*$/)
  })
})
