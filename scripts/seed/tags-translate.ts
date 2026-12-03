// #382 (owner, 2026-12-03): one-time backfill for tags created before decision 102 with only a Turkish name. Queues one
// translateDoc job per live tag missing a name in a language the site serves; the running app's job queue (src/jobs/kick.ts)
// translates them within seconds, with the same model chain, budget and provenance as a Turkish save. A hand-written
// name is never overwritten (the job keeps it); a tag with every served name, or with an unfinished job, is skipped,
// so a re-run queues nothing new, except a tag whose AI name another tag already has (the job leaves it empty, so it is
// queued, and paid for, again). Refused while AI is switched off in the panel.
// --dry-run queues nothing; a non-local database needs --yes; SITE_ENV=production is refused (run it tunnelled).
// Run: bun run payload run scripts/seed/tags-translate.ts [-- --dry-run | --yes]
import { getPayload } from 'payload'

import config from '@/payload.config'
import { queueTagBackfill } from '@/ai/translate/backfillTags'

import { guardTarget } from './i18n'

const dryRun = process.argv.includes('--dry-run')
guardTarget(dryRun)
const payload = await getPayload({ config: await config })
const r = await queueTagBackfill(payload, { dryRun })
if (!r.ok) {
  console.error(`${r.errors[0]!.code}: ${r.errors[0]!.description}`)
  process.exit(1)
}
console.log(`${dryRun ? '[dry run] ' : ''}served languages: ${r.value.targets.join(', ') || 'none'}; translateDoc: ${r.value.queued.length} tag(s) queued${r.value.queued.length ? ` (${r.value.queued.join(', ')})` : ''}`)
process.exit(0)
