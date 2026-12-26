#!/usr/bin/env bash
# Writes the website's settings for one Supabase project to a file.
# Usage: website-settings.sh PROJECT_ID FILE. Needs SUPABASE_ACCESS_TOKEN. Never prints a key.
set -euo pipefail
ref=$1
api() { curl -fsS --retry 3 --max-time 30 -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" "$@"; }

# Only the public key, which is meant to be in the website.
key=$(api "https://api.supabase.com/v1/projects/$ref/api-keys" |
  jq -r '[.[] | select(.type == "publishable")][0].api_key // ([.[] | select(.name == "anon")][0].api_key) // empty')
[ -n "$key" ] || { echo "No public key found for $ref"; exit 1; }
printf 'VITE_SUPABASE_URL=https://%s.supabase.co\nVITE_SUPABASE_KEY=%s\n' "$ref" "$key" > "$2"
