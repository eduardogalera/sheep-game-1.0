import { randomUUID } from "node:crypto"
import { beforeAll, describe, expect, it } from "vitest"
import { handle, type RoomView } from "../supabase/functions/_shared/handler"
import { localDb } from "./localDb"

let db: Awaited<ReturnType<typeof localDb>>
beforeAll(async () => void (db = await localDb()))

const call = async (user: string, body: object) => (await handle(db, user, body)).body as { view: RoomView }
const view = async (user: string, body: object) => (await call(user, body)).view

async function room(players = 1, open = true) {
  const gm = randomUUID()
  const { code } = await view(gm, { action: "create", name: "GM", lang: "en", sample: true })
  const users = Array.from({ length: players }, () => randomUUID())
  await Promise.all(users.map((u, i) => call(u, { action: "join", code, name: `Player ${i}` })))
  if (open) await call(gm, { action: "open", code })
  let rev = 0
  const save = (u: string, question: string, value: string, power = false, r = ++rev) => call(u, { action: "save", code, question, value, power, rev: r })
  return { gm, code, users, save }
}

describe("joining", () => {
  it("refuses duplicate names, whatever the capitals or accents", async () => {
    const { code } = await room(0, false)
    await call(randomUUID(), { action: "join", code, name: "José" })
    await expect(call(randomUUID(), { action: "join", code, name: " JOSE " })).rejects.toThrow("name_taken")
  })
  it("joining twice, or a double tap, keeps one player", async () => {
    const { code } = await room(0, false)
    const u = randomUUID()
    await Promise.all([1, 2, 3].map(() => call(u, { action: "join", code, name: "Ana" })))
    expect((await view(u, { action: "state", code })).players).toHaveLength(2)
  })
  it("stops at 20 players", async () => {
    const { code } = await room(19, false)
    await expect(call(randomUUID(), { action: "join", code, name: "Late" })).rejects.toThrow("room_full")
  })
  it("is closed once results begin, but existing players can come back", async () => {
    const { gm, code, users } = await room(1)
    await call(gm, { action: "submit", code })
    await call(gm, { action: "start", code })
    await expect(call(randomUUID(), { action: "join", code, name: "Late" })).rejects.toThrow("too_late")
    expect((await view(users[0], { action: "join", code, name: "x" })).phase).toBe("results")
  })
  it("refuses bad names and unknown rooms", async () => {
    const { code } = await room(0, false)
    const u = randomUUID()
    await expect(call(u, { action: "join", code, name: " \u200b " })).rejects.toThrow("name_missing")
    await expect(call(u, { action: "join", code, name: "x".repeat(21) })).rejects.toThrow("name_too_long")
    await expect(call(u, { action: "join", code: "AAAAA", name: "x" })).rejects.toThrow("room_not_found")
  })
})

