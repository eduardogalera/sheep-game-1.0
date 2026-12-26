// A quick check of the real game after a release. It leaves no game behind.
// Usage: node --env-file=FILE scripts/check-live.mjs
import { createClient } from "@supabase/supabase-js"
import assert from "node:assert/strict"

const url = process.env.VITE_SUPABASE_URL
const key = process.env.VITE_SUPABASE_KEY
const sb = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
const { data, error } = await sb.auth.signInAnonymously()
if (error) throw error
const r = await fetch(`${url}/functions/v1/game`, {
  method: "POST",
  headers: { "Content-Type": "application/json", apikey: key, Authorization: `Bearer ${data.session.access_token}` },
  body: JSON.stringify({ action: "games" }),
  signal: AbortSignal.timeout(20_000),
})
assert.equal(r.status, 200, `the server answered ${r.status}`)
assert.deepEqual(await r.json(), { games: [] })
for (const table of ["rooms", "players", "answers", "reports", "votes", "suggestions"]) {
  assert.ok((await sb.from(table).select("*").limit(1)).error, `${table} can be read directly`)
}
console.log("OK  sign-in, server and database work, and direct access is refused")
process.exit(0)
