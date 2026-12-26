#!/usr/bin/env bash
# Publishes the database and server to one Supabase project. Usage: deploy-server.sh PROJECT_ID
# Needs SUPABASE_ACCESS_TOKEN and SUPABASE_DB_PASSWORD. Never prints a key.
set -euo pipefail
ref=$1
api() { curl -fsS --retry 3 --max-time 30 -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" "$@"; }

supabase link --project-ref "$ref"
supabase db push --remote --yes
supabase functions deploy game --remote="$ref" --use-api --yes

# The default is 30 new players an hour per internet connection. A party on one wifi can pass that.
api -X PATCH "https://api.supabase.com/v1/projects/$ref/config/auth" \
  -H 'Content-Type: application/json' -d '{"rate_limit_anonymous_users": 300}' -o /dev/null
