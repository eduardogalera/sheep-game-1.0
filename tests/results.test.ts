import { randomUUID } from "node:crypto"
import { beforeAll, describe, expect, it } from "vitest"
import { handle, type RoomView } from "../supabase/functions/_shared/handler"
import { localDb } from "./localDb"

let db: Awaited<ReturnType<typeof localDb>>
beforeAll(async () => void (db = await localDb()))
const call = async (user: string, body: object) => (await handle(db, user, body)).body as any

const ROUNDS = [
  { id: "r1", multiplier: 1, questions: [{ id: "c", kind: "sheep", text: "Pick", options: [{ text: "A" }, { text: "B" }] }] },
  { id: "r2", multiplier: 2, questions: [{ id: "s", kind: "sheep", text: "Fast food?" }, { id: "x", kind: "reverse", text: "Menu item?" }] },
]

/** A game where player i answers `answers[i]` = [c, s, x]. A trailing * uses a Power-Up. Player 0 is the game master. */
async function game(answers: string[][], submit = answers.map(() => true)) {
  const users = answers.map(() => randomUUID())
  const { view } = await call(users[0], { action: "create", name: "P0", lang: "en" })
  const code = view.code as string
  await call(users[0], { action: "edit", code, version: view.draft.version, rounds: ROUNDS })
  for (const [i, u] of users.entries()) if (i) await call(u, { action: "join", code, name: `P${i}` })
  await call(users[0], { action: "open", code })
  for (const [i, u] of users.entries()) {
    for (const [n, q] of ["c", "s", "x"].entries()) {
      const a = answers[i][n] ?? ""
      if (a) await call(u, { action: "save", code, question: q, value: a.replace(/\*$/, ""), power: a.endsWith("*"), rev: 1 })
    }
    if (submit[i]) await call(u, { action: "submit", code })
  }
  const state = async (i = 0): Promise<RoomView> => (await call(users[i], { action: "state", code })).view
  /** Sends an action about whatever question and stage the room is at now. */
  const at = async (i: number, action: string, more: object = {}): Promise<RoomView> => {
    const r = (await state(i)).results!
    return (await call(users[i], { action, code, question: r.question.id, stage: r.stage, ...more })).view
  }
  const step = (s: string) => at(0, "step", { step: s })
  const totals = async () => {
    const v = await state()
    return Object.fromEntries((v.results?.scores ?? v.final!.scores).map((s) => [v.players.find((p) => p.id === s.id)!.name, s.total]))
  }
  /** Looked up by name: people who join in the same millisecond can be listed in any order. */
  const id = async (i: number) => (await state()).players.find((p) => p.name === `P${i}`)!.id
  return { users, code, state, at, step, totals, id, call: (i: number, action: string, more: object = {}) => call(users[i], { action, code, ...more }) }
}

const FIVE = [
  ["a", "McDonalds", "Big Mac"],
  ["a", "mcdonald's", "Big Mac"],
  ["a", "Méqui*", "Whopper*"],
  ["b", "KFC", "Oreo McFlurry"],
  ["b", "", ""],
]

