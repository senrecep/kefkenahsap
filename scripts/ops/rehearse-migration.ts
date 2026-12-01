/**
 * Migration rehearsal (#263, PLAN §15.3): restore a dump into the scratch DB `kefken_restore_test`, run this checkout's
 * `bun run migrate` against it, and print row counts per table before and after. The scratch DB is dropped at the end.
 *
 *   bun scripts/ops/rehearse-migration.ts <dump file> [--keep]
 *
 * Runs where the repo is (the server has no bun): a local Postgres container, by default the compose one
 * (PG_CONTAINER=kefkenahsap-postgres-1, reachable at REHEARSE_DATABASE_URL). Get the prod dump from R2 first (RUNBOOK Restore).
 * The dump holds personal data (leads): keep it out of the repo and delete it afterwards.
 */
import { spawnSync } from 'node:child_process'
import { openSync } from 'node:fs'
import { compareRowCounts } from '../../src/lib/ops/rehearsal'

const DB = 'kefken_restore_test'
const container = process.env.PG_CONTAINER ?? 'kefkenahsap-postgres-1'
const url = process.env.REHEARSE_DATABASE_URL ?? `postgres://kefken:kefken@localhost:5433/${DB}`
const [dump, flag] = process.argv.slice(2)

function die(msg: string): never {
  console.error(`rehearse: ${msg}`)
  process.exit(1)
}
if (!dump) die('usage: bun scripts/ops/rehearse-migration.ts <dump file> [--keep]')
// Never point the migrate step at anything but the scratch DB.
if (new URL(url).pathname !== `/${DB}`) die(`REHEARSE_DATABASE_URL must name the database ${DB}`)

const pg = (args: string[], stdinFile?: string) => {
  const r = spawnSync('docker', ['exec', '-i', container, ...args], {
    encoding: 'utf8',
    stdio: [stdinFile ? openSync(stdinFile, 'r') : 'ignore', 'pipe', 'pipe'],
  })
  if (r.status !== 0) die(`${args[0]} failed: ${(r.stderr || r.error?.message || '').trim()}`)
  return r.stdout
}

// Exact count(*) for every table in public, one "table|count" line each.
const COUNTS = `select table_name || '|' || (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from public.%I', table_name), false, true, '')))[1]::text
  from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1`
const counts = () => pg(['psql', '-U', 'kefken', '-d', DB, '-v', 'ON_ERROR_STOP=1', '-Atc', COUNTS])

pg(['dropdb', '-U', 'kefken', '--if-exists', DB])
pg(['createdb', '-U', 'kefken', DB])
console.log(`rehearse: restoring ${dump} into ${DB} (${container})`)
pg(['pg_restore', '-U', 'kefken', '-d', DB, '--no-owner', '--exit-on-error'], dump)
const before = counts()

console.log('rehearse: bun run migrate')
const migrate = spawnSync('bun', ['run', 'migrate'], { stdio: 'inherit', env: { ...process.env, DATABASE_URL: url } })
const after = counts()
if (flag !== '--keep') pg(['dropdb', '-U', 'kefken', DB])

const report = compareRowCounts(before, after)
if (!report.ok) die(report.errors.map((e) => e.description).join('; '))
const rows = report.value
const width = Math.max(5, ...rows.map((r) => r.table.length))
console.log(`\n${'table'.padEnd(width)}  ${'before'.padStart(8)}  ${'after'.padStart(8)}  status`)
for (const r of rows) {
  const mark = r.status === 'same' ? '' : r.status === 'down' || r.status === 'gone' ? `${r.status.toUpperCase()}  <-- check` : r.status
  console.log(`${r.table.padEnd(width)}  ${String(r.before ?? '-').padStart(8)}  ${String(r.after ?? '-').padStart(8)}  ${mark}`)
}
// Print the counts before failing too: a failed migrate is exactly when the operator needs them.
if (migrate.status !== 0) die(`migrate failed (exit ${migrate.status}); "after" above is the state the failed migrate left`)
const changed = rows.filter((r) => r.status !== 'same')
console.log(`\nrehearse: migrate ok; ${rows.length} tables, ${changed.length} changed (${changed.filter((r) => r.status === 'down' || r.status === 'gone').length} lost rows or disappeared)`)
