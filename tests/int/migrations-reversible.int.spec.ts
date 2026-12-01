// #347: every migration's down() must run, so a rollback can get past any point. Prove up → down → up on an empty scratch DB.
// A down() that drops a table with CASCADE and then drops an FK pointing at it fails ("constraint … does not exist").
import { execSync } from 'node:child_process'
import { sql } from '@payloadcms/db-postgres'
import { getPayload, type Payload } from 'payload'
import { afterAll, beforeAll, expect, it } from 'vitest'

import config from '@/payload.config'

let payload: Payload
const base = new URL(process.env.DATABASE_URL!)
const scratch = `${base.pathname.slice(1)}_reversible`
const scratchUrl = Object.assign(new URL(base), { pathname: `/${scratch}` }).toString()
const dropScratch = () => payload.db.drizzle.execute(sql.raw(`DROP DATABASE IF EXISTS "${scratch}" WITH (FORCE)`))
// The adapter creates the missing database on connect, so the first `migrate` starts from empty.
const payloadCli = (cmd: string) =>
  execSync(`bunx cross-env NODE_OPTIONS=--no-deprecation payload ${cmd}`, {
    env: { ...process.env, DATABASE_URL: scratchUrl },
    stdio: 'pipe',
    stdin: 'ignore',
  } as Parameters<typeof execSync>[1]).toString()

beforeAll(async () => {
  payload = await getPayload({ config: await config })
  await dropScratch()
})
afterAll(async () => {
  await dropScratch()
})

it('all migrations go up, all the way down, and up again from an empty DB (#347)', () => {
  payloadCli('migrate')
  // All migrations land in batch 1, so one migrate:down rolls every one of them back, newest first.
  expect(payloadCli('migrate:down')).not.toMatch(/Error/)
  const status = payloadCli('migrate:status')
  expect(status).toMatch(/email_templates.*\bNo\b/)
  expect(status).not.toMatch(/\bYes\b/)
  payloadCli('migrate')
}, 180_000)