describe("a complete game", () => {
  it("gives exactly the points in the rules", async () => {
    const g = await game(FIVE)
    let v = (await g.call(0, "start")).view as RoomView
    expect(v.results).toMatchObject({ number: 1, stage: "shown", scores: null }) // multiple choice needs no judging
    expect(v.results!.groups!.map((x) => [x.label, x.count])).toEqual([["A", 3], ["B", 2]])
    v = await g.step("score")
    expect(await g.totals()).toEqual({ P0: 3, P1: 3, P2: 3, P3: 2, P4: 2 })

    v = await g.step("next")
    expect(v.results!.stage).toBe("judging")
    v = await g.at(0, "judge", { change: { op: "merge", from: "t:mequi", into: "t:mcdonalds" } })
    expect(v.results!.groups!.map((x) => [x.label, x.count])).toEqual([["mcdonald's", 3], ["KFC", 1]].map((x) => (x[1] === 3 ? [expect.stringMatching(/mcdonald/i), 3] : x)))
    await g.step("show")
    await g.step("score") // 3 people × 2, and × 3 for P2's Power-Up
    expect(await g.totals()).toEqual({ P0: 9, P1: 9, P2: 12, P3: 2, P4: 2 })

    await g.step("next")
    await g.at(0, "judge", { change: { op: "verdict", group: "t:whopper", verdict: "wrong" } })
    await g.step("show")
    await g.step("score") // −2×2, wrong −(2+2)×3, unique 15×2, blank −(2+2)×2
    expect(await g.totals()).toEqual({ P0: 5, P1: 5, P2: 0, P3: 32, P4: -6 })

    v = await g.step("next")
    expect(v.phase).toBe("finished")
    expect(v.final!.scores.map((s) => s.place)).toEqual([1, 2, 2, 4, 5])
    expect(await g.totals()).toEqual({ P0: 5, P1: 5, P2: 0, P3: 32, P4: -6 })
    const { games } = await g.call(3, "games")
    expect(games[0]).toMatchObject({ code: g.code, me: "P3", summary: expect.arrayContaining([{ name: "P3", total: 32, place: 1 }]) })
  })

  it("reopening a finished question recalculates everything", async () => {
    const g = await game(FIVE)
    await g.call(0, "start")
    for (const s of ["score", "next", "show", "score", "next", "show", "score", "next"]) await g.step(s)
    expect((await g.totals()).P2).toBe(3 + 0 + 10 * 3) // Méqui alone, Whopper counted as correct
    const v = (await g.call(0, "reopen", { question: "s" })).view as RoomView
    expect(v).toMatchObject({ phase: "results", results: { number: 2, stage: "judging" } })
    await g.at(0, "judge", { change: { op: "merge", from: "t:mequi", into: "t:mcdonalds" } })
    for (const s of ["show", "score", "next"]) await g.step(s)
    expect((await g.state()).phase).toBe("finished")
    expect((await g.totals()).P2).toBe(3 + 9 + 30)
  })
})

describe("judging", () => {
  it("players see nothing while the game master judges, and names stay hidden until the points", async () => {
    const g = await game(FIVE)
    await g.call(0, "start")
    await g.step("score")
    await g.step("next")
    expect((await g.state(1)).results!.groups).toBeNull()
    expect(JSON.stringify((await g.state(1)).results)).not.toContain("KFC")
    expect((await g.state(0)).results!.groups!.every((x) => x.players === null)).toBe(true)
    await g.step("show")
    expect((await g.state(1)).results!.groups!.every((x) => x.players === null)).toBe(true)
    await g.step("score")
    expect((await g.state(1)).results!.groups![0].players!.length).toBe(2)
  })
  it("can be undone step by step", async () => {
    const g = await game(FIVE)
    await g.call(0, "start")
    await g.step("score")
    await g.step("next")
    const before = (await g.state()).results!.groups
    await g.at(0, "judge", { change: { op: "merge", from: "t:kfc", into: "t:mcdonalds" } })
    await g.at(0, "judge", { change: { op: "split", value: "KFC" } })
    await g.step("undo")
    expect((await g.state()).results!.groups![0].count).toBe(3)
    const v = await g.step("undo")
    expect(v.results!.groups).toEqual(before)
    expect(v.results!.canUndo).toBe(false)
  })
  it("double taps and old screens never skip a step", async () => {
    const g = await game(FIVE)
    await g.call(0, "start")
    await Promise.all([1, 2, 3].map(() => g.call(0, "step", { step: "score", question: "c", stage: "shown" })))
    await Promise.all([1, 2, 3].map(() => g.call(0, "step", { step: "next", question: "c", stage: "final" })))
    expect((await g.state()).results).toMatchObject({ number: 2, stage: "judging" })
  })
  it("only the game master can run the results, after sending their own answers", async () => {
    const g = await game(FIVE, [false, true, true, true, true])
    await expect(g.call(0, "start")).rejects.toThrow("submit_first")
    await g.call(0, "submit")
    await expect(g.call(1, "start")).rejects.toThrow("not_game_master")
    await g.call(0, "start")
    for (const a of ["step", "judge", "closeVote"]) await expect(g.at(1, a, { step: "score" })).rejects.toThrow("not_game_master")
    await expect(g.call(1, "reopen", { question: "c" })).rejects.toThrow("not_game_master")
    await expect(g.call(1, "manage", { what: "remove", player: await g.id(2) })).rejects.toThrow("not_game_master")
  })
  it("someone who never submitted keeps what they saved, and the rest is blank", async () => {
    const g = await game([["a", "x", "y"], ["a"]], [true, false])
    await g.call(0, "start")
    await g.step("score")
    expect(await g.totals()).toEqual({ P0: 2, P1: 2 })
    await expect(g.call(1, "save", { question: "s", value: "x", power: false, rev: 5 })).rejects.toThrow("not_open")
  })
})

