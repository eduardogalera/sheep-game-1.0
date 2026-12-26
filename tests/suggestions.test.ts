import { randomUUID } from "node:crypto"
import { beforeEach, expect, it } from "vitest"
import { handle, type RoomView, type Suggestion } from "../supabase/functions/_shared/handler"
import { localDb } from "./localDb"

let db: Awaited<ReturnType<typeof localDb>>
beforeEach(async () => void (db = await localDb()))
const call = async (user: string, body: object) => (await handle(db, user, body)).body as any
const suggest = async (user: string, text: string, more: object = {}, id: string = randomUUID()) => {
  await call(user, { action: "suggest", id, author: "Ana", question: { kind: "sheep", text, ...more } })
  return id
}
async function newGame() {
  const gm = randomUUID()
  const { code } = (await call(gm, { action: "create", name: "GM", lang: "en" })).view as RoomView
  const list = async (): Promise<Suggestion[]> => (await call(gm, { action: "suggestions", code })).suggestions
  return { gm, code, list }
}

it("anyone can suggest without being in a game, and any game master can pick from the list", async () => {
  await suggest(randomUUID(), "Best fruit?", { forbidden: ["Apple"] })
  await suggest(randomUUID(), "Tea or coffee?", { kind: "reverse", options: [{ text: "Tea" }, { text: "Coffee" }] })
  const { list } = await newGame()
  const [b, a] = await list()
  expect(a).toMatchObject({ author: "Ana", used: false, question: { text: "Best fruit?", forbidden: ["Apple"] } })
  expect(b.question).toMatchObject({ kind: "reverse", options: [{ text: "Tea" }, { text: "Coffee" }] })
})

it("players can't see other people's suggestions, so there are no spoilers", async () => {
  await suggest(randomUUID(), "Secret?")
  const { code } = await newGame()
  const player = randomUUID()
  await call(player, { action: "join", code, name: "P" })
  await expect(call(player, { action: "suggestions", code })).rejects.toThrow("not_game_master")
  await expect(call(randomUUID(), { action: "suggestions", code })).rejects.toThrow("not_in_room")
  expect((await call(player, { action: "mySuggestions" })).suggestions).toEqual([])
})

it("a double tap or a lost reply keeps one suggestion", async () => {
  const [u, id] = [randomUUID(), randomUUID()]
  await Promise.all([1, 2, 3].map(() => suggest(u, "Once?", {}, id)))
  expect((await call(u, { action: "mySuggestions" })).suggestions).toHaveLength(1)
})

it("refuses unfinished suggestions and stops floods", async () => {
  const u = randomUUID()
  await expect(suggest(u, " ")).rejects.toThrow("suggestion_unfinished")
  await expect(suggest(u, "Pick", { options: [{ text: "Only one" }, { text: "" }] })).rejects.toThrow("suggestion_unfinished")
  for (let i = 0; i < 50; i++) await suggest(u, `Q${i}`)
  await expect(suggest(u, "One more")).rejects.toThrow("too_many_suggestions")
  await suggest(randomUUID(), "Someone else is fine")
})

it("only the person who suggested it can delete it", async () => {
  const u = randomUUID()
  const id = await suggest(u, "Mine?")
  await call(randomUUID(), { action: "unsuggest", id })
  expect((await call(u, { action: "mySuggestions" })).suggestions).toHaveLength(1)
  expect((await call(u, { action: "unsuggest", id })).suggestions).toEqual([])
})

it("is marked as used once a game with it opens, and goes to the end of the list", async () => {
  const u = randomUUID()
  await suggest(u, "Old")
  const from = await suggest(u, "Picked")
  const { gm, code, list } = await newGame()
  const rounds = [{ multiplier: 1, questions: [{ id: "x", kind: "sheep", text: "Picked", from }] }]
  await call(gm, { action: "edit", code, version: 1, rounds })
  expect((await list()).map((s) => s.used)).toEqual([false, false]) // only a draft so far
  const player = randomUUID()
  await call(player, { action: "join", code, name: "P" })
  await call(gm, { action: "open", code })
  expect((await list()).map((s) => [s.question.text, s.used])).toEqual([["Old", false], ["Picked", true]])
  expect(JSON.stringify((await call(player, { action: "state", code })).view)).not.toContain(from)
  await call(gm, { action: "unopen", code })
  expect((await list()).every((s) => !s.used)).toBe(true)
})
