# Pre-deploy dump (decision 91, #263). Not run from the repo: this text is the command of the Dokploy schedule
# "pre-deploy dump" (type Compose, service kefken-backup, shell sh, disabled cron) that the CI deploy job runs through
# POST /api/schedule.runManually. Dokploy runs it with docker exec and fails the call when it exits non-zero.
# Same rule as the nightly dump: temp name + readable-archive check, so a failed dump leaves nothing behind.
set -eu
umask 077
f=/backups/pre-deploy-$(date -u +%Y%m%d-%H%M%S).dump
trap 'rm -f "$f.part"' EXIT
pg_dump -h kefken-postgres -U kefken -d kefken -Fc -f "$f.part"
pg_restore -l "$f.part" >/dev/null
mv "$f.part" "$f"
echo "wrote $f ($(du -h "$f" | cut -f1))"
# Same 30 days as the R2 backups (PLAN §3.2): the dumps hold personal data.
find /backups -maxdepth 1 -name 'pre-deploy-*.dump' -mtime +29 -delete
