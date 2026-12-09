#!/usr/bin/env bash
# Moves the MyBoma database from Neon us-east-1 to the "MyBoma (Frankfurt)" Neon project
# (aws-eu-central-1), next to the VPS, with no data loss.
#
#   1. Rehearsal while the site stays up: copies the live database into Frankfurt and
#      checks every table, policy, function, index, constraint and grant arrived.
#   2. The real move: stops MyBoma, copies again, and only switches if a fingerprint of
#      both databases (row counts plus a hash of every row of every table, sequences and
#      schema object counts) is identical. Otherwise MyBoma restarts on the old database.
#   3. Points DATABASE_URL (and DIRECT_DATABASE_URL) at Frankfurt, starts MyBoma and
#      checks it serves data. If that fails it switches back automatically.
#
# The old US project is left untouched as a backup, and a dump file is kept in
# /var/backups/myboma. Downtime is about a minute.
#
# Usage (as root):
#   bash /opt/myboma/app/deploy/migrate-database.sh ['<frankfurt connection string>']
# Without the argument it asks for it (Neon console > MyBoma (Frankfurt) > Connect).
# Pooled or direct both work; DATABASE_URL and DIRECT_DATABASE_URL are both written.
set -euo pipefail

[ "$(id -u)" = 0 ] || { echo "Run as root."; exit 1; }
ENV_FILE=/etc/myboma/myboma.env
BACKUP_DIR=/var/backups/myboma
STAMP=$(date +%Y%m%d-%H%M%S)
PGBIN=/usr/lib/postgresql/18/bin

say() { printf '\n==> %s\n' "$*"; }
die() { printf '\n!! %s\n' "$*" >&2; exit 1; }

env_value() {
  grep -E "^$1=" "$ENV_FILE" | tail -1 | cut -d= -f2- | sed -E "s/^[\"']//; s/[\"']\$//"
}
direct_url() { sed -E 's#@(ep-[a-z0-9-]+)-pooler\.#@\1.#' <<<"$1"; }
pooled_url() {
  if grep -q -- '-pooler\.' <<<"$1"; then echo "$1"; else sed -E 's#@(ep-[a-z0-9-]+)\.#@\1-pooler.#' <<<"$1"; fi
}
host_of() { sed -E 's#^[a-z]+://[^@]*@([^/:?]+).*#\1#' <<<"$1"; }

# --- Tools -------------------------------------------------------------------------------
if [ ! -x "$PGBIN/pg_dump" ]; then
  say "Installing PostgreSQL 18 client tools"
  apt-get install -y postgresql-common
  /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y
  apt-get install -y postgresql-client-18
fi

# --- Connection strings ----------------------------------------------------------------------
OLD_URL=$(env_value DATABASE_URL)
[ -n "$OLD_URL" ] || die "DATABASE_URL not found in $ENV_FILE"
grep -q 'us-east-1' <<<"$OLD_URL" || die "DATABASE_URL is not the us-east-1 database; already moved?"
OLD_DIRECT=$(direct_url "$OLD_URL")

NEW_INPUT=${1:-}
if [ -z "$NEW_INPUT" ]; then
  echo "Paste the Frankfurt connection string (Neon console > MyBoma (Frankfurt) > Connect)."
  read -rsp "Connection string (hidden): " NEW_INPUT
  echo
fi
grep -q 'eu-central-1' <<<"$NEW_INPUT" || die "That connection string is not in eu-central-1."
NEW_DIRECT=$(direct_url "$NEW_INPUT")
# Keep the app's current style: pooled if it uses the pooler today.
if grep -q -- '-pooler\.' <<<"$OLD_URL"; then NEW_APP_URL=$(pooled_url "$NEW_INPUT"); else NEW_APP_URL=$NEW_DIRECT; fi

OTHER_KEYS=$(grep -E 'us-east-1' "$ENV_FILE" | grep -vE '^(DATABASE_URL|DIRECT_DATABASE_URL)=' | cut -d= -f1 | tr '\n' ' ' || true)
if [ -n "$OTHER_KEYS" ]; then
  echo "!! These settings also point at the US database and will NOT be changed: $OTHER_KEYS"
  read -rp "Continue anyway? [y/N] " answer
  [[ "$answer" =~ ^[Yy]$ ]] || exit 1
fi

psql_q() { "$PGBIN/psql" "$1" -XAtq -v ON_ERROR_STOP=1 -c "$2"; }

say "Checking both databases ($(host_of "$OLD_DIRECT") -> $(host_of "$NEW_DIRECT"))"
psql_q "$OLD_DIRECT" 'select 1' >/dev/null || die "Cannot connect to the current database."
psql_q "$NEW_DIRECT" 'select 1' >/dev/null || die "Cannot connect to the Frankfurt database."
for role in myboma_rls authenticated anonymous; do
  [ "$(psql_q "$NEW_DIRECT" "select count(*) from pg_roles where rolname = '$role'")" = 1 ] \
    || die "Role $role is missing in Frankfurt."
done

