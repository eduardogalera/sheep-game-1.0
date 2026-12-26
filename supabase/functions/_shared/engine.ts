// The rules of Sheep. Pure code with no database or screen, used by the server and the tests.
// docs/RULES.md is the source of truth: change a rule there first.

export const POWER_UPS = 5
export const MAX_PLAYERS = 20
export const MAX_ANSWER = 80
export const MAX_NAME = 20

export type Kind = "sheep" | "reverse"

export interface Question {
  id: string
  kind: Kind
  text: string
  /** Multiple choice when present. A choice is stored by its option id, never by its text. */
  options?: { id: string; text: string }[]
  /** Open questions: answers the question rules out, such as "except cheese". */
  forbidden?: string[]
  /** The suggestion it was picked from. Players never receive this. */
  from?: string
}

export interface Round {
  id: string
  multiplier: number
  bonus?: boolean
  questions: Question[]
}

export interface Answer {
  playerId: string
  value: string
  power: boolean
}

/** What the game master and the votes decided about one question. */
export interface Judging {
  /** Answers moved to another group: "v:" + the words -> group key. Uses the words, not the player, so judging stays anonymous. */
  moved?: Record<string, string>
  /** Verdicts that replace the automatic one: group key -> verdict. */
  verdicts?: Record<string, Verdict>
}

export type Verdict = "ok" | "wrong" | "forbidden"

export interface Group {
  key: string
  verdict: Verdict
  players: string[]
}

export interface QuestionScore {
  groups: Group[]
  blanks: string[]
  points: Record<string, number>
}

/** Removes invisible characters and extra spaces. An answer that ends up empty is blank. */
export function clean(text: string): string {
  const t = text.normalize("NFC").replace(/[\p{Cc}\p{Zs}\s]+/gu, " ").trim()
  return /[^\p{Cf}\p{Zs}\p{M}]/u.test(t) ? t : ""
}

/** Answers with the same key match: capitals, accents and punctuation don't count. */
export function normalize(text: string): string {
  const base = clean(text).normalize("NFKD").toLowerCase()
  const plain = base
    .replace(/[^\p{L}\p{N}\s]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
  // An answer made only of symbols, such as an emoji, still counts as an answer.
  return plain || base
}

/** No Power-Ups in the opening round or on the bonus question. */
export function powerAllowed(rounds: Round[], questionId: string): boolean {
  const i = rounds.findIndex((r) => r.questions.some((q) => q.id === questionId))
  return i > 0 && !rounds[i].bonus
}

export function findQuestion(rounds: Round[], id: string): Question | undefined {
  return rounds.flatMap((r) => r.questions).find((q) => q.id === id)
}

export function uniqueBonus(uniqueAnswers: number): number {
  return [0, 15, 10, 6, 3][uniqueAnswers] ?? 1
}

export function autoKey(q: Question, value: string): string {
  return (q.options ? "o:" : "t:") + (q.options ? value : normalize(value))
}

/** Which group an answer belongs to. */
export function groupKey(q: Question, value: string, judging: Judging): string {
  return judging.moved?.["v:" + clean(value)] ?? autoKey(q, value)
}

/** One change to the judging, made by the game master or by a successful challenge. */
export type JudgeAction =
  | { op: "merge"; from: string; into: string }
  | { op: "split"; value: string }
  | { op: "verdict"; group: string; verdict: Verdict }

/** Returns the new judging, or null when the change makes no sense for this question. */
export function judge(q: Question, answers: Answer[], judging: Judging, a: JudgeAction): Judging | null {
  const { groups } = scoreQuestion(q, 1, answers, judging)
  const group = (key: unknown) => groups.find((g) => g.key === key)
  const values = answers.map((x) => clean(x.value)).filter(Boolean)
  if (a?.op === "merge") {
    if (q.options || a.from === a.into || !group(a.from) || !group(a.into)) return null
    const moved = { ...judging.moved }
    for (const v of values) if (groupKey(q, v, judging) === a.from) moved["v:" + v] = a.into
    return { ...judging, moved }
  }
  if (a?.op === "split") {
    if (q.options || !values.includes(a.value)) return null
    const key = groupKey(q, a.value, judging)
    if (!values.some((v) => v !== a.value && groupKey(q, v, judging) === key)) return null
    return { ...judging, moved: { ...judging.moved, ["v:" + a.value]: "s:" + a.value } }
  }
  if (a?.op === "verdict") {
    const g = group(a.group)
    const allowed: Verdict[] = q.kind === "reverse" ? ["ok", "wrong", "forbidden"] : q.options ? [] : ["ok", "forbidden"]
    if (!g || !allowed.includes(a.verdict) || g.verdict === a.verdict) return null
    return { ...judging, verdicts: { ...judging.verdicts, [a.group]: a.verdict } }
  }
  return null
}

/**
 * Scores one question. `answers` needs one entry per player in the game; players
 * who didn't answer have an empty value.
 */
export function scoreQuestion(q: Question, multiplier: number, answers: Answer[], judging: Judging = {}): QuestionScore {
  const forbidden = new Set((q.options ? [] : q.forbidden ?? []).map((f) => autoKey(q, f)))
  const byKey = new Map<string, Group>()
  const blanks: string[] = []
  for (const a of answers) {
    if (!clean(a.value)) {
      blanks.push(a.playerId)
      continue
    }
    const key = groupKey(q, a.value, judging)
    let g = byKey.get(key)
    if (!g) {
      const own = key.startsWith("s:") ? autoKey(q, key.slice(2)) : key // an answer split off on its own
      g = { key, verdict: judging.verdicts?.[key] ?? (forbidden.has(own) ? "forbidden" : "ok"), players: [] }
      byKey.set(key, g)
    }
    g.players.push(a.playerId)
  }
  const groups = [...byKey.values()].sort((a, b) => b.players.length - a.players.length || a.key.localeCompare(b.key))

  const base = new Map<string, number>()
  if (q.kind === "sheep") {
    for (const g of groups) {
      // There are no wrong answers in Sheep, only forbidden ones.
      const pts = g.verdict !== "forbidden" && g.players.length > 1 ? g.players.length : 0
      for (const p of g.players) base.set(p, pts)
    }
    for (const p of blanks) base.set(p, 0)
  } else {
    const correct = groups.filter((g) => g.verdict === "ok")
    const largest = Math.max(0, ...correct.map((g) => g.players.length).filter((n) => n > 1))
    const bonus = uniqueBonus(correct.filter((g) => g.players.length === 1).length)
    const penalty = -(largest + 2)
    for (const g of groups) {
      const pts = g.verdict !== "ok" ? penalty : g.players.length === 1 ? bonus : -g.players.length
      for (const p of g.players) base.set(p, pts)
    }
    for (const p of blanks) base.set(p, penalty)
  }

  const points: Record<string, number> = {}
  for (const a of answers) points[a.playerId] = base.get(a.playerId)! * (multiplier + (a.power ? 1 : 0))
  return { groups, blanks, points }
}

/** Highest total first. Equal totals share the same place. */
export function ranking(totals: Record<string, number>): { playerId: string; total: number; place: number }[] {
  const rows = Object.entries(totals).sort((a, b) => b[1] - a[1])
  return rows.map(([playerId, total]) => ({ playerId, total, place: rows.findIndex((r) => r[1] === total) + 1 }))
}
