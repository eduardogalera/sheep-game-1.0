import { expect, it } from "vitest"
import { parse, problems, sanitize, template } from "../supabase/functions/_shared/questions"

it("reads a pasted list in the format used for the last game", () => {
  const r = parse(`
ROUND 1 — 1X

1. Which is better?
- Tea
- Coffee

2. Which would you
rather have?
ROUND 2 — 2X
6. Name a farm animal.
9. (REVERSE SHEEP) Name a 1980s film.
10. (RS) Name a colour. (Except blue)

RODADA 3 — 10X
26. Quem é a pessoa mais famosa?
`)
  expect(r.map((x) => [x.multiplier, x.bonus ?? false, x.questions.length])).toEqual([[1, false, 3], [2, false, 3], [10, true, 1]])
  expect(r[0].questions[0].options?.map((o) => o.text)).toEqual(["Tea", "Coffee"])
  expect(r[1].questions.map((q) => [q.kind, q.text])).toEqual([
    ["sheep", "Name a farm animal."], ["reverse", "Name a 1980s film."], ["reverse", "Name a colour. (Except blue)"],
  ])
  expect(problems(r)).toEqual([])
})

it("accepts plain lines without numbers or rounds", () => {
  expect(parse("First?\nSecond?").map((r) => r.questions.map((q) => q.text))).toEqual([["First?", "Second?"]])
  expect(parse("  \n")).toEqual([])
})

it("points at unfinished questions", () => {
  const q = (o: object) => ({ kind: "sheep", text: "?a", ...o })
  const r = sanitize([{ multiplier: 1, questions: [q({}), q({ text: " " }), q({ options: [{ text: "a" }, { text: "" }] }), q({ options: [{ text: "Sim" }, { text: "sim!" }] })] }])
  expect(problems(r)).toEqual([{ question: 2, code: "no_text" }, { question: 3, code: "few_options" }, { question: 4, code: "same_options" }])
})

it("survives nonsense, repeated ids and huge lists", () => {
  for (const x of [null, "x", [null], [{ questions: "x" }], [{ questions: [null, 3] }]]) expect(() => sanitize(x)).not.toThrow()
  const many = sanitize([{ multiplier: 1e9, questions: Array(200).fill({ id: "same", text: "?" }) }])
  expect(many[0].multiplier).toBe(100)
  expect(new Set(many[0].questions.map((q) => q.id)).size).toBe(60)
  expect(sanitize(sanitize(template()))).toEqual(sanitize(template()).map((r, i) => ({ ...r, id: expect.any(String), multiplier: [1, 2, 3, 4, 5, 10][i] })))
})