FINGERPRINT_SQL=$(cat <<'SQL'
select string_agg(line, E'\n' order by line) from (
  select 'table ' || table_name || ' ' || (xpath('/row/h/text()', query_to_xml(format(
    'select count(*)||'':''||coalesce(md5(string_agg(md5(x::text), '''' order by md5(x::text))), ''-'') h from public.%I x',
    table_name), false, true, '')))[1]::text as line
  from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'
  union all select 'policies ' || count(*) from pg_policies where schemaname = 'public'
  union all select 'functions ' || count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'
  union all select 'sequence ' || sequencename || ' ' || coalesce(last_value::text, '-') from pg_sequences where schemaname = 'public'
  union all select 'rls-tables ' || count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relrowsecurity
  union all select 'grants ' || grantee || ' ' || count(*) from information_schema.role_table_grants where table_schema = 'public' group by grantee
  union all select 'indexes ' || count(*) from pg_indexes where schemaname = 'public'
  union all select 'default-acl ' || d.defaclobjtype::text || ' ' || coalesce((select string_agg(item::text, ',' order by item::text) from unnest(d.defaclacl) item), '-') from pg_default_acl d where d.defaclnamespace = 'public'::regnamespace and d.defaclrole = 'neondb_owner'::regrole
  union all select 'constraints ' || count(*) from pg_constraint c join pg_namespace n on n.oid = c.connamespace where n.nspname = 'public'
) s
SQL
)
fingerprint() { psql_q "$1" "$FINGERPRINT_SQL"; }

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

copy_database() {
  local dump=$1
  "$PGBIN/pg_dump" "$OLD_DIRECT" --format=custom --schema=public --file="$dump"
  # Neon's own admin roles (cloud_admin, neon_*) keep default privileges in every database;
  # Neon recreates them in the new project and neondb_owner may not set them, so skip them.
  # MyBoma's own default privileges (for myboma_rls and authenticated) are kept.
  "$PGBIN/pg_restore" --list "$dump" | grep -vE 'DEFAULT ACL .*(cloud_admin|neon_[a-z_]+)[[:space:]]*$' > "$dump.list"
  # --clean --if-exists makes the copy repeatable: the real move overwrites the rehearsal.
  "$PGBIN/pg_restore" --dbname="$NEW_DIRECT" --no-owner --clean --if-exists --exit-on-error \
    --use-list="$dump.list" "$dump"
}

# --- 1. Rehearsal (site stays up) ----------------------------------------------------------------
say "Rehearsal: copying the live database (MyBoma stays online)"
copy_database "$BACKUP_DIR/rehearsal-$STAMP.dump"
if ! diff <(fingerprint "$OLD_DIRECT" | grep -v '^table ') <(fingerprint "$NEW_DIRECT" | grep -v '^table '); then
  die "Rehearsal: schema objects differ (above). Nothing was changed; MyBoma is still on the old database."
fi
echo "Rehearsal passed: every policy, function, index, constraint and grant arrived."

echo
read -rp "Stop MyBoma for about a minute and move the database now? [y/N] " answer
[[ "$answer" =~ ^[Yy]$ ]] || { echo "Stopped before the move. Nothing was switched."; exit 0; }

# --- 2. The real move ------------------------------------------------------------------------------
STARTED=no
restart_on_old() {
  if [ "$STARTED" = no ]; then
    echo "Restarting MyBoma on the old database."
    systemctl start myboma || true
  fi
}
trap restart_on_old EXIT

say "Stopping MyBoma"
systemctl stop myboma

say "Copying the final data"
DUMP="$BACKUP_DIR/myboma-us-east-1-$STAMP.dump"
copy_database "$DUMP"

say "Verifying every row"
OLD_FP=$(fingerprint "$OLD_DIRECT")
NEW_FP=$(fingerprint "$NEW_DIRECT")
if [ "$OLD_FP" != "$NEW_FP" ]; then
  diff <(echo "$OLD_FP") <(echo "$NEW_FP") || true
  die "The copy does not match. Not switching."
fi
echo "$(grep -c '^table ' <<<"$OLD_FP") tables identical, row for row."

# --- 3. Switch --------------------------------------------------------------------------------
say "Pointing MyBoma at Frankfurt"
cp -p "$ENV_FILE" "$ENV_FILE.bak-$STAMP"
{
  grep -vE '^(DATABASE_URL|DIRECT_DATABASE_URL)=' "$ENV_FILE"
  echo "# Database moved from Neon us-east-1 to eu-central-1 on $STAMP (old values in $ENV_FILE.bak-$STAMP)"
  printf 'DATABASE_URL=%s\n' "$NEW_APP_URL"
  printf 'DIRECT_DATABASE_URL=%s\n' "$NEW_DIRECT"
} > "$ENV_FILE.new"
cat "$ENV_FILE.new" > "$ENV_FILE"   # keeps the file's owner and permissions
rm -f "$ENV_FILE.new"

STARTED=yes
systemctl start myboma
healthy=no
for _ in $(seq 1 30); do
  # This endpoint reads from the database, so 200 means MyBoma is serving Frankfurt data.
  if curl -fsS -o /dev/null localhost:3002/api/public/properties/available; then healthy=yes; break; fi
  sleep 2
done

if [ "$healthy" != yes ]; then
  echo "!! MyBoma did not come up on Frankfurt. Switching back to the old database."
  cat "$ENV_FILE.bak-$STAMP" > "$ENV_FILE"
  systemctl restart myboma
  journalctl -u myboma --since "-3min" --no-pager -n 40
  exit 1
fi

trap - EXIT
say "Done. MyBoma is running on Frankfurt."
echo "Backup dump: $DUMP"
echo "Old settings: $ENV_FILE.bak-$STAMP (the US project is untouched)"
echo "To undo:  cat $ENV_FILE.bak-$STAMP > $ENV_FILE && systemctl restart myboma"
echo "Note: anything written after the move lives only in Frankfurt, so undo soon or not at all."
