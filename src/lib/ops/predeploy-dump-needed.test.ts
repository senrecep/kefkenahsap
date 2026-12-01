import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

// The CI deploy gate (decision 91): exit 0 = take the pre-deploy dump, exit 1 = skip it.
const script = resolve(__dirname, '../../../scripts/ops/predeploy-dump-needed.sh')
let repo: string
const sha: Record<string, string> = {}

const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf8' }).trim()
const commit = (name: string, file: string) => {
  mkdirSync(join(repo, file, '..'), { recursive: true })
  writeFileSync(join(repo, file), name)
  git('add', '-A')
  git('commit', '-qm', name)
  sha[name] = git('rev-parse', 'HEAD')
}
const run = (base: string, head: string) => spawnSync('sh', [script, base, head], { cwd: repo, encoding: 'utf8' })

beforeAll(() => {
  repo = mkdtempSync(join(tmpdir(), 'predeploy-'))
  git('init', '-q')
  commit('first', 'src/app.ts')
  commit('docs', 'docs/a.md')
  commit('migration', 'src/migrations/20261130_x.ts')
  commit('after', 'src/other.ts')
})
afterAll(() => rmSync(repo, { recursive: true, force: true }))

describe('predeploy-dump-needed.sh', () => {
  it('skips when nothing under src/migrations changed since the deployed revision', () => {
    expect(run(sha.first, sha.docs).status).toBe(1)
    expect(run(sha.migration, sha.after).status).toBe(1)
  })

  it('dumps when a migration landed since the deployed revision, even several commits back', () => {
    expect(run(sha.docs, sha.migration).status).toBe(0)
    expect(run(sha.first, sha.after).status).toBe(0)
  })

  it('fails closed: unknown or missing base revision means dump', () => {
    expect(run('', sha.after).status).toBe(0)
    expect(run('0123456789abcdef0123456789abcdef01234567', sha.after).status).toBe(0)
  })

  it('says why in one line (the CI log is the dry-run evidence)', () => {
    expect(run(sha.first, sha.docs).stdout).toMatch(/skip/i)
    expect(run(sha.docs, sha.migration).stdout).toContain('src/migrations/20261130_x.ts')
  })
})
