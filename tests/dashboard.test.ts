import { randomUUID } from "node:crypto"
import { beforeAll, expect, it } from "vitest"
import { handle, type Stats } from "../supabase/functions/_shared/handler"
import { localDb } from "./localDb"

let db: Awaited<ReturnType<typeof localDb>>
beforeAll(async () => void (db = await localDb()))
const config = { dashboardPassword: "a long password" }
const call = async (user: string, body: object) => (await handle(db, user, body, config)).body as any
const stats = async (tz = "America/Sao_Paulo"): Promise<Stats> => (await call(randomUUID(), { action: "stats", password: config.dashboardPassword, tz })).stats

it("stays closed without the right password", async () => {
  const ask = (body: object, c = {}) => handle(db, randomUUID(), { action: "stats", ...body }, c)
  await expect(ask({ password: "" })).rejects.toThrow("dashboard_off")
  await expect(ask({})).rejects.toThrow("dashboard_off")
  await Promise.all(["", "wrong", undefined, ["a long password", 1]].map((password) => expect(ask({ password }, config)).rejects.toThrow("wrong_password")))
})

it("counts people once, however many games they play", async () => {
  expect(await stats()).toMatchObject({ online: 0, people: 0, games: 0, recent: [] })
  const [gm, ana, leo] = [randomUUID(), randomUUID(), randomUUID()]
  const codes: string[] = []
  for (const _ of [1, 2]) {
    const { code } = (await call(gm, { action: "create", name: "GM", lang: "en", sample: true })).view
    await call(ana, { action: "join", code, name: "SECRETNAME" })
    codes.push(code)
  }
  await call(gm, { action: "open", code: codes[0] })
  await call(leo, { action: "suggest", id: randomUUID(), author: "", question: { kind: "sheep", text: "SECRETQUESTION" } })
  await call(ana, { action: "state", code: codes[0] })
  const s = await stats()
  // The second game was never opened, so it is still only a draft.
  expect(s).toMatchObject({ online: 1, people: 3, people7: 3, people30: 3, games: 1, finished: 0, suggestions: 1, recent: [{ phase: "open", players: 2 }] })
  expect(s.weeks).toHaveLength(12)
  expect(s.weeks.map((w) => w.people)).toEqual([...Array(11).fill(0), 3])
  expect(JSON.stringify(s)).not.toMatch(/SECRET/)
  for (const code of codes) expect(JSON.stringify(s)).not.toContain(code)
})

it("puts older activity in its own week and forgets who left", async () => {
  await db.pg.exec("update players set joined_at = now() - interval '21 days', last_seen_at = now() - interval '10 minutes' where last_seen_at is not null")
  const s = await stats()
  expect(s.online).toBe(0)
  expect(s.weeks.at(-4)!.people).toBe(1)
})

it("survives an unknown time zone", async () => {
  expect((await stats("Mars/Base'; drop table rooms")).weeks).toHaveLength(12)
})

it("ignores invisible differences between the saved and the typed password", async () => {
  const opens = (saved: string, typed: string) =>
    handle(db, randomUUID(), { action: "stats", password: typed }, { dashboardPassword: saved }).then(() => true, (e) => e.message)
  expect(await opens("uma senha boa\n", "uma senha boa")).toBe(true)
  expect(await opens(" uma senha boa\r\n", "uma senha boa")).toBe(true)
  expect(await opens("uma senha boa", "uma senha boa ")).toBe(true)
  expect(await opens("água é boa".normalize("NFD"), "água é boa".normalize("NFC"))).toBe(true)
  expect(await opens("uma senha boa", "Uma senha boa")).toBe("wrong_password")
  expect(await opens("uma senha boa", "umasenhaboa")).toBe("wrong_password")
  expect(await opens(" \n", "")).toBe("dashboard_off")
})
