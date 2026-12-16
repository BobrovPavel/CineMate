#!/usr/bin/env bash
# Daily database backup: pg_dump -Fc into $BACKUP_DIR/cinemate-YYYYMMDD.dump, checked with
# pg_restore --list, then rotation (7 newest daily + 4 newest Sunday dumps are kept).
# Then, if BACKUP_S3_* and BACKUP_AGE_RECIPIENT are set, the dump is encrypted with age (public
# key only) and uploaded off the server (`cinemate upload-backup`). All unset = upload skipped;
# an upload failure leaves the local dump and exits non-zero.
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

offsite_vars=(BACKUP_S3_ENDPOINT BACKUP_S3_BUCKET BACKUP_S3_ACCESS_KEY_ID \
    BACKUP_S3_SECRET_ACCESS_KEY BACKUP_AGE_RECIPIENT)
set_count=0
missing=()
for var in "${offsite_vars[@]}"; do
    if [ -n "${!var:-}" ]; then set_count=$((set_count + 1)); else missing+=("$var"); fi
done
if [ "$set_count" -eq 0 ]; then
    echo "offsite upload skipped: BACKUP_S3_* and BACKUP_AGE_RECIPIENT are not set"
    exit 0
fi
if [ "${#missing[@]}" -gt 0 ]; then
    echo "offsite upload FAILED: not set: ${missing[*]}" >&2
    exit 1
fi

encrypted="$final.age"
enc_tmp="$backup_dir/.cinemate-$stamp.dump.age.tmp"
trap 'rm -f "$tmp" "$enc_tmp"' EXIT
if ! age -r "$BACKUP_AGE_RECIPIENT" -o "$enc_tmp" "$final"; then
    echo "offsite upload FAILED: age could not encrypt $final" >&2
    exit 1
fi
mv -f "$enc_tmp" "$encrypted"
if ! cinemate upload-backup --file "$encrypted"; then
    rm -f "$encrypted"
    echo "offsite upload FAILED: local dump $final is kept" >&2
    exit 1
fi
rm -f "$encrypted"
echo "offsite upload OK: cinemate-$stamp.dump.age"
