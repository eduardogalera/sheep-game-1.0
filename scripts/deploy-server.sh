#!/usr/bin/env bash
# Publishes the database and server to one Supabase project. Usage: deploy-server.sh PROJECT_ID
# Needs SUPABASE_ACCESS_TOKEN and SUPABASE_DB_PASSWORD, and DASHBOARD_PASSWORD for the dashboard. Never prints a key.
set -euo pipefail
ref=$1
export DASHBOARD_PASSWORD=${DASHBOARD_PASSWORD:-}
api() { curl -fsS --retry 3 --max-time 30 -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" "$@"; }

supabase link --project-ref "$ref"
supabase db push --remote --yes
supabase functions deploy game --remote="$ref" --use-api --yes

# The default is 30 new players an hour per internet connection. A party on one wifi can pass that.
api -X PATCH "https://api.supabase.com/v1/projects/$ref/config/auth" \
  -H 'Content-Type: application/json' -d '{"rate_limit_anonymous_users": 300}' -o /dev/null

if [ "${#DASHBOARD_PASSWORD}" -ge 12 ]; then
  jq -n '[{name: "DASHBOARD_PASSWORD", value: env.DASHBOARD_PASSWORD}]' |
    api -X POST "https://api.supabase.com/v1/projects/$ref/secrets" -H 'Content-Type: application/json' -d @- -o /dev/null
  echo "Dashboard password is set"
else
  echo "::warning::The dashboard is off: the DASHBOARD_PASSWORD secret is missing or shorter than 12 characters"
fi
