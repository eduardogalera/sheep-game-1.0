// Plays with 20 simulated phones against a real test server.
// Usage: node --env-file=.env.production.local scripts/smoke.mjs
import { createClient } from "@supabase/supabase-js"
import assert from "node:assert/strict"

const url = process.env.VITE_SUPABASE_URL
const key = process.env.VITE_SUPABASE_KEY
const started = Date.now()
const step = (s) => console.log(`${((Date.now() - started) / 1000).toFixed(1)}s  ${s}`)

async function phone() {
  const sb = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
  const { data, error } = await sb.auth.signInAnonymously()
  if (error) throw error
  const call = async (body) => {
    const r = await fetch(`${url}/functions/v1/game`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: key, Authorization: `Bearer ${data.session.access_token}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    })
    const out = await r.json()
    if (!r.ok) throw new Error(out.error ?? JSON.stringify(out))
    return out
  }
  return { sb, call }
}

const phones = await Promise.all(Array.from({ length: 20 }, phone))
const [gm, ...others] = phones
step("20 phones signed in")

const { code } = (await gm.call({ action: "create", name: "GM", lang: "en" })).view
let nudges = 0
await new Promise((resolve, reject) => {
  setTimeout(() => reject(new Error("live updates did not connect")), 15_000).unref()
  gm.sb.channel(`room-${code}`).on("broadcast", { event: "changed" }, () => nudges++).subscribe((s) => s === "SUBSCRIBED" && resolve())
})
// Every phone taps "join" twice at the same moment.
await Promise.all(others.flatMap((p, i) => [1, 2].map(() => p.call({ action: "join", code, name: `Player ${i}` }))))
assert.equal((await gm.call({ action: "state", code })).view.players.length, 20)
step("all joined, with double taps")

const late = await phone()
await assert.rejects(late.call({ action: "join", code, name: "Late" }), /room_full/)
await assert.rejects(late.call({ action: "state", code }), /not_in_room/)
await assert.rejects(others[0].call({ action: "open", code }), /not_game_master/)
await gm.call({ action: "open", code })

const open = ["q3", "q4", "q5", "q6"]
const t = Date.now()
await Promise.all(
  phones.flatMap((p, i) => open.map((question) => p.call({ action: "save", code, question, value: `${question} from ${i}`, power: true, rev: 1 }))),
)
step(`80 answers saved at once in ${Date.now() - t} ms`)
await assert.rejects(gm.call({ action: "save", code, question: "q1", value: "a", power: true, rev: 1 }), /power_not_allowed/)

await Promise.all(phones.map((p) => p.call({ action: "submit", code })))
const views = await Promise.all(phones.map((p) => p.call({ action: "state", code })))
views.forEach(({ view }, i) => {
  assert.deepEqual(open.map((q) => view.answers[q].value), open.map((q) => `${q} from ${i}`))
  assert.ok(view.players.every((p) => p.submitted))
  assert.ok(!JSON.stringify(view).includes(`from ${(i + 1) % 20}"`), "another player's answer leaked")
})
step("everyone has exactly their own answers")

for (const table of ["rooms", "players", "answers", "reports"]) {
  const { data, error } = await gm.sb.from(table).select("*").limit(1)
  assert.ok(error && !data, `${table} can be read directly`)
}
const direct = await gm.sb.rpc("room_snapshot", { p_code: code, p_user: "00000000-0000-0000-0000-000000000000" })
assert.ok(direct.error, "server functions can be called directly")
const nobody = await fetch(`${url}/functions/v1/game`, { method: "POST", headers: { apikey: key, Authorization: `Bearer ${key}` }, body: "{}" })
assert.equal(nobody.status, 401)
step("direct access is refused")

await new Promise((r) => setTimeout(r, 1500))
assert.ok(nudges > 0, "live updates never arrived")
step(`${nudges} live updates arrived`)
process.exit(0)
