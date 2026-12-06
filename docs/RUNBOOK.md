# Runbook

Operational notes for kefkenahsap.com. Secrets are never written here.

## Infrastructure map

| Piece | Where |
|---|---|
| Server | 45.196.28.107 (`ssh senrecep`), Dokploy, Docker 28 |
| Dokploy project | `kefkenahsap` — environments `development` (development.kefkenahsap.com) and `production` |
| Cloudflare zone | kefkenahsap.com (Free plan, SSL Full) |
| R2 buckets | `kefkenahsap` (prod media, public via `cdn.kefkenahsap.com`), `kefkenahsap-dev` (`cdn-dev.kefkenahsap.com`; the deployed dev app actually uses `kefkenahsap` with `S3_PREFIX=dev`, served at `cdn.kefkenahsap.com/dev/`), `kefkenahsap-backups` (private, DB dumps and the lead-photos archive). Live lead photos are **not** in R2: they live on the private `lead-photos` disk volume, never served by the CDN; a private bucket for them needs a new owner token (#51) |
| Cache rule | `kefken: cdn immutable` — 1 year edge + browser on both CDN hosts |
| Turnstile | widget `kefkenahsap` (kefkenahsap.com, development.kefkenahsap.com, localhost) |
| Old WordPress | still at güzelhosting (104.247.167.3) behind the apex/www records until launch (#53) |

## CI runner (GitHub-hosted)

All jobs run on GitHub-hosted runners (#314): `ubuntu-latest`, except `e2e` and Lighthouse on `ubuntu-24.04` (Playwright 1.58 cannot install Chromium deps on 26.04; move them to `ubuntu-latest` after a Playwright upgrade that supports it). The self-hosted runners on the server (`kefken-gh-runner-1/-2`, label `kefken`, Docker socket mounted) were taken offline on 2026-11-11 for security (public repo) and are no longer used.

- `test` and `e2e` run only for PRs from branches of this repository (fork guard in `ci.yml`); keep fork-PR workflows disabled in repo settings. The workflow token is `contents: read`; only `deploy` gets `packages: write`.
- Jobs use service containers (Postgres, RustFS) on **ephemeral host ports**, exported to the job env in the "Point env at this job's service ports" step.
- `deploy` builds the image on GitHub and pushes `ghcr.io/senrecep/kefkenahsap-app:<SITE_ENV>` and `:<commit sha>` to GHCR with `GITHUB_TOKEN`. The image carries only `NEXT_PUBLIC_*` and `SITE_ENV` build args (the package is public; no secret may be baked in). Dokploy then pulls `:<SITE_ENV>` (`pull_policy: always` in `docker-compose.dokploy.yml`).
- Rollback: point the compose at an earlier `:<sha>` tag in Dokploy, or re-tag that sha as `:production` and redeploy.

**One-time owner steps (#314):**
Production Dokploy holds the compose as a raw copy (image `kefkenahsap-app:${SITE_ENV}`, `pull_policy: never`), not the repo file. Until step 3 every green deploy is stale: Dokploy redeploys the old local image and the site does not get the new code.
1. Merge #314. The first deploy pushes `ghcr.io/senrecep/kefkenahsap-app:production` and `:<sha>`; Dokploy redeploys the old local image (harmless).
2. Set the new GHCR package `kefkenahsap-app` to **public** (GitHub → Packages → kefkenahsap-app → Package settings), or add a `ghcr.io` registry with a read-only token in Dokploy. A new package is private, so a pull fails until then.
3. Push the repo's `docker-compose.dokploy.yml` to Dokploy (`compose.update` or the UI): GHCR image, `pull_policy: always`.
4. Redeploy and smoke-check: `/api/health`, home page, and the running container's image digest equals the GHCR `:production` digest (the deploy job returns once Dokploy queues, so a green job does not prove the pull).
5. Delete the offline self-hosted runner registrations: `gh api repos/senrecep/kefkenahsap/actions/runners` → `gh api -X DELETE repos/senrecep/kefkenahsap/actions/runners/<id>`.

## Deploys

PRs to `main` run CI (`test` = typecheck, lint, generated files, unit + integration; `e2e` in 2 shards). A push to `main` (the merge) runs only the `deploy` job: it builds the image, takes a DB dump when the deploy carries a migration (below), pushes it to GHCR and calls Dokploy `compose.deploy` with the `production` environment's `DOKPLOY_API_KEY` secret and `DOKPLOY_COMPOSE_ID` variable. Deploys queue and never overlap. The dev environment and the `development` branch are retired (2026-10-19).

**Recommended branch protection on `main` (owner, Settings → Branches):** require status checks `test`, `e2e (1)`, `e2e (2)`, and enable "Require branches to be up to date before merging" (the merge itself does not re-run tests, so a stale branch would deploy untested). Optionally require a PR review.

Lighthouse CI runs weekly (Mondays) and on demand against production: `.github/workflows/lighthouse.yml`, report in the run's artifacts.

### Pre-deploy dump (decision 91, #263)

Migrations run when the app boots (`prodMigrations`), so a merge that adds one changes the prod schema with no human in between. The `deploy` job therefore takes a DB dump first, **only when the deploy carries a change under `src/migrations/`**, and stops when the dump fails.

- Which deploys: `scripts/ops/predeploy-dump-needed.sh` diffs `src/migrations/` between the revision of the current GHCR `:production` image (label `org.opencontainers.image.revision`) and the merged commit. A deploy stopped by the gate leaves `:production` on the old image, so the next deploy still sees that migration. Unknown revision = dump. The step log says `skipped, no change under src/migrations/ since <sha>` or `needed, migrations changed since <sha>:` plus the files.
- How: Dokploy `POST /api/schedule.runManually` with the existing `DOKPLOY_API_KEY`. Dokploy runs the schedule's command with `docker exec` in `kefken-backup`, waits for it and answers 500 when it exits non-zero (checked in Dokploy's source, `schedule.runManually` → `runCommand`, 2026-11-30; proven on our Dokploy 2026-12-06: schedule `Ro8fTF7iM3boF_qPuHteZ`, run → `/backups/pre-deploy-20261206-080020.dump`). No SSH key from CI to the server.
- Order in the job: build → push `:<sha>` → dump → push `:production` → `compose.deploy`. `:production` is pushed only after the dump, because compose pulls it (`pull_policy: always`) and migrates on boot.
- Result: `/var/lib/kefken-backups/production/pre-deploy-YYYYmmdd-HHMMSS.dump` (temp name + `pg_restore -l` check like the nightly dump). It stays local, is not uploaded to R2, and is deleted after 30 days (nightly run and the next pre-deploy dump; personal data, PLAN §3.2).
- Failure: the job ends red with `Pre-deploy dump failed; deploy stopped`; the site keeps running the old image. Dokploy → production → `app` → Schedules → "pre-deploy dump" → logs has the `pg_dump` error. Fix it, then re-run the failed job (Actions → Re-run jobs) only while it is still the newest commit on `main`: a re-run builds its original commit, so re-running an older job after a later deploy rolls the code back onto the newer schema. Otherwise merge (or re-run) the newest one. `DOKPLOY_PREDEPLOY_SCHEDULE_ID` unset counts as a failure for a migration deploy.
- `compose.deploy` or the Dokploy rollout fails after the dump: `:production` already points at the new revision, so the next deploy diffs from it and does **not** dump again, though the migration only runs during that rollout. Re-run the job promptly (same rule: newest commit only), or check the pre-deploy dump is recent before the next deploy and take one by hand (Dokploy → Schedules → "pre-deploy dump" → Run) if it is not.

**One-time setup (owner):**
1. Dokploy → project `kefkenahsap` / `production` → compose `app` → Schedules → Create: name `pre-deploy dump`, type Compose, service `kefken-backup`, shell `sh`, any cron expression with the schedule **disabled** (it only runs when CI asks), command = the whole content of `scripts/ops/predeploy-dump.sh`. When that file changes, paste it again.
2. Run it once from the Dokploy UI and check its log ends with `wrote /backups/pre-deploy-….dump (…)`.
3. Copy the schedule id (Dokploy API `schedule.list`, or the URL) into the repo variable `DOKPLOY_PREDEPLOY_SCHEDULE_ID` (Settings → Environments → production → Variables).
4. Prove the API route with the key CI uses (also proves our Dokploy version has it): `curl -sS --fail-with-body -X POST "$DOKPLOY_URL/api/schedule.runManually" -H "x-api-key: $DOKPLOY_API_KEY" -H 'Content-Type: application/json' -d '{"scheduleId":"<id>"}'` → 2xx, and the schedule log ends with `wrote …`.
5. Update the raw compose in Dokploy from `docker-compose.dokploy.yml` (the nightly run now also prunes `pre-deploy-*.dump` after 30 days) and redeploy.
6. Prove the stop once: temporarily change the schedule command to `exit 1`, merge a new PR with a migration (re-run a deploy job only if it is the newest commit on `main`; an older one would push old code over the newer schema), see the job stop before `Push the environment tag`, put the command back, re-run the job. Paste both logs into #263.

### Migration rehearsal

A migration that changes data (backfill, move, delete) is rehearsed on a copy of the latest prod dump before its PR merges; the row-count output goes into the PR (PR template).

```bash
docker exec <project>-kefken-backup-1 rclone cat r2:kefkenahsap-backups/production/<newest kefken-*.dump> > /tmp/prod.dump   # on the server
scp senrecep:/tmp/prod.dump ~/kefken-prod.dump && ssh senrecep rm /tmp/prod.dump    # personal data: never into the repo
docker compose --profile local up -d postgres
bun scripts/ops/rehearse-migration.ts ~/kefken-prod.dump    # restore into kefken_restore_test, bun run migrate, counts before/after
rm ~/kefken-prod.dump
```

It refuses any target but the scratch DB `kefken_restore_test` (`REHEARSE_DATABASE_URL`, container `PG_CONTAINER`, defaults: local compose) and drops it at the end (`--keep` keeps it). Tables marked `DOWN` or `GONE` lost rows: explain each in the PR or fix the migration.

### Rollback after a migration deploy

Migrations are additive (PLAN §15.3), so the old image usually runs on the new schema.
1. **Code only** (data fine, the new release misbehaves): `docker pull ghcr.io/senrecep/kefkenahsap-app:<previous sha>`, re-tag it as `:production`, push, and redeploy in Dokploy (CI runner section). The previous sha is the "deployed revision" line in the failed deploy's log. The schema stays migrated; the old code ignores the new columns.
2. **Data damaged** (the migration broke or lost rows): roll the image back as in 1, then restore the pre-deploy dump written by that deploy (`F=$(ls -1t /var/lib/kefken-backups/production/pre-deploy-*.dump | head -1)`) with the Restore steps under Backups (rehearse into the scratch DB first). Writes made between the dump and the restore are lost: check `leads` in the live DB first and re-enter them by hand.
3. Fix forward in a new PR (a new migration); never edit a migration that already ran in prod. Don't use `payload migrate:down` in prod: the generated down steps are not tested (the `email_templates` one fails on a missing constraint, found while building #263).

### Development environment (retired 2026-10-19; kept as history)

- Dokploy compose `app` (id `4bzOPqDN2wxfKo-57uaGV`) in project `kefkenahsap` / environment `development`, raw compose = `docker-compose.dokploy.yml`, isolated deployment.
- Domain `development.kefkenahsap.com` → service `app:3000`, Let's Encrypt; Cloudflare proxied.
- Env vars live only in Dokploy (generated secrets) and in the owner's local `.dokploy-dev.env`; basic-auth credentials in the owner's local `development-access.txt`.
- When `docker-compose.dokploy.yml` changes, update the raw compose in Dokploy (`compose.update` with the file content) before deploying.
- `SITE_ENV` in the Dokploy env must equal the CI environment name (`development`/`production`): the compose runs image `kefkenahsap-app:${SITE_ENV}` with `pull_policy: never`.
- Production: deploy job is disabled until the repo variable `PRODUCTION_DEPLOY_APPROVED=true` is set by the owner (GitHub plan has no environment reviewers).

### Production environment

- Dokploy compose `app` (id `e9_MpMOeFkF1QLwEItoeq`, appName `compose-reboot-haptic-feed-t5r4ra`) in project `kefkenahsap` / environment `production`, raw compose = `docker-compose.dokploy.yml`, isolated deployment. The same environment holds the unrelated `wood-material-calculator` stack.
- Env in Dokploy and in the owner's local `.dokploy-prod.env`; `COMPOSE_PROFILES=backup`, no basic auth.
- Go-live (deploy gate, dev → prod data promotion with `scripts/launch/promote-sanitize.sql`, domain/TLS, DNS, rollback): `docs/LAUNCH.md`. After launch, content is edited only in the prod admin.

### New image sizes for existing media

When `Media.upload.imageSizes` gains a size (`w480` in #116, `w800` and the 400×711 phone-hero `portrait` crop in #129), the deploy runs the migration, but existing approved media only gets the new size from a one-off script. Until it runs, the home hero on phones keeps cropping the landscape w960.
- It is idempotent: it skips media that already has the size or whose original isn't wider, so a re-run only does what is left.
- It reads each original from S3, writes only the new derivative and its size entry, and never rewrites the original or the other sizes.
- It prints the database host, bucket and endpoint first. Unless both the database and the S3 endpoint are local, it needs `--yes`.
- `--dry-run` still downloads and encodes every photo (so it takes about as long as a real run) but writes nothing.

```bash
# With the environment's DB tunnelled to localhost (e.g. ssh -L 15432:<pg-container-ip>:5432 <server>) and the
# environment's S3 + MEDIA_PUBLIC_URL values in a local env file (never committed):
set -a; . ./.dokploy-dev.env; set +a
export DATABASE_URL=postgres://<user>:<pass>@localhost:15432/<db>
bun run payload run scripts/media/add-sizes.ts -- --dry-run   # counts only, writes nothing
bun run payload run scripts/media/add-sizes.ts -- --yes       # ~2.5 min for 568 photos locally
```

Check the printed host, bucket and endpoint before adding `--yes`. Run it after the deploy that carries the migration; until then, pages simply use the existing sizes.

### CDN purge of deleted and replaced media (#185)

Media is served from `cdn.kefkenahsap.com` / `cdn-dev.kefkenahsap.com` with a one-year edge cache. Deleting a media document (or replacing its file) removes the objects from R2, but Cloudflare would keep serving them for up to a year. The app therefore purges the exact URLs (main file + every size) through the Cloudflare API after a delete or file replace. It never blocks or fails the save/delete; a failure is logged (`media: CDN purge after … failed`) and sent to GlitchTip when `SENTRY_DSN` is set.
- **Pending (owner):** in Cloudflare → My Profile → API Tokens → Create Custom Token, permission **Zone → Cache Purge → Purge** only, Zone Resources **Include → Specific zone → kefkenahsap.com**, nothing else (no DNS, no edit scopes, no other zones). Put it in the Dokploy env of **both** `development` and `production` as `CLOUDFLARE_PURGE_TOKEN`, with `CLOUDFLARE_ZONE_ID=04160cf76d6ba4ad5d37d83145eaae57`; update the raw compose in Dokploy from `docker-compose.dokploy.yml` (it now passes both variables to `app`), then redeploy. Until then the app logs once `media: CLOUDFLARE_ZONE_ID / CLOUDFLARE_PURGE_TOKEN not set; …` and skips the purge.
- Files deleted before the token was set are still cached: purge them by URL from the Cloudflare dashboard (Caching → Configuration → Custom Purge), or wait out the cache.

### Old WP URLs of trashed and deleted photos (#279)

The proxy sends an old WP upload/attachment URL (and the photo's own gallery page) of a trashed photo to its category page with a 302, and of a photo deleted for good with a 301 (tombstone, decisions 71/88/94/95). It reads the list from `GET /api/media/tombstones` on its own app (30 s cache), guarded by the shared secret `INTERNAL_API_TOKEN`.
- **Pending (owner):** put a random value (32+ characters, e.g. `openssl rand -hex 32`) into the Dokploy env as `INTERNAL_API_TOKEN`, update the raw compose from `docker-compose.dokploy.yml` (it passes the variable to `app`), then redeploy. Until then the endpoint answers 404 and those URLs keep their old map target (a deleted photo's upload URL would point at a CDN file that is gone).

### Trash purge (#280)

The `purgeTrash` job runs daily at 03:30 (container clock, Payload job schedule `30 3 * * *`) and deletes for good every document that went to the trash more than 7 days ago (`deletedAt`, written by the server; decision 69). It takes the trash-enabled collections from the config, media last. A legacy WP photo keeps its tombstone (#279), the storage plugin deletes the objects from R2, and the CDN URLs are purged as for any delete (#185). A document that cannot be deleted is logged (`purgeTrash: not deleted: …`) and sent to GlitchTip when `SENTRY_DSN` is set; the next run tries it again.
- **Accepted (PLAN §15.5):** while a photo is in the trash its files stay in R2 and the CDN keeps serving them to anyone who has the exact URL. They go only when the job deletes the photo for good. To remove a file sooner, the admin deletes the photo for good from the trash.
- After the purge a photo's files cannot be brought back: R2 has no object versioning and the media bucket has no separate copy (decision 111). The nightly DB dump keeps only its record.

The `purgeAgentActions` job runs daily at 03:45 (`45 3 * * *`) and deletes Asistan confirmation cards (`agent-actions`) still pending after their 10-minute window (decision 100). Executed, rejected, failed and expired rows are the audit log and stay.

The `purgeAgentConversations` job runs daily at 03:50 (`50 3 * * *`) and deletes saved Asistan chats (`agent-conversations`, "Geçmiş") whose last message (`updatedAt`) is more than 12 months old, chats of deleted users included (owner decision 2026-12-03, #384).

### CDN must not cache 404s for a year (#216)

Incident 2026-10-18: a photo's old URLs were requested after a rename and answered 404; the `kefken: cdn immutable` rule cached that 404 for a year (`cache-control: max-age=31536000`, `cf-cache-status: HIT`). A new upload that reused the same keys then kept getting the cached 404.

- **App side (in code):** every new upload (create and file replace) purges its own URLs (original + all sizes) after the objects are written, and every object the app writes (upload, SEO rename copies, `add-sizes` script) carries `Cache-Control: public, max-age=31536000, immutable` and its content type. `tagImage` reads the image from the bucket, never from the CDN.
- **Pending (owner, Cloudflare dashboard, no code change):** on the `kefken: cdn immutable` rule set **Edge TTL → "Use status code TTL"** with `200-299` = 1 year and `400-599` = **No store / do not cache** (at most `404` = 60 s if no-store is not offered). Once the app with the header above is deployed, set **Browser TTL → "Respect origin"** (`respect_origin`): the browser then keeps files for a year only because the app says so, not for error pages.
- **Time bound:** the Cache-Control rewrite runs inside the upload request (it holds the DB transaction), so it has 5 s in total (`CACHE_CONTROL_BUDGET_MS`). On a slow bucket the upload still succeeds and the purge still goes out; the objects then keep no `Cache-Control` and the log shows `media: could not set Cache-Control on the new files`.
- **Post-deploy check:** upload a photo on dev, then `curl -sI <its cdn-dev URL> | grep -i cache-control` must show `cache-control: public, max-age=31536000, immutable`. Only then switch the zone's Browser TTL to `respect_origin`.
- Check: `curl -sI https://cdn.kefkenahsap.com/does-not-exist.webp | grep -iE 'cache-control|cf-cache-status'` must not show `max-age=31536000`. A stuck 404 on a real file: purge its URL (Caching → Custom Purge).

### Cache-Control on objects stored before #216 (#219)

Objects the app wrote before #216 (the seeded originals and every size, ~3.2k under `dev/` on dev) have no `Cache-Control`. With the zone's Browser TTL on "Respect origin", browsers do not keep them. `scripts/media/backfill-cache-control.ts` lists every object under `S3_PREFIX` (orphans and legacy files too), HEADs each, and self-copies the ones whose `Cache-Control` is not `public, max-age=31536000, immutable` with `MetadataDirective: REPLACE`.
- `Content-Type` is kept as stored (a missing or generic one is inferred from the extension); the other headers and user metadata are copied over; the bytes are never rewritten and nothing is deleted.
- Idempotent and resumable: a re-run skips what already has the header. 16 requests in parallel; the SDK retries throttling and 5xx with backoff. A failed key is printed and counted, the exit code is 1.
- No Payload or database needed. It prints bucket, prefix and endpoint first; a non-local endpoint needs `--yes` (or `--dry-run`).
- The edge cache is not touched (it forces 1 year anyway); browsers pick the header up on their next fetch.

```bash
set -a; . ./.dokploy-dev.env; set +a   # S3_* of the environment (never committed); S3_PREFIX=dev/ on dev
bun scripts/media/backfill-cache-control.ts --dry-run   # counts only
bun scripts/media/backfill-cache-control.ts --yes
curl -sI https://cdn-dev.kefkenahsap.com/<a seeded file> | grep -i cache-control
```

### Page caching and Cloudflare HTML (#211)

Public pages are ISR: Next renders each one on its first request and keeps it in `.next` until a Payload save revalidates its tags (immediately, #192) or its data's `revalidate` time passes (1 h). Responses carry `Cache-Control: s-maxage=3600, stale-while-revalidate=…`. Query URLs that change a page (`?kategori`, `?etiket`, `?sayfa`) render per request (`no-store`); tracking parameters stay on the cached page. Unknown URLs answer 404 without being stored.

- **The app never purges Cloudflare's HTML.** Tag revalidation refreshes only Next's own copy; the Cloudflare purge exists for media files only (above). So an HTML Cache Rule at the edge **must not honour the origin's `s-maxage`** (1 h of stale pages after every admin save): set **Edge TTL = 5 minutes, override origin** (PLAN §10), and Browser TTL = respect origin. Longer edge caching needs an HTML purge from the Payload hooks first (PLAN §3, not built).
- Rule scope: `kefkenahsap.com` hostname, not `/admin*`, not `/api/*`, not `/` (root redirect depends on cookie / Accept-Language). "Ignore cache-control, use 5 min" also keeps the per-request query pages and 404s for 5 min: acceptable, public pages hold nothing personal. Never apply the rule to development (Basic auth).
- **404 floods:** the page cache is a bounded in-memory LRU (`next.config.ts`, `isrFlushToDisk: false`), so scans cannot fill the disk, but a burst of made-up URLs can push real pages out of it, and those pages then re-render on their next visit. Add a Cloudflare rate-limiting rule on 404 responses (LAUNCH 1B).
- Pages send no `Set-Cookie` (the language switcher writes `NEXT_LOCALE` in the browser), which Cloudflare requires to store a response.
- Development: behind Basic auth every page answers `Cache-Control: private, no-store`, so no shared cache keeps an authorised page; Next's own ISR still works there.
- **Sitemaps (#243):** `/sitemap.xml` is an index of per-locale children, `/sitemaps/<locale>-pages.xml` and `/sitemaps/<locale>-photos.xml` (each ~3.5 MB at most; 16,400 URLs in all). They render per request from tag-cached data (a few ms warm, ~1–3 s cold after a deploy) and send `Cache-Control: public, max-age=0, s-maxage=3600, stale-while-revalidate=86400`. XML is not on Cloudflare's default cached extensions, so the edge keeps them only through a Cache Rule. The HTML rule above (hostname scope) already covers them: 5 minutes at the edge. **Optional (owner, Cloudflare dashboard):** a sitemap rule placed after it (later rules win), URI path equals `/sitemap.xml` or starts with `/sitemaps/` → Eligible for cache, Edge TTL = respect origin, keeps them the full hour (an hour of stale sitemap after a save is harmless, unlike HTML).
- Not done, owner decision: turn off Cloudflare **Email Obfuscation** (rewrites the HTML, risks React hydration errors, adds a script) and **Web Analytics** (Umami + consented GA4 already cover it; the beacon adds ~10 KB of legacy JS).

### Cloudflare Web Analytics (RUM) (#221)

Owner decision 2026-10-18: Web Analytics stays **on** for `kefkenahsap.com` in the zone's automatic mode "Enable, excluding visitor data in the EU". Cloudflare injects a cookieless beacon (`static.cloudflareinsights.com`) at the edge; nothing in the app loads it. It sends page-load performance data (Core Web Vitals, page URL, referrer, and browser/OS/country derived by Cloudflare) to Cloudflare, sets no cookie and is therefore not behind the consent banner. The KVKK notice (Cloudflare recipient entry) and the cookie policy (`cfAnalytics` section) say so in all locales; if the setting is turned off, remove both texts and bump `KVKK_TEXT_DATE` + the hash in `src/content/legal/legal.test.ts`. Check: Cloudflare → Analytics & Logs → Web Analytics.

### Loading translations

Translations for the locales other than TR/EN live in `seed/i18n/<locale>/`, which mirrors `seed/` (`content/**`, `media-meta/**`, `media-meta-archive/**`). TR/EN text fixes for the seeded photos live in `seed/i18n/sentence-case.json` (titles) and `seed/i18n/text-fixes.json` (any field, e.g. captions). The loaders fill only empty fields and skip missing files. A re-run writes nothing.
- Categories, guides, pages and project stories (drafts only) land as **new drafts**.
- **Publishing a document in any locale also publishes its seeded drafts in every locale.** Payload's `_status` covers the whole document (`localizeStatus` is off). Review ru/de/ar too, or roll the draft back, before publishing.
- Reference locations and photo texts have no drafts, so they are live as soon as they are written. `media-locales` never changes a photo's `status`, so pending archive photos stay pending.
- `media-text-fixes` changes a TR/EN field only while it is still exactly the seeded text. Owner edits are kept.
- `project-story-fixes` (#148) rewrites project titles/stories in every locale only while they are still exactly the old seeded text, and fills `year` only while empty. A published project gets a new published version with just those fields; one with unpublished draft edits is skipped and listed. Run it before re-running `project-drafts.ts` (that script finds projects by the new TR title).
- `content.ts` checks the overlay slugs before writing. A slug used twice in a locale, or already used by another document, stops the run and names the file.
- Every script prints `host:port/database` first and refuses `SITE_ENV=production`. A non-local host needs `--yes`. A tunnelled DB reads as `localhost`, so check the database name and run `--dry-run` first where there is one. `SEED_REMOTE=1` (set by the dev runner) marks the database remote even when it reads as `localhost`, so `--yes` is required.
- `media-locales` and `media-text-fixes` carry on past a failing photo, list its seedKey, and exit 1.
- `seo-filenames` (#209) queues a `seoRename` job for every approved or hidden, non-seeded photo whose file is not yet SEO-named (and has no unfinished job). It renames nothing itself: the server's job runner (every 10 s, #272) runs the jobs, the same ones an approval queues. A job copies the original and every size to `<seoName>.webp` / `<seoName>-<W>x<H>.webp`, points the document at the copies (no second watermark), then deletes the old objects and purges their CDN URLs (needs `CLOUDFLARE_*`). Pending photos are renamed when approved. Idempotent. Without the script, approved admin uploads from before this change (`seoRenamed` false) are renamed too, on their first save after the deploy. A replaced file never reuses a name that was public (`-2`, `-3`: the CDN keeps media for a year). **The public URL of an approved photo changes**, so run `--dry-run` first and read the list. Failed jobs show in Payload's job queue (`payload-jobs`, `hasError`); the photo then keeps its old name and files.

```bash
bun run payload run scripts/seed/content.ts            # categories, pages, guides, reference locations
bun run payload run scripts/seed/project-stories.ts    # draft projects: title + story
bun run payload run scripts/seed/media-locales.ts -- --dry-run && bun run payload run scripts/seed/media-locales.ts
bun run payload run scripts/seed/media-text-fixes.ts -- --dry-run && bun run payload run scripts/seed/media-text-fixes.ts
bun run payload run scripts/seed/project-story-fixes.ts -- --dry-run && bun run payload run scripts/seed/project-story-fixes.ts
bun run payload run scripts/seed/seo-filenames.ts -- --dry-run && bun run payload run scripts/seed/seo-filenames.ts -- --yes   # dev: SEED_REMOTE=1 needs --yes
```

Editorial picks (#150): `seed/editorial/picks.json` (hero, phone hero, featured projects, category covers, homepage FAQ refs, each with its reason) and `seed/editorial/tags.json` (gallery tags in 5 locales + the raw per-photo values they map from). `scripts/seed/editorial.ts` fills only what is empty: tags are added to photos (never removed), the homepage gets all default sections on an empty layout (else only an empty hero photo / FAQ), projects are featured only while none is, covers only where unset. A document with a pending draft gets a new draft; one whose latest version is published (and the never-configured homepage) is written published. Run `bun run payload run scripts/seed/editorial.ts -- --dry-run`, then without it (after `seed.ts`, `content.ts` and `project-drafts.ts`). The running site caches pages for an hour: restart `bun dev` after clearing `.next/dev/cache/fetch-cache` to see the result locally.

Run these after `seed.ts` and `archive.ts`, and pass flags after `--` (e.g. `-- --yes`). `--force` on the first two overwrites with the committed text, as new drafts. `media-text-fixes.ts -- --seed-files` rewrites the committed `seed/media-meta*` JSONs instead of the DB.

### Guide covers, byline and wood samples (#146)

`scripts/seed/guides-finish.ts` brings guides seeded before #146 up to the committed seed. Per guide (matched by its TR slug) it sets the cover named in `seed/content/guides/<file>.json` (`cover`: the SEO filename of an approved library photo, picked by the guide's related categories) only while the cover is empty, and turns the founder byline (`showAuthor`) on. A checkbox can't tell an owner's deliberate "off" from the old default: pass `--skip-author` if the owner has switched a byline off. In `ahsap-turleri` it replaces the old build notes with the reader-facing table note (in every locale, only while the stored text is still exactly the old one) and inserts the `woodSamples` block after that note, only if absent. Writes go to each guide's latest version: a published guide stays published, a draft stays a draft. A re-run writes nothing. New databases get all of this from `content.ts` (a markdown line `<!-- block:woodSamples -->` becomes the block).

```bash
bun run payload run scripts/seed/guides-finish.ts -- --dry-run && bun run payload run scripts/seed/guides-finish.ts
```

### Re-picked covers and extra category links (#156)

`scripts/seed/editorial-swaps.ts` applies `swaps` and `projectCategories` from `seed/editorial/picks.json`: guide covers, the Korkuluk ve Çit cover and the "Su kenarında…" project hero are re-picked for lighter watermarks, and four projects get a category their photos clearly show. A cover is replaced only while it is still exactly the previous pick (same media id; for the project, no cover and the same first gallery photo). Categories are appended only while a project still has exactly its seeded category. Anything else is the owner's choice and is left alone. Checks run on each document's latest version: published stays published, a pending draft gets a new draft. A re-run writes nothing. Run it after `editorial.ts` and `guides-finish.ts`. New databases still need it for the project hero and the category links.

```bash
bun run payload run scripts/seed/editorial-swaps.ts -- --dry-run && bun run payload run scripts/seed/editorial-swaps.ts
```

### Homepage defaults in the admin (#213)

An empty section heading (or empty Süreç steps) still renders: the site falls back to `messages/<locale>/home.json`. `scripts/seed/homepage-defaults.ts` copies exactly that text into the empty admin fields of every locale (headings, hero subheading, Süreç steps), so the admin shows what the site shows. It never overwrites a value, keeps block ids and order, and publishes (every locale, like the admin's publish button). It refuses when the latest version is a draft that differs from the published one (`--use-draft` fills that draft instead). It checks that the text the site renders is unchanged and reads every locale back after writing. A re-run writes nothing. Before writing it saves a snapshot of every locale to the temp dir (path printed) and restores it if the read-back fails. After the run the admin values are the source: later edits to `messages/*/home.json` no longer reach the homepage sections (the hero subheading and the meta description, `t('heroText')`, can drift apart).

```bash
bun run payload run scripts/seed/homepage-defaults.ts -- --dry-run && bun run payload run scripts/seed/homepage-defaults.ts -- --yes
```

### Category rename and new categories (#172)

Run only after the owner has approved it. Until then, the deployed code works with the old data. "Ahşap Yapılar" stays live under its old slugs, and the new slugs (`/tr/sundurma-ve-ahsap-cati`…) redirect to them.

1. **`scripts/seed/categories-rename.ts`** renames the same record to "Sundurma ve Ahşap Çatı" (`CATEGORY_RENAMES` in `src/seed/categories.ts`), so photos, cover, projects and order stay.
   - Per locale, name and slug move only while they still hold the old seeded value.
   - shortDesc, body and FAQ are replaced only while the intro is still the old seeded one. Otherwise only empty fields are filled.
   - Two cases print `WARNING`: the name or slug moves but the owner's edited shortDesc or body stays, or `seo.title`/`seo.description` are set. Check those by hand.
   - A published category with a newer unpublished draft is skipped and the run exits 1. Payload builds every write on the latest version, so publishing the rename would publish that draft as well. `--publish-drafts` does exactly that, on purpose. Use it only after you have looked at the draft (e.g. a seeded `content.ts` draft) in the admin.
2. **`scripts/seed/categories-new.ts`** creates the five new categories with their texts, published in all five locales.
   - An existing one only gets its empty fields filled.
   - A published one with an unpublished draft is skipped and the run exits 1.
3. **`scripts/seed/editorial-swaps.ts`** moves the Sundurma cover from the cabin photo to `ahsap-yapilar/60.webp`, only while the cover is still the old pick.
4. **Make it live:** redeploy the app, or open any category in the admin and save it once (that save runs inside Next and invalidates the category cache). Do this as the last step every time. Without it the running site keeps serving the old answers for up to an hour (see "Cache" below).

```bash
bun run payload run scripts/seed/categories-rename.ts -- --dry-run      # add --publish-drafts if it lists a draft you checked
bun run payload run scripts/seed/categories-rename.ts
bun run payload run scripts/seed/categories-new.ts -- --dry-run && bun run payload run scripts/seed/categories-new.ts
bun run payload run scripts/seed/editorial-swaps.ts -- --dry-run && bun run payload run scripts/seed/editorial-swaps.ts
# then step 4: redeploy, or save a category once in the admin
```

Every script exits 0 on a clean run. A re-run writes nothing.

**Cache:** the scripts run outside Next, so they cannot invalidate the site's `unstable_cache`, which revalidates after 1 hour. Until it does, the running app still serves the old answers:
- `/tr/sundurma-ve-ahsap-cati` keeps redirecting to `/tr/ahsap-yapilar`, which still renders.
- The five new categories answer 404 and are missing from the nav and sitemap.

To make the change live at once, redeploy, or save the category once in the admin (that save runs inside Next and invalidates the tags).

After the rename, every old localized path (`/tr/ahsap-yapilar`, `/en/wooden-structures`, `/ru/derevyannye-konstruktsii`, `/de/holzbauten`, `/ar/hayakil-khashabiya`) answers 308 (permanent) to the new path with the query kept. Before it, the new paths answer 307 (temporary) to the old ones. The check for which slug exists is never cached, so the two can never redirect to each other. The category page does this on a miss (`src/lib/category/rename.ts`). The WordPress `/ahsap-yapilar/` answers 301 to `/tr/sundurma-ve-ahsap-cati`. The old slugs are reserved: no other category may take them.

### Photo taxonomy load (#175)

Loads the owner-approved photo taxonomy (`seed/taxonomy/photo-plan.json`): 156 live photos are moved to their new category, 2,686 archive photos are imported (all published except 20 the tagger doubted), product-type and other tags are added, 43 files with stacked watermarks are replaced, covers are set for the new categories, and same-category duplicates are hidden (set to `pending`, never deleted). Every script only adds, or changes state that is still exactly what the plan expects. Anything else is listed and left alone. A re-run writes nothing. Each script exits 1 if anything failed, and supports `--dry-run`. A remote database (or `SEED_REMOTE=1`) needs `--yes`.

Run this after the #172 steps above. The scripts run on the laptop against the dev database and bucket (the dev runner passes `SEED_REMOTE=1` and `KEFKEN_*`). They need:
- `KEFKEN_ARCHIVE`: the `kefken-data/Kaliteli` folder.
- `KEFKEN_WORKSPACE`: the folder holding `kefken-data/` and `image-work/`.
- `KEFKEN_CONCURRENCY`: uploads at once, default 4.

```bash
export KEFKEN_ARCHIVE=<…>/kefken-data/Kaliteli KEFKEN_WORKSPACE=<…>/kefkenahsap-workspace
STEPS="taxonomy-reassign taxonomy-import taxonomy-tags taxonomy-remedy taxonomy-covers editorial-swaps taxonomy-dedup"
# 1) every dry run first, and read the lists (a later step's dry run cannot see what an earlier step will write)
for s in $STEPS; do bun run payload run scripts/seed/$s.ts -- --dry-run || break; done
# 2) then the real runs, in order
for s in $STEPS; do bun run payload run scripts/seed/$s.ts -- --yes || break; done
# last: restart the app so its page cache (unstable_cache, 1 h) drops the old answers
ssh senrecep 'docker restart compose-hack-multi-byte-system-ysiihc-app-1'
```

Order matters:
- `taxonomy-tags` runs after the import, so the new photos get their tags on the first pass.
- `taxonomy-dedup` runs last, so it sees the final covers. A copy that a project, cover, homepage or rich-text body uses is never hidden; the other copy is hidden instead, or neither when both are in use.

Import and remedy:
- Each photo is created `pending`, and its final status is written only after its EN texts are in and its stored file has been checked. A run that dies half-way is resumed by the next run.
- A replaced file that fails the check is listed as "replaced but unverified". Check those by hand.
- Finish with the app restart above, as merge-load does (`docker restart` of the app). The scripts cannot invalidate the running app's cache.

### Language review of the 2026-10-16 texts (#180)

`scripts/seed/text-fixes-180.ts` applies the review to a database that already has the #172 categories and the #175 archive photos, plus the AR default meta description in site settings. `seed/i18n/text-fixes-180.json` holds the replaced texts; the new ones are the committed seed. A field is written only while it still holds exactly the replaced text, so owner edits stay. Categories are written published, and one with an unpublished draft is skipped and the run exits 1. Photo `status` is never touched. A re-run writes nothing.

```bash
SEED_REMOTE=1 bun run payload run scripts/seed/text-fixes-180.ts -- --dry-run
SEED_REMOTE=1 bun run payload run scripts/seed/text-fixes-180.ts -- --yes
# then restart the app (or save a category once in the admin), as above
```

## Job runner (#272)

Background jobs (AI tagging, translations, SEO renames, the daily KVKK retention) run inside the app process, in `src/jobs/kick.ts`. Every 10 seconds one round runs: `handleSchedules` (queues the 03:00 `purgeExpiredLeads`), then the `default` queue (5 jobs per round, so at most 5 AI calls at once), then `media-files` (50 per round, S3 copies only), then `ai-wizard` (3 per round, one paid wizard call each, #296; `POST /api/ai/runs` asks for a round at once instead of waiting for the tick). Rounds never overlap. There is no Payload cron: `jobs.autoRun` only starts the kick, and only where Payload starts its crons: at server start (`src/instrumentation.ts` `register()` starts it, #348), so it runs even if nobody opens the admin; if that start fails (e.g. the DB is not up yet) it retries twice, 5 s apart (logging `[jobs] job runner boot start failed, retrying`); if all three attempts fail it logs `[jobs] could not start the job runner at boot` and only the first admin or REST (`/api`) request starts it, so after a deploy check the app logs for that line (or open the admin once). Never in `next build`, migrations or scripts. The boot start uses the same cached Payload instance (and DB pool) as the app, not a second one. A queued job waits up to 10 s plus the round in front of it (a slow AI call in the default queue also delays `media-files`, which runs after it). Under Vitest `shouldAutoRun` is false and nothing runs on its own (#192).

- **One app replica is assumed.** `docker-compose.dokploy.yml` has one `app` service with no `deploy.replicas`. If the app ever runs as more than one replica, each would run its own kick, and two processes can take the same job or the same photo's concurrency key (Payload's claim is not atomic). Then apply the owner's decided fallback (it does not make the claim atomic across replicas, it only removes the in-process kick): in `src/payload.config.ts` replace the `autoRun` function with `[{ cron: '*/10 * * * * *', queue: 'default', limit: 5 }, { cron: '*/10 * * * * *', queue: 'media-files', limit: 50 }, { cron: '*/10 * * * * *', queue: 'ai-wizard', limit: 3 }]`.
- A job left "processing" by a process that died is released on the next start once it is 15 minutes old (`releaseStuckJobs`). Until then its photo (concurrency key) or its schedule is blocked. A wizard run (Hazırlananlar) still "queued" or "running" after 15 minutes is marked failed ("Hazırlık yarıda kaldı") on the next job round, every 10 seconds, not only at startup (`releaseStuckRuns`).

## Owner notes (admin)

### Monthly: delete notification mails and WhatsApp chats older than 2 years (KVKK notice, #195)

The privacy notice promises that notification e-mails and WhatsApp messages are kept for 2 years. In the admin, the daily retention job deletes leads, their photos and outgoing e-mails ("Giden E-postalar") after 2 years; when a lead is deleted, the e-mails written to it go with it. Nothing deletes the mailbox and WhatsApp copies automatically, so once a month:
- Gmail (the `LEADS_NOTIFY_EMAIL` inbox): search `older_than:2y from:<sender>`, where `<sender>` is the Resend from-address of the "Yeni talep" mails. Select all results, delete them, then empty the Bin.
- Gmail, same inbox: also search `older_than:2y from:info@kefkenahsap.com`. These are the BCC copies of e-mails sent from the admin ("Giden E-postalar", #254). Delete them the same way.
- WhatsApp (the business phone): delete chats with customers whose last message is older than 2 years.

- **After saving in the admin, the public page shows the new version on the next load** (#192). The revalidate hooks expire the cached data at once (`revalidateTag(tag, { expire: 0 })` in `src/hooks/revalidate.ts`), so the first visit after a save waits for a fresh render (a second or two) instead of showing the old page. Before #192 they used `'max'` (stale-while-revalidate): the first load after a save showed the old version, the next one the new. Still possible after a save: a tab that was already open keeps its page until it is reloaded, and a scripted seed run (no Next runtime) needs an app restart, as the seed sections below say.
- **New photos get their texts in every language** (#192, `tagImage@4`): one AI call writes title, alt text and caption in TR, EN, RU, DE and AR, only into empty fields. Text you typed in any language is never replaced. The photo stays "Onay bekliyor" until you approve it; the Galeri card shows the AI's confidence, whether the photo fits the category (flagged "Kontrol edin" when confidence is under 50% or it does not fit) and the tags "Onayla" will add.
- **Other languages follow the Turkish text** (#203): when you change a photo's Turkish title, alt text or caption, the other languages are re-translated within about 10 seconds, except a language someone edited by hand, which is kept and shown as "Elle düzenlendi, güncel olmayabilir". "Diğer dillere yeniden çevir" (Galeri card, photo edit page) re-translates all of them after a confirm. If a card stays on "TR değişti, çeviriliyor…" for long, its job may be stuck: a restart of the app releases jobs that have been "processing" for over 15 minutes (`releaseStuckJobs` on startup); the button also works without waiting.
- **After merging #203, once per environment**: `bun run payload run scripts/seed/media-provenance.ts -- --dry-run`, then `-- --yes`. It marks the seeded photos' current translations as AI text so later Turkish edits re-translate them; admin uploads are left alone (their count is printed). A re-run writes nothing.
- **After deploying #382, once in production**: tags opened in the panel before #382 have only a Turkish name and stay off `/en` until their Turkish name changes. The script runs from the laptop with the local `.env` against the production DB tunnelled to localhost (as for `add-sizes.ts` above): `SEED_REMOTE=1 bun run payload run scripts/seed/tags-translate.ts -- --dry-run` (prints the served languages and the tags it would queue), then `SEED_REMOTE=1 bun run payload run scripts/seed/tags-translate.ts -- --yes`. It only queues one `translateDoc` job per tag missing a name in a served language; the running app translates them within seconds (AI must be on in the panel, the run refuses otherwise). Hand-written names are never overwritten. Check a few in Etiketler afterwards: an AI name that another tag already has is not written (the tag stays Turkish-only there). A re-run queues only those tags again, and each one costs another AI call, so name them by hand in Etiketler instead of re-running.
- **Fields under "Yalnızca AI taslakları için"** (Site Bilgileri → Şirket: ekip büyüklüğü, proje sayısı; Kurucu → mesleğe başlama yılı) are not shown on the site. "AI ile taslak" uses them as facts, so fill them only with verified numbers.
- **GA4 ölçüm kimliği** (Site Bilgileri → Sosyal & SEO, admin only): when filled, the site loads that GA4 id (after cookie consent) and the KVKK/cookie texts and the footer "Çerez tercihleri" button follow it; when empty, the build-time `NEXT_PUBLIC_GA_ID` is used. Check this field after deploying #192: a value stored there now wins over the env.

## Observability

### GlitchTip (errors)

- Dev: https://glitchtip-dev.kefkenahsap.com. Compose services `glitchtip-web`/`-worker`/`-migrate` + `kefken-valkey`, enabled by `COMPOSE_PROFILES=observability`; DB `glitchtip` on `kefken-postgres`, owned by its own non-superuser role `glitchtip` (created by `db-init`), not `kefken`. Dokploy domain → `glitchtip-web:8000`, Let's Encrypt; Cloudflare A `glitchtip-dev` proxied. One subdomain level on purpose: Universal SSL does not cover `*.development.kefkenahsap.com`.
- Login: superuser `recepsen@taptoweb.com`, password in the owner's local `glitchtip-dev-access.txt`. Registration is off; add users from the UI (org `kefkenahsap`) or `docker exec <project>-glitchtip-web-1 ./manage.py createsuperuser`.
- Project `kefkenahsap-development`. Its DSN is `SENTRY_DSN` in the Dokploy env; `GLITCHTIP_SECRET_KEY` / `GLITCHTIP_DB_PASSWORD` / `GLITCHTIP_DOMAIN` / `GLITCHTIP_FROM_EMAIL` live there too.
- Before enabling the `observability` profile in an environment:
  - [ ] `GLITCHTIP_SECRET_KEY` set, ≥32 random chars (`openssl rand -base64 48`). GlitchTip itself starts with an empty key, so `glitchtip-migrate` refuses (exit 1) and web/worker never start without one.
  - [ ] `GLITCHTIP_DB_PASSWORD` set, URL-safe (`openssl rand -hex 24`); `glitchtip-migrate` refuses an empty one.
  - [ ] `GLITCHTIP_DOMAIN` = the public `https://` URL (the DSN host comes from it).
  - Recommended: put the GlitchTip host behind Cloudflare Access (Zero Trust, email OTP for the owner) with a bypass for `/api/*/store/` and `/api/*/envelope/`, so only ingestion is public.
- An existing `glitchtip` DB owned by `kefken` (dev before 2026-10-14) is not migrated by `db-init`: stop glitchtip web/worker, `DROP DATABASE glitchtip WITH (FORCE)`, redeploy, then recreate the superuser, org and project and update `SENTRY_DSN`.
- App side: `src/instrumentation.ts` (`onRequestError`) → `src/lib/observability/report.ts`, a small Sentry store-protocol client. Server only: no client SDK, no tracing, no replay. It sends the error type/message/stack, the path without its query, the method and the route; never headers, cookies, bodies or query strings. Message and stack are scrubbed (emails → `[email]`, runs of 9+ digits such as phones, TC kimlik, IBAN → `[num]`) and capped (500 chars / 8 KB). Fire-and-forget with a 2 s timeout and at most 5 reports per minute per error; reporting never fails or delays the request. Errors that Payload catches itself (REST/GraphQL, hooks) are not reported.
- Residual PII risk: scrubbing is pattern-based, so names, addresses or free text that code puts into an error message still reach GlitchTip. Don't build error messages from form input; GlitchTip data stays on our server.
- End-to-end check (only when `SITE_ENV=development`; `DEBUG_ERROR_TOKEN` is in the Dokploy env; dev also needs basic auth unless `SITE_BASIC_AUTH=off`, which opens the site on purpose — pages stay noindex, and the DB must already have a user so `/admin` first-register is closed). **Leave `DEBUG_ERROR_TOKEN` unset in production**; the route is a 404 there anyway.
  `curl -u "$SITE_BASIC_AUTH" -H "x-debug-token: $DEBUG_ERROR_TOKEN" https://development.kefkenahsap.com/api/debug-error` → 500, and a "Debug error (reporter check)" issue appears in GlitchTip. Without the header, or with any `SITE_ENV` other than `development`, the route is a 404.
- Production (at launch): same profile, its own domain (e.g. `glitchtip.kefkenahsap.com`), project and DSN.

### Uptime Kuma

- Existing install in the `tools` project: https://uptime.senrecep.com (container `tools-uptimekuma-ys3qok-uptime-kuma-1`, SQLite). Not part of this compose.
- `/api/health` skips basic auth and returns `{"ok":true}` (200) when the app and DB are up, 503 otherwise.
- Monitors (Add New Monitor):
  1. Type **HTTP(s) - Keyword**, name `kefkenahsap development`, URL `https://development.kefkenahsap.com/api/health`, keyword `"ok":true`, interval 60 s, retries 2, accepted status codes `200-299`; attach the existing notification channel.
  2. At launch: the same for `https://www.kefkenahsap.com/api/health` (`kefkenahsap production`; the apex 301s to www).
  3. Backup heartbeat (#262), one per environment: type **Push**, name `kefkenahsap <env> backup`, heartbeat interval **90000 s (25 h)**, retries 0; attach the existing notification channel. Copy the push URL Kuma shows into the Dokploy env as `BACKUP_HEARTBEAT_URL` (the `?status=…` part may stay, the service drops it), update the raw compose, redeploy. See Backups → Alarm.

## Backups

- Service `kefken-backup` (compose profile `backup`; dev runs `COMPOSE_PROFILES=observability,backup`) runs `pg_dump -Fc` of DB `kefken` daily at `BACKUP_AT` (HHMM, **UTC**; default `0100` = 04:00 Istanbul).
- Location: host `/var/lib/kefken-backups/<SITE_ENV>/kefken-YYYYmmdd-HHMMSS.dump` (dir 700, files 600, root). Dumps hold personal data (leads): never put them in a public bucket. **A local file exists only while its off-site copy is missing** (see Off-site copy): normally the directory is empty and the backups live in R2.
- Age pruning (the cap for failed uploads): at the start of every run, `find` deletes `kefken-*.dump`, `lead-photos-*.tar.gz` and old `media-originals-*.tar.gz` older than 14 days (`-mtime +13`) in `/backups`, and CI `pre-deploy-*.dump` files older than 30 days (#263); other `pre-*` manual dumps never match. A dump is written as `*.part` and must pass `pg_restore -l` before it is renamed, so a failed or corrupt dump is never kept (stale `*.part` files are removed at start). Existing dev leftovers in `/var/lib/kefken-backups/development` (old dumps, `media-originals` archives, mostly from 2026-10-14..17) need no manual cleanup: the age rule removes them as they pass 14 days, and they are already in R2 where the upload succeeded.
- Run one now: `docker exec <project>-kefken-backup-1 touch /backups/.run-now` (picked up within ~20 s). `docker logs <project>-kefken-backup-1` shows `wrote …` and the R2 result.
- Off-site copy: after each dump, rclone (pinned `rclone/rclone:1.75.1` binary, baked into the service image at deploy) copies it to `r2:$BACKUP_S3_BUCKET/<SITE_ENV>/` with its **own** key `BACKUP_S3_ACCESS_KEY_ID` / `BACKUP_S3_SECRET_ACCESS_KEY`, never the app's `S3_*` media key. Only the exact bucket name `kefkenahsap-backups` is accepted; anything else is refused. The local file is **deleted only after the upload succeeded**; right after a success, older local leftovers of the same kind are retried (the first failure stops the retry). A failed upload (access denied, network, unset `BACKUP_S3_*`, wrong bucket) keeps it and is logged as `R2 upload failed: …; local copy kept` (or `skipped`); the rotation then caps the disk.
- Backup token: a dedicated R2 API token, **Object Read & Write scoped to `kefkenahsap-backups` only** (R2 has no write-only permission; no admin scope, no other buckets), in the Dokploy env as `BACKUP_S3_ACCESS_KEY_ID` / `BACKUP_S3_SECRET_ACCESS_KEY`. Never widen the app's media token instead. **Development:** set, uploads verified 2026-10-17. **Production:** set: nightly dumps are in `kefkenahsap-backups/production` (owner's R2 screenshot, decision 84); the 16–19 Nov 2026 gap and the identical 7.77 MB size are still under audit (#262, below). Without it the log says `R2 upload skipped: BACKUP_S3_ACCESS_KEY_ID not set (dedicated backup token pending); local copy kept`. The bucket has the lifecycle rule `kvkk-30-day-backups` (objects deleted after 30 days, PLAN §3.2).
- Private file volume: in the same run, `lead-photos` (customer photos, personal data) is mounted read-only and archived to `/backups/lead-photos-YYYYmmdd-HHMMSS.tar.gz` (same `*.part` + `tar -tz` check), then copied off-site and deleted locally with the same step. Restore (app stopped): `docker exec <project>-kefken-backup-1 rclone cat r2:kefkenahsap-backups/<SITE_ENV>/lead-photos-<stamp>.tar.gz > /tmp/lead-photos.tar.gz && tar -xzf /tmp/lead-photos.tar.gz -C /var/lib/docker/volumes/<project>_lead-photos/_data --strip-components=1` (run as root; the `r2` remote exists only inside the backup container; use the local file in `/var/lib/kefken-backups/<SITE_ENV>/` instead if it is still there). Photo archives and DB dumps both live 30 days in R2, so when restoring an older dump, take the photo archive of the same date.
- Clean originals of watermarked uploads are no longer kept (#204): nothing ever read them. The old dev `media-originals` volume (11 files) is unused now. Its last archive is in R2 `kefkenahsap-backups/development/` until the 30-day lifecycle removes it. The volume itself can be removed by hand later (`docker volume rm <project>_media-originals` once the app no longer mounts it); no script deletes it.
- Alarm (#262): with `BACKUP_HEARTBEAT_URL` set, every run (the nightly one and `.run-now`) ends with one GET to that Uptime Kuma Push URL: `status=up&msg=OK` only when the dump **and** the lead-photos archive were written and uploaded, otherwise `status=down` with `msg=pg_dump-failed`, `r2-upload-failed` (also when `BACKUP_S3_*` is unset) or `lead-photos-failed`. A failed upload of older leftovers does not flip it. Kuma alarms on a `down` push at once, and when no push arrives within its 25 h interval (container stopped, loop stuck, `BACKUP_AT` wrong), so a skipped night alarms about an hour after the next run was due. The URL holds a secret token: it is never logged, and a failed push only logs `heartbeat push failed` and never fails the backup. Empty = no pushes (local dev).
- Not covered: the `umami` / `glitchtip` DBs, and media: photos live only in the public `kefkenahsap` bucket. They have no separate copy: R2 does not support object versioning (Cloudflare S3 API: `Get/PutBucketVersioning` unsupported, checked 2026-12-06), and a bucket lock would block `purgeTrash` deletes. The owner accepted this (karar 111, replacing the versioning part of karar 91): a photo deleted for good is gone.

### Audit 2026-11 (#262, owner, production read-only)

Write findings here with evidence; don't guess a cause.

- [ ] 16–19 Nov gap: `docker logs --since 2026-11-15 --until 2026-11-20 <project>-kefken-backup-1`, `docker inspect -f '{{.RestartCount}} {{.State.StartedAt}}' <project>-kefken-backup-1`, Dokploy deploy history for those days, and the `BACKUP_AT` value in the prod env. Cause: _pending_.
- [ ] Identical 7.77 MB dumps: `pg_restore -l` of the oldest and newest dump in R2, diffed (TOC only, no data). Explanation: _pending_.
- [ ] Restore the newest dump into a scratch DB (Restore below) and compare `select count(*)` of `media`, `leads`, `projects` with prod. Counts only, no personal data.
- [x] R2 versioning on the `kefkenahsap` media bucket: not available in R2 (no setting in the dashboard, unsupported in the S3 API); no media protection by owner decision (karar 111).
- [ ] Alarm proven once: create the Push monitor (Uptime Kuma 3), set `BACKUP_HEARTBEAT_URL`, redeploy, `touch /backups/.run-now` → monitor goes up; then temporarily set the interval to 120 s, wait for the down notification, set it back to 90000 s and run `.run-now` again.

### Restore

Rehearsed on dev 2026-10-14 into a scratch DB: row counts matched, scratch DB dropped. `<project>` is the Dokploy app name (dev: `compose-hack-multi-byte-system-ysiihc`).

```sh
ssh senrecep
PG=<project>-kefken-postgres-1
F=$(ls -1t /var/lib/kefken-backups/development/kefken-*.dump | head -1)   # only present if its upload failed; else fetch it from R2 (below)
# 1. Rehearse into a scratch DB and compare counts with the live DB:
docker exec $PG createdb -U kefken kefken_restore_test
docker exec -i $PG pg_restore -U kefken -d kefken_restore_test --no-owner --exit-on-error < "$F"
docker exec $PG psql -U kefken -d kefken_restore_test -Atc "select count(*) from media"
docker exec $PG dropdb -U kefken kefken_restore_test
# 2. Real restore: stop the app, recreate the DB, restore, start the app.
docker stop <project>-app-1
docker exec $PG psql -U kefken -d postgres -c "DROP DATABASE kefken WITH (FORCE)" -c "CREATE DATABASE kefken"
docker exec -i $PG pg_restore -U kefken -d kefken --no-owner --exit-on-error < "$F"
docker start <project>-app-1    # or redeploy from Dokploy
```

From R2 (the normal case, since the local copy is deleted after upload): the `r2` remote exists only inside the backup container, so run `docker exec <project>-kefken-backup-1 rclone cat r2:kefkenahsap-backups/<env>/<file> > /tmp/<file>` on the server and set `F=/tmp/<file>` (or download it from the Cloudflare dashboard), then the steps above.
