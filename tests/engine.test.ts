import { describe, expect, it } from "vitest"
import { clean, judge, normalize, powerAllowed, ranking, scoreQuestion, uniqueBonus, type Answer, type Question, type Round } from "../supabase/functions/_shared/engine"

const sheep: Question = { id: "q", kind: "sheep", text: "?" }
const reverse: Question = { id: "q", kind: "reverse", text: "?" }

/** answers("Big Mac*", "Fries") -> p1 with a Power-Up, p2 without. */
const answers = (...texts: string[]): Answer[] =>
  texts.map((t, i) => ({ playerId: `p${i + 1}`, value: t.replace(/\*$/, ""), power: t.endsWith("*") }))
const points = (q: Question, m: number, a: Answer[], j = {}) => Object.values(scoreQuestion(q, m, a, j).points)

describe("worked examples in docs/RULES.md", () => {
  it("A: Sheep at 1x with six players", () => {
    expect(points(sheep, 1, answers("McDonald's", "McDonald's", "McDonald's", "Burger King", "Burger King", "KFC"))).toEqual([3, 3, 3, 2, 2, 0])
  })
  it("B: Sheep at 2x, five matching, with and without a Power-Up", () => {
    expect(points(sheep, 2, answers("a*", "a", "a", "a", "a"))).toEqual([15, 10, 10, 10, 10])
  })
  it("C: Reverse at 2x, five matching and one wrong", () => {
    const j = { verdicts: { "t:wrong": "wrong" } }
    expect(points(reverse, 2, answers("a*", "a", "a", "a", "a", "wrong"), j)).toEqual([-15, -10, -10, -10, -10, -14])
  })
  it("D: Reverse at 3x with eight players", () => {
    const j = { verdicts: { "t:whopper": "wrong" } }
    const names = ["Big Mac", "Big Mac", "Big Mac", "Big Mac", "Fries", "Fries", "Oreo McFlurry", "Whopper"]
    expect(points(reverse, 3, answers(...names), j)).toEqual([-12, -12, -12, -12, -6, -6, 45, -18])
    expect(points(reverse, 3, answers(...names.map((n) => n + "*")), j)).toEqual([-16, -16, -16, -16, -8, -8, 60, -24])
  })
  it("E: Reverse at 3x with no matches: a wrong answer loses 6", () => {
    expect(points(reverse, 3, answers("a", "wrong"), { verdicts: { "t:wrong": "wrong" } })).toEqual([45, -6])
  })
})

describe("Sheep", () => {
  it("blank answers score 0 and never match each other", () => {
    const s = scoreQuestion(sheep, 5, answers("", "  ", "\u200b", "a", "a"))
    expect(s.blanks).toEqual(["p1", "p2", "p3"])
    expect(Object.values(s.points)).toEqual([0, 0, 0, 10, 10])
  })
  it("a forbidden answer scores 0 even when people match", () => {
    expect(points({ ...sheep, forbidden: ["Florianópolis"] }, 3, answers("florianopolis", "Florianópolis!", "Rio", "Rio"))).toEqual([0, 0, 6, 6])
  })
  it("ignores a 'wrong' verdict, because Sheep has no wrong answers", () => {
    expect(points(sheep, 1, answers("a", "a"), { verdicts: { "t:a": "wrong" } })).toEqual([2, 2])
  })
  it("matches multiple choice by option, not text", () => {
    const q = { ...sheep, options: [{ id: "a", text: "Same" }, { id: "b", text: "Same" }] }
    expect(points(q, 1, answers("a", "a", "b"))).toEqual([2, 2, 0])
  })
})

describe("Reverse Sheep", () => {
  it("bonus depends on the number of unique correct answers", () => {
    expect([1, 2, 3, 4, 5, 20].map(uniqueBonus)).toEqual([15, 10, 6, 3, 1, 1])
    expect(points(reverse, 1, answers("a", "b", "c", "d", "e"))).toEqual([1, 1, 1, 1, 1])
  })
  it("matching wrong answers get the wrong penalty and don't count as the largest group", () => {
    expect(points(reverse, 1, answers("x", "x", "x", "a", "a"), { verdicts: { "t:x": "wrong" } })).toEqual([-4, -4, -4, -2, -2])
  })
  it("blank and forbidden answers count as wrong", () => {
    expect(points({ ...reverse, forbidden: ["no"] }, 2, answers("", "No", "a", "a", "a"))).toEqual([-10, -10, -6, -6, -6])
  })
  it("wrong unique answers don't dilute the bonus", () => {
    expect(points(reverse, 1, answers("a", "x"), { verdicts: { "t:x": "wrong" } })).toEqual([15, -2])
  })
})