describe("challenges", () => {
  const merge = { change: { op: "merge", from: "t:mequi", into: "t:mcdonalds" } }
  async function shown(answers = FIVE) {
    const g = await game(answers)
    await g.call(0, "start")
    for (const s of ["score", "next", "show"]) await g.step(s)
    return g
  }
  const vote = async (g: Awaited<ReturnType<typeof game>>, i: number, yes: boolean) => {
    const c = (await g.state(i)).results!.challenge
    return c && g.call(i, "vote", { challenge: c.id, yes })
  }

  it("a majority changes the groups, and the challenger's vote counts", async () => {
    const g = await shown()
    const v = await g.at(2, "challenge", merge)
    expect(v.results!.challenge).toMatchObject({ op: "merge", a: "Méqui", yes: 1, no: 0, voters: 5, myVote: true })
    await expect(g.at(3, "challenge", merge)).rejects.toThrow("challenge_refused") // one at a time
    expect((await g.step("score")).results!.stage).toBe("shown") // no points during a vote
    await vote(g, 1, true)
    await vote(g, 3, false)
    await vote(g, 4, true)
    const r = (await g.state()).results!
    expect(r).toMatchObject({ challenge: null, last: { passed: true, yes: 3, no: 1 } })
    expect(r.groups![0].count).toBe(3)
  })
  it("a tie keeps the original decision", async () => {
    const g = await shown(FIVE.slice(0, 4))
    await g.at(2, "challenge", merge)
    for (const [i, yes] of [[0, true], [1, false], [3, false]] as const) await vote(g, i, yes)
    expect((await g.state()).results!).toMatchObject({ challenge: null, last: { passed: false, yes: 2, no: 2 } })
    expect((await g.state()).results!.groups![0].count).toBe(2)
  })
  it("the game master can close a vote, counting only the votes cast", async () => {
    const g = await shown()
    const c = (await g.at(2, "challenge", merge)).results!.challenge!
    await g.call(0, "closeVote", { challenge: c.id })
    expect((await g.state()).results!.last).toEqual({ passed: true, yes: 1, no: 0 })
  })
  it("everyone voting at the same moment ends the vote exactly once", async () => {
    const g = await shown()
    await g.at(2, "challenge", merge)
    const c = (await g.state()).results!.challenge!
    await Promise.all([0, 1, 3, 4].flatMap((i) => [1, 2].map(() => g.call(i, "vote", { challenge: c.id, yes: false }))))
    expect((await g.state()).results!.last!.passed).toBe(false)
  })
  it("removing someone can decide an open vote", async () => {
    const g = await shown(FIVE.slice(0, 4))
    await g.at(2, "challenge", merge)
    await vote(g, 1, true)
    await g.call(0, "manage", { what: "remove", player: await g.id(3) })
    expect((await g.state()).results!.last!.passed).toBe(true)
  })
})

