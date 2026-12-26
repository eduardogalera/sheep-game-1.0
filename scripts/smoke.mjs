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

const { code } = (await gm.call({ action: "create", name: "GM", lang: "en", sample: true })).view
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

// Results: a challenge with everyone voting at once, then on to the winner.
await gm.call({ action: "start", code })
const now = async () => (await gm.call({ action: "state", code })).view
const at = async (p, body) => {
  const { results: r } = await now()
  return (await p.call({ code, question: r.question.id, stage: r.stage, ...body })).view
}
const steps = async (...names) => {
  for (const name of names) await at(gm, { action: "step", step: name })
}
await steps("score", "next", "score", "next") // two multiple-choice questions
assert.equal((await others[0].call({ action: "state", code })).view.results.groups, null, "answers visible during judging")
await steps("show")
const { challenge } = (await at(others[0], { action: "challenge", change: { op: "merge", from: "t:q3 from 1", into: "t:q3 from 2" } })).results
await Promise.all(phones.filter((p) => p !== others[0]).map((p) => p.call({ action: "vote", code, challenge: challenge.id, yes: true })))
const voted = (await now()).results
assert.ok(voted.last.passed && voted.groups[0].count === 2, "the vote did not change the groups")
step("20 people voted at once")
for (let v = await now(); v.phase !== "finished"; v = await now()) await steps({ judging: "show", shown: "score", final: "next" }[v.results.stage])
const { scores } = (await now()).final
// Round 2 is 2x. q3: the merged pair gets 2 × 3 with a Power-Up. Reverse questions: 20 unique answers, 1 point each.
const total = Object.fromEntries((await now()).players.map((p) => [p.name, scores.find((s) => s.id === p.id).total]))
assert.equal(total["Player 0"] - total["Player 5"], 6)
assert.equal(total["Player 5"], 1 * 3 + 1 * 4)
step("game finished with the right totals")

const idea = { id: crypto.randomUUID(), author: "Player 0", question: { kind: "sheep", text: "Smoke test suggestion?" } }
await Promise.all([1, 2].map(() => others[0].call({ action: "suggest", ...idea }))) // double tap
assert.equal((await others[0].call({ action: "mySuggestions" })).suggestions.length, 1)
await assert.rejects(others[1].call({ action: "suggestions", code }), /not_game_master/)
assert.ok((await gm.call({ action: "suggestions", code })).suggestions.some((s) => s.id === idea.id))
assert.equal((await others[0].call({ action: "unsuggest", id: idea.id })).suggestions.length, 0)
step("suggestions arrive once, only for the game master")

await assert.rejects(gm.call({ action: "stats", password: "guess" }), /wrong_password|dashboard_off/)
if (process.env.DASHBOARD_PASSWORD?.length >= 12) {
  const { stats } = await gm.call({ action: "stats", password: process.env.DASHBOARD_PASSWORD.normalize("NFC").trim(), tz: "America/Sao_Paulo" })
  assert.ok(stats.online >= 20 && stats.people >= 20 && stats.weeks.length === 12)
  // Typed the way a person would: without the spaces or line breaks that pasting can add.
  step("dashboard opens with the password and counts everyone")
  const saved = process.env.DASHBOARD_PASSWORD
  step(`the saved password ${saved === saved.normalize("NFC").trim() ? "has no" : "HAS"} invisible extra characters`)
} else step("dashboard is closed (no password set yet)")

for (const table of ["rooms", "players", "answers", "reports", "votes", "suggestions"]) {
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
