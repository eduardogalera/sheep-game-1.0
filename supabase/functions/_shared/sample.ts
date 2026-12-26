import type { Round } from "./engine.ts"

// Stand-in questions until the question editor exists. Real questions live only in the database.
type T = [pt: string, en: string]
const opts = (...o: T[]) => o.map((text, i) => ({ id: "abcdef"[i], text }))

const SAMPLE = [
  {
    multiplier: 1,
    questions: [
      { kind: "sheep", text: ["O que você preferia ter?", "What would you rather have?"], options: opts(["Um chef particular", "A personal chef"], ["Um massagista particular", "A personal massage therapist"]) },
      { kind: "sheep", text: ["Do que você abriria mão para sempre?", "Which would you give up forever?"], options: opts(["Nadar no mar", "Swimming in the sea"], ["Nadar na piscina", "Swimming in a pool"]) },
    ],
  },
  {
    multiplier: 2,
    questions: [
      { kind: "sheep", text: ["Diga uma rede de fast-food famosa.", "Name a popular fast-food chain."] },
      { kind: "reverse", text: ["Diga um item do cardápio do McDonald’s.", "Name an item on the McDonald’s menu."] },
    ],
  },
  {
    multiplier: 3,
    questions: [
      { kind: "sheep", text: ["Qual é o melhor sabor de pizza? (Menos calabresa)", "What is the best pizza topping? (Except pepperoni)"], forbidden: ["calabresa", "pepperoni"] },
      { kind: "reverse", text: ["Diga um animal de fazenda.", "Name a farm animal."] },
    ],
  },
  { multiplier: 10, bonus: true, questions: [{ kind: "sheep", text: ["Quem é a pessoa mais famosa do mundo?", "Who is the most famous person in the world?"] }] },
] as const

export function sampleRounds(lang: "pt" | "en"): Round[] {
  const pick = (t: readonly [string, string]) => t[lang === "pt" ? 0 : 1]
  let n = 0
  return SAMPLE.map((r, i) => ({
    id: `r${i + 1}`,
    multiplier: r.multiplier,
    ...("bonus" in r ? { bonus: true } : {}),
    questions: r.questions.map((q) => ({
      id: `q${++n}`,
      kind: q.kind,
      text: pick(q.text),
      ...("options" in q ? { options: q.options.map((o) => ({ id: o.id, text: pick(o.text) })) } : {}),
      ...("forbidden" in q ? { forbidden: [...q.forbidden] } : {}),
    })),
  }))
}
