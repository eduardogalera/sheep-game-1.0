#!/usr/bin/env bash
# Read-only check of the accounts and keys. Never prints a key or a raw reply,
# because Supabase's auth settings can contain secrets.
set -uo pipefail
failed=0
ok()  { echo "OK       $1"; }
bad() { echo "PROBLEM  $1"; failed=1; }
api() { curl -sS --max-time 30 -o "$2" -w '%{http_code}' -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" "https://api.supabase.com/v1/projects/$1"; }

check_project() { # name, project ID, database password, name of the password secret
  local name=$1 ref=$2 password=$3 secret=$4 tmp code host user port db
  tmp=$(mktemp)

  code=$(api "$ref" "$tmp")
  if [ "$code" != 200 ]; then
    bad "$name: Supabase refused the access token or project ID (code $code)"
    rm -f "$tmp"; return
  fi
  if [ "$(jq -r .status "$tmp")" = ACTIVE_HEALTHY ]; then ok "$name: project is running"
  else bad "$name: project is not running (it may be paused or still starting)"; fi

  code=$(api "$ref/config/auth" "$tmp")
  if [ "$code" != 200 ]; then bad "$name: could not read the sign-in settings (code $code)"
  elif [ "$(jq -r .external_anonymous_users_enabled "$tmp")" = true ]; then ok "$name: anonymous sign-ins are on"
  else bad "$name: anonymous sign-ins are off"; fi

  if [ -z "$password" ]; then bad "$name: secret $secret is missing"; rm -f "$tmp"; return; fi
  code=$(api "$ref/config/database/pooler" "$tmp")
  if [ "$code" != 200 ]; then bad "$name: could not look up the database address (code $code)"; rm -f "$tmp"; return; fi
  IFS=$'\t' read -r host user port db < <(jq -r '(if type == "array" then .[0] else . end) | [.db_host, .db_user, .db_port, .db_name] | @tsv' "$tmp")
  rm -f "$tmp"
  if PGPASSWORD=$password PGSSLMODE=require PGCONNECT_TIMEOUT=20 psql -h "$host" -U "$user" -p "$port" -d "$db" -Atc 'select 1' >/dev/null 2>&1
  then ok "$name: database password works"
  else bad "$name: could not sign in to the database (check $secret)"; fi
}

if [ -z "${SUPABASE_ACCESS_TOKEN:-}" ]; then
  bad "secret SUPABASE_ACCESS_TOKEN is missing"
else
  check_project sheep "$SHEEP_REF" "${SUPABASE_DB_PASSWORD:-}" SUPABASE_DB_PASSWORD
  check_project sheep-test "$SHEEP_TEST_REF" "${SUPABASE_TEST_DB_PASSWORD:-}" SUPABASE_TEST_DB_PASSWORD
fi

if [ "$(gh api "repos/$GITHUB_REPOSITORY/pages" --jq .build_type 2>/dev/null)" = workflow ]; then ok "GitHub Pages is set to GitHub Actions"
else bad "GitHub Pages: set Source to GitHub Actions"; fi

exit $failed
