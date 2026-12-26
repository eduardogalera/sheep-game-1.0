// Building a question list: the starting template, pasted text, and checks before a game opens.
import { clean, normalize, type Question, type Round } from "./engine.ts"

export const MAX_QUESTIONS = 60
const TEXT = 200
const SHORT = 80

export const newId = () => crypto.randomUUID().slice(0, 8)

/** The shape of the last game: 1x to 5x, then a 10x bonus question. */
export const template = (): Round[] =>
  [1, 2, 3, 4, 5, 10].map((multiplier) => ({ id: newId(), multiplier, ...(multiplier === 10 ? { bonus: true } : {}), questions: [] }))

const list = (x: unknown): any[] => (Array.isArray(x) ? x : [])
const str = (x: unknown, max: number) => (typeof x === "string" ? x : "").slice(0, max)

export const isUuid = (x: unknown): x is string => typeof x === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(x)

/** Keeps only the known fields, at sane sizes. Unfinished questions are fine at this point. */
export function sanitize(raw: unknown): Round[] {
  const seen = new Set<string>()
  const id = (x: unknown) => {
    const wanted = str(x, 12).replace(/[^\w-]/g, "")
    const value = wanted && !seen.has(wanted) ? wanted : newId()
    seen.add(value)
    return value
  }
  let left = MAX_QUESTIONS
  return list(raw).slice(0, 20).map((r) => {
    const questions = list(r?.questions).slice(0, left).map((q): Question => ({
      id: id(q?.id),
      kind: q?.kind === "reverse" ? "reverse" : "sheep",
      text: str(q?.text, TEXT),
      ...(Array.isArray(q?.options)
        ? { options: q.options.slice(0, 10).map((o: any, i: number) => ({ id: "abcdefghij"[i], text: str(o?.text, SHORT) })) }
        : { forbidden: list(q?.forbidden).slice(0, 20).map((f) => str(f, SHORT)).filter((f) => clean(f)) }),
      ...(isUuid(q?.from) ? { from: q.from } : {}),
    }))
    left -= questions.length
    const m = Math.round(Number(r?.multiplier))
    return { id: id(r?.id), multiplier: m >= 1 ? Math.min(m, 100) : 1, ...(r?.bonus ? { bonus: true } : {}), questions }
  })
}

export type Problem = { question: number; code: "no_text" | "few_options" | "same_options" }

/** What still has to be fixed before opening. Questions are numbered as players will see them. */
export function problems(rounds: Round[]): Problem[] {
  return rounds
    .flatMap((r) => r.questions)
    .flatMap((q, i): Problem[] => {
      const at = (code: Problem["code"]) => [{ question: i + 1, code }]
      if (!clean(q.text)) return at("no_text")
      if (!q.options) return []
      const texts = q.options.map((o) => normalize(o.text)).filter(Boolean)
      if (texts.length < 2 || texts.length < q.options.length) return at("few_options")
      return new Set(texts).size < texts.length ? at("same_options") : []
    })
}

/**
 * Reads a pasted list such as:
 *   ROUND 2 — 2X
 *   6. Name a farm animal.
 *   7. (REVERSE SHEEP) Which is better?
 *   - Tea
 *   - Coffee
 */
export function parse(text: string): Round[] {
  const rounds: Round[] = []
  let q: Question | null = null
  for (const raw of text.split(/\r?\n/)) {
    const line = clean(raw.replace(/[*_`#]+/g, " "))
    if (!line) continue
    const bullet = /^\s*[-–—•*]\s*(.+)$/.exec(raw)
    const head = /^(?:round|rodada)\b.*?(\d+)\s*x\b/i.exec(line)
    if (head) {
      rounds.push({ id: newId(), multiplier: Number(head[1]), ...(/b[oô]nus/i.test(line) ? { bonus: true } : {}), questions: [] })
      q = null
    } else if (bullet && q) {
      const option = { id: "", text: clean(bullet[1]) }
      if (q.options) q.options.push(option)
      else q.options = [option]
    } else {
      if (!rounds.length) rounds.push({ id: newId(), multiplier: 1, questions: [] })
      const plain = line.replace(/^\d+\s*[.)]\s*/, "")
      const body = plain.replace(/^\(\s*(?:reverse(?:\s+sheep)?|rs)\s*\)\s*/i, "")
      q = { id: newId(), kind: body === plain ? "sheep" : "reverse", text: body }
      rounds[rounds.length - 1].questions.push(q)
    }
  }
  // A last round with a single question is the bonus question.
  const last = rounds[rounds.length - 1]
  if (rounds.length > 1 && last.questions.length === 1) last.bonus = true
  return sanitize(rounds)
}
