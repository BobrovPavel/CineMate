#!/usr/bin/env bash
# Daily database backup: pg_dump -Fc into $BACKUP_DIR/cinemate-YYYYMMDD.dump, checked with
# pg_restore --list, then rotation (7 newest daily + 4 newest Sunday dumps are kept).
# Needs DATABASE_URL (postgresql://... or postgresql+psycopg://...) and the PostgreSQL client.
set -euo pipefail

backup_dir="${BACKUP_DIR:-/backups}"
: "${DATABASE_URL:?DATABASE_URL is not set}"
url="${DATABASE_URL/postgresql+psycopg:/postgresql:}"

mkdir -p "$backup_dir"
stamp="$(date -u +%Y%m%d)"
final="$backup_dir/cinemate-$stamp.dump"
tmp="$backup_dir/.cinemate-$stamp.dump.tmp"
trap 'rm -f "$tmp"' EXIT

pg_dump -Fc --dbname "$url" --file "$tmp"
if [ ! -s "$tmp" ]; then
    echo "backup FAILED: $tmp is empty" >&2
    exit 1
fi
if ! pg_restore --list "$tmp" > /dev/null; then
    echo "backup FAILED: pg_restore --list cannot read the dump" >&2
    exit 1
fi
mv -f "$tmp" "$final"

cinemate rotate-backups --dir "$backup_dir"
count="$(find "$backup_dir" -maxdepth 1 -name 'cinemate-*.dump' | wc -l)"
echo "backup OK: $final ($(du -h "$final" | cut -f1)), $count dump(s) kept in $backup_dir"