describe("game master controls", () => {
  it("removing a player takes them out of every score, and they can be let back in", async () => {
    const g = await game(FIVE)
    await g.call(0, "start")
    await g.step("score")
    const id = await g.id(2)
    await g.call(0, "manage", { what: "remove", player: id })
    expect(await g.totals()).toEqual({ P0: 2, P1: 2, P3: 2, P4: 2 })
    await expect(g.state(2)).rejects.toThrow("removed")
    await expect(g.call(2, "join", { name: "P2b" })).rejects.toThrow("removed")
    await g.call(0, "manage", { what: "restore", player: id })
    expect((await g.totals()).P2).toBe(3)
  })
  it("the game master can't remove themselves", async () => {
    const g = await game([["a"], ["a"]])
    await expect(g.call(0, "manage", { what: "remove", player: await g.id(0) })).rejects.toThrow("bad_request")
  })
  it("someone can go on from another phone with a link that works once", async () => {
    const g = await game([["a"], ["b", "saved"]], [true, false])
    const id = await g.id(1)
    const { token } = await g.call(0, "link", { player: id })
    const phone = randomUUID()
    const { view } = await call(phone, { action: "claim", code: g.code, token })
    expect(view.answers.s.value).toBe("saved")
    await call(phone, { action: "claim", code: g.code, token }) // same phone, same link: fine
    await expect(call(randomUUID(), { action: "claim", code: g.code, token })).rejects.toThrow("link_used")
    await expect(g.state(1)).rejects.toThrow("not_in_room")
    await expect(g.call(1, "link", { player: id })).rejects.toThrow("not_game_master")
  })
  it("someone who submitted too soon can edit again", async () => {
    const g = await game([["a"], ["b"]])
    await g.call(0, "manage", { what: "unsubmit", player: await g.id(1) })
    await g.call(1, "save", { question: "c", value: "a", power: false, rev: 2 })
    expect((await g.state(1)).answers.c.value).toBe("a")
  })
})

describe("question editor", () => {
  it("only the game master sees and changes the questions before they open", async () => {
    const [gm, other] = [randomUUID(), randomUUID()]
    const { view } = await call(gm, { action: "create", name: "GM", lang: "en" })
    const joined = (await call(other, { action: "join", code: view.code, name: "O" })).view as RoomView
    expect(view.draft.rounds.map((r: any) => r.multiplier)).toEqual([1, 2, 3, 4, 5, 10])
    expect(joined.draft).toBeNull()
    await expect(call(other, { action: "edit", code: view.code, version: 1, rounds: [] })).rejects.toThrow("not_game_master")
    await expect(call(gm, { action: "open", code: view.code })).rejects.toThrow("no_questions")
  })
  it("a repeated save is fine, but an old tab can't overwrite newer questions", async () => {
    const gm = randomUUID()
    const { code } = (await call(gm, { action: "create", name: "GM", lang: "en" })).view
    const edit = (version: number, rounds: unknown) => call(gm, { action: "edit", code, version, rounds })
    expect(await edit(1, ROUNDS)).toEqual({ version: 2 })
    expect(await edit(1, ROUNDS)).toEqual({ version: 2 })
    await expect(edit(1, ROUNDS.slice(1))).rejects.toThrow("edited_elsewhere")
  })
  it("refuses to open unfinished questions, and locks them after the first answer", async () => {
    const gm = randomUUID()
    const { code } = (await call(gm, { action: "create", name: "GM", lang: "en" })).view
    const edit = (version: number, rounds: unknown) => call(gm, { action: "edit", code, version, rounds })
    await edit(1, [{ multiplier: 1, questions: [{ id: "e", text: "" }] }])
    await expect(call(gm, { action: "open", code })).rejects.toThrow("questions_unfinished")
    await edit(2, [{ multiplier: 1, questions: [] }, ...ROUNDS])
    const opened = (await call(gm, { action: "open", code })).view as RoomView
    expect(opened.rounds).toHaveLength(2) // empty rounds are left out
    expect(opened.canUnopen).toBe(true)
    expect((await call(gm, { action: "unopen", code })).view.draft.rounds).toHaveLength(2)
    await call(gm, { action: "open", code })
    await call(gm, { action: "save", code, question: "c", value: "a", power: false, rev: 1 })
    await expect(call(gm, { action: "unopen", code })).rejects.toThrow("questions_locked")
    await expect(edit(5, ROUNDS)).rejects.toThrow("questions_locked")
  })
})