describe("answering", () => {
  it("only the game master opens the questions, and they stay hidden until then", async () => {
    const { gm, code, users } = await room(1, false)
    expect((await view(users[0], { action: "state", code })).rounds).toBeNull()
    await expect(call(users[0], { action: "open", code })).rejects.toThrow("not_game_master")
    await expect(call(users[0], { action: "save", code, question: "q1", value: "a", power: false, rev: 1 })).rejects.toThrow("not_open")
    expect((await view(gm, { action: "open", code })).rounds).toHaveLength(4)
  })
  it("allows five Power-Ups even when many saves arrive at once", async () => {
    const { code, users, save } = await room(1)
    // The sample has four Power-Up questions, so use a bigger set here.
    const q = (n: number) => ({ id: `x${n}`, kind: "sheep", text: "?" })
    await db.pg.query("update rooms set rounds = $1 where code = $2", [
      JSON.stringify([{ id: "a", multiplier: 1, questions: [q(0)] }, { id: "b", multiplier: 2, questions: [1, 2, 3, 4, 5, 6, 7, 8].map(q) }]), code,
    ])
    const r = await Promise.allSettled([1, 2, 3, 4, 5, 6, 7, 8].map((n) => save(users[0], `x${n}`, "a", true)))
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(5)
    await save(users[0], "x1", "a", false) // giving one back frees it
    await save(users[0], "x8", "a", true)
    await expect(save(users[0], "x1", "a", true)).rejects.toThrow("no_power_ups_left")
  })
  it("refuses Power-Ups in the opening round and on the bonus question", async () => {
    const { users, save } = await room(1)
    await expect(save(users[0], "q1", "a", true)).rejects.toThrow("power_not_allowed")
    await expect(save(users[0], "q7", "x", true)).rejects.toThrow("power_not_allowed")
  })
  it("a slow, older save never replaces a newer one", async () => {
    const { code, users, save } = await room(1)
    await save(users[0], "q3", "new", false, 20)
    await save(users[0], "q3", "old", false, 10)
    expect((await view(users[0], { action: "state", code })).answers.q3.value).toBe("new")
  })
  it("refuses unknown questions, made-up options and very long answers", async () => {
    const { users, save } = await room(1)
    await expect(save(users[0], "nope", "a")).rejects.toThrow("bad_request")
    await expect(save(users[0], "q1", "z")).rejects.toThrow("bad_request")
    await expect(save(users[0], "q3", "x".repeat(81))).rejects.toThrow("answer_too_long")
  })
  it("submitting is final and safe to repeat", async () => {
    const { code, users, save } = await room(1)
    await save(users[0], "q3", "x")
    await Promise.all([1, 2].map(() => call(users[0], { action: "submit", code })))
    await expect(save(users[0], "q3", "y")).rejects.toThrow("already_submitted")
  })
})

describe("secrecy", () => {
  it("nobody receives another player's answers, forbidden lists or sign-in ids", async () => {
    const { gm, code, users, save } = await room(2)
    await save(users[0], "q3", "TOPSECRET")
    for (const u of [gm, users[1]]) {
      const text = JSON.stringify(await view(u, { action: "state", code }))
      expect(text).not.toContain("TOPSECRET")
      expect(text).not.toContain("forbidden")
      expect(text).not.toContain(users[0])
    }
  })
  it("strangers can't look into a room", async () => {
    const { code } = await room(0)
    await expect(call(randomUUID(), { action: "state", code })).rejects.toThrow("not_in_room")
  })
  it("phones can't reach the tables or functions directly", async () => {
    for (const role of ["anon", "authenticated"]) {
      await db.pg.exec(`set role ${role}`)
      try {
        for (const t of ["rooms", "players", "answers", "reports", "votes", "suggestions"]) await expect(db.pg.query(`select * from ${t}`)).rejects.toThrow("permission denied")
        await expect(db.pg.query("select room_snapshot('X', gen_random_uuid())")).rejects.toThrow("permission denied")
      } finally {
        await db.pg.exec("reset role; set role service_role")
      }
    }
  })
})

it("20 players answering everything at once all keep their own answers", async () => {
  const { gm, code, users, save } = await room(19)
  const all = [gm, ...users]
  await Promise.all(all.flatMap((u, i) => ["q3", "q4", "q5", "q6", "q7"].map((q) => save(u, q, `${q} from ${i}`))))
  await Promise.all(all.map((u) => call(u, { action: "submit", code })))
  for (const [i, u] of all.entries()) {
    const v = await view(u, { action: "state", code })
    expect(Object.values(v.answers).map((a) => a.value).sort()).toEqual(["q3", "q4", "q5", "q6", "q7"].map((q) => `${q} from ${i}`))
    expect(v.players.every((p) => p.submitted)).toBe(true)
  }
})

it("saves problem reports", async () => {
  await call(randomUUID(), { action: "report", code: "BCDFG", message: "It broke", details: { phase: "open" } })
  expect((await db.pg.query("select message from reports")).rows).toEqual([{ message: "It broke" }])
})
