# Pre-deploy dump (decision 91, #263). Not run from the repo: Coolify holds it as the "pre-deploy dump" scheduled task
# (container kefken-backup, cron off) that the CI deploy job runs through POST .../scheduled-tasks/{uuid}/execute.
# Coolify caps a task command at 255 characters, so the task holds a one-line form of this file; keep the two in step.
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