describe("matching", () => {
  it("ignores capitals, accents, punctuation and extra spaces", () => {
    expect(new Set(["McDonald's", "mcdonalds", "MCDONALD’S", " Mcdonalds! "].map(normalize)).size).toBe(1)
    expect(normalize("São  Paulo")).toBe(normalize("sao paulo"))
    expect(normalize("sa\u0303o paulo")).toBe(normalize("são paulo"))
  })
  it("leaves the rest to the game master", () => {
    expect(normalize("Mc Donalds")).not.toBe(normalize("McDonalds"))
  })
  it("keeps emoji answers apart and doesn't treat them as blank", () => {
    expect(clean("🍕")).toBe("🍕")
    expect(normalize("🍕")).not.toBe(normalize("🍔"))
    expect(clean("👨‍👩‍👧")).toBe("👨‍👩‍👧")
  })
  it("merging and splitting changes the scores, and can be combined", () => {
    const a = answers("McDonalds", "Mc Donalds", "Méqui")
    const m1 = judge(sheep, a, {}, { op: "merge", from: "t:mc donalds", into: "t:mcdonalds" })!
    const m2 = judge(sheep, a, m1, { op: "merge", from: "t:mequi", into: "t:mcdonalds" })!
    expect(points(sheep, 1, a)).toEqual([0, 0, 0])
    expect(points(sheep, 1, a, m1)).toEqual([2, 2, 0])
    expect(points(sheep, 1, a, m2)).toEqual([3, 3, 3])
    expect(points(sheep, 1, a, judge(sheep, a, m2, { op: "split", value: "Méqui" })!)).toEqual([2, 2, 0])
  })
  it("splits answers that only differ in punctuation", () => {
    const a = answers("C", "C", "C++")
    expect(points(sheep, 1, a)).toEqual([3, 3, 3])
    expect(points(sheep, 1, a, judge(sheep, a, {}, { op: "split", value: "C++" })!)).toEqual([2, 2, 0])
  })
  it("a merge into a forbidden group forbids both, and a split keeps a forbidden answer forbidden", () => {
    const q = { ...sheep, forbidden: ["Florianópolis"] }
    const a = answers("Floripa", "Floripa", "Florianópolis")
    const m = judge(q, a, {}, { op: "merge", from: "t:floripa", into: "t:florianopolis" })!
    expect(points(q, 1, a, m)).toEqual([0, 0, 0])
    const wrongWay = judge(q, a, {}, { op: "merge", from: "t:florianopolis", into: "t:floripa" })!
    expect(points(q, 1, a, judge(q, a, wrongWay, { op: "split", value: "Florianópolis" })!)).toEqual([2, 2, 0])
  })
  it("refuses changes that make no sense", () => {
    const a = answers("a", "a", "b")
    expect(judge(sheep, a, {}, { op: "merge", from: "t:a", into: "t:nope" })).toBeNull()
    expect(judge(sheep, a, {}, { op: "split", value: "a" })).toBeNull()
    expect(judge(sheep, a, {}, { op: "verdict", group: "t:a", verdict: "wrong" })).toBeNull()
    expect(judge({ ...sheep, options: [{ id: "a", text: "A" }, { id: "b", text: "B" }] }, a, {}, { op: "merge", from: "o:a", into: "o:b" })).toBeNull()
  })
  it("isn't confused by answers that are also programming words", () => {
    expect(points(sheep, 1, answers("constructor", "constructor", "__proto__"), { moved: {} })).toEqual([2, 2, 0])
  })
})

it("Power-Ups are not allowed in the opening round or on the bonus question", () => {
  const rounds: Round[] = ["a", "b", "c"].map((id, i) => ({ id, multiplier: i + 1, bonus: i === 2, questions: [{ ...sheep, id }] }))
  expect(["a", "b", "c", "nope"].map((id) => powerAllowed(rounds, id))).toEqual([false, true, false, false])
})

it("a tie is a shared place", () => {
  expect(ranking({ a: 5, b: 9, c: 9, d: -3 }).map((r) => r.place)).toEqual([1, 1, 3, 4])
})
