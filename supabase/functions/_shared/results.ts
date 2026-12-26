// The results part of the game: judging, challenges and moving from question to question.
// Pure code. Scores are never stored here; they are always worked out from the answers.
import { judge, type Answer, type JudgeAction, type Judging, type Question, type Round } from "./engine.ts"

/** judging: only the game master sees the groups. shown: everyone does, and can challenge. final: points are given. */
export type Stage = "judging" | "shown" | "final"

export interface Challenge {
  id: string
  by: string
  action: JudgeAction
}
export interface QuestionState {
  stage: Stage
  judging: Judging
  history: Judging[]
  challenge?: Challenge
  /** How the last challenge ended, to tell everyone. */
  last?: { passed: boolean; yes: number; no: number }
}
export interface ResultsState {
  current: string
  questions: Record<string, QuestionState>
}
export interface Vote {
  challenge: string
  player: string
  yes: boolean
}

export type GmStep = "show" | "back" | "undo" | "score" | "next"

/** A multiple-choice Sheep question has nothing to judge, so it is shown right away. */
const fresh = (q: Question): QuestionState => ({ stage: q.options && q.kind === "sheep" ? "shown" : "judging", judging: {}, history: [] })

const flat = (rounds: Round[]) => rounds.flatMap((r) => r.questions)

export function startResults(rounds: Round[]): ResultsState {
  const first = flat(rounds)[0]
  return { current: first.id, questions: { [first.id]: fresh(first) } }
}

const update = (s: ResultsState, change: Partial<QuestionState>): ResultsState => ({
  ...s,
  questions: { ...s.questions, [s.current]: { ...s.questions[s.current], ...change } },
})

const change = (q: QuestionState, judging: Judging) => ({ judging, history: [...q.history, q.judging].slice(-50) })

/** Returns the new state, "finished" after the last question, or null when the step doesn't apply. */
export function gmStep(s: ResultsState, rounds: Round[], step: GmStep): ResultsState | "finished" | null {
  const q = s.questions[s.current]
  if (step === "show" && q.stage === "judging") return update(s, { stage: "shown", last: undefined })
  if (step === "back" && q.stage === "shown") return update(s, { stage: "judging", challenge: undefined })
  if (step === "undo" && q.stage === "judging" && q.history.length) return update(s, { judging: q.history.at(-1)!, history: q.history.slice(0, -1) })
  if (step === "score" && q.stage === "shown" && !q.challenge) return update(s, { stage: "final" })
  if (step === "next" && q.stage === "final") {
    const next = flat(rounds).find((x) => s.questions[x.id]?.stage !== "final")
    if (!next) return "finished"
    return { current: next.id, questions: { ...s.questions, [next.id]: s.questions[next.id] ?? fresh(next) } }
  }
  return null
}

export function gmJudge(s: ResultsState, question: Question, answers: Answer[], action: JudgeAction): ResultsState | null {
  const q = s.questions[s.current]
  const judging = q.stage === "judging" ? judge(question, answers, q.judging, action) : null
  return judging && update(s, change(q, judging))
}

/** Goes back to a question that already has points. The points are recalculated afterwards. */
export function reopen(s: ResultsState, question: string): ResultsState | null {
  if (s.questions[question]?.stage !== "final") return null
  const back = { ...s, current: question }
  return update(back, { stage: "judging", last: undefined })
}

export function startChallenge(s: ResultsState, question: Question, answers: Answer[], challenge: Challenge): ResultsState | null {
  const q = s.questions[s.current]
  if (q.stage !== "shown" || q.challenge || !judge(question, answers, q.judging, challenge.action)) return null
  return update(s, { challenge, last: undefined })
}

/** Ends the vote once nobody left could change the result, or when the game master closes it. A tie changes nothing. */
export function settleVote(s: ResultsState, question: Question, answers: Answer[], votes: Vote[], voters: string[], close = false): ResultsState | null {
  const q = s.questions[s.current]
  if (!q.challenge) return null
  const cast = votes.filter((v) => v.challenge === q.challenge!.id && voters.includes(v.player))
  const yes = cast.filter((v) => v.yes).length
  const no = cast.length - yes
  const left = voters.length - cast.length
  if (!close && yes <= no + left && no < yes + left) return null
  const judging = yes > no ? judge(question, answers, q.judging, q.challenge.action) : null
  return update(s, { ...(judging ? change(q, judging) : {}), challenge: undefined, last: { passed: Boolean(judging), yes, no } })
}
