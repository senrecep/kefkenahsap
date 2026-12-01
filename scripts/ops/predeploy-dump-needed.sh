#!/bin/sh
# Pre-deploy dump gate (decision 91, #263): does this deploy carry a migration?
# Usage: predeploy-dump-needed.sh <deployed revision> <new revision>   (run inside a full git checkout)
# Exit 0 = take the dump, 1 = skip. Fails closed: an unknown base revision means dump.
base=$1 head=$2
if [ -z "$base" ] || ! git cat-file -e "$base^{commit}" 2>/dev/null; then
  echo "pre-deploy dump: deployed revision '${base:-?}' unknown here; dumping to be safe"
  exit 0
fi
changed=$(git diff --name-only "$base" "$head" -- src/migrations) || { echo "pre-deploy dump: git diff failed; dumping to be safe"; exit 0; }
if [ -z "$changed" ]; then
  echo "pre-deploy dump: skipped, no change under src/migrations/ since ${base}"
  exit 1
fi
echo "pre-deploy dump: needed, migrations changed since ${base}:"
echo "$changed"
