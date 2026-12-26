// What the server does with each request. It has no Supabase code, so the tests and
// the local version run exactly the same logic against a real Postgres.
import {
  clean, findQuestion, groupKey, MAX_ANSWER, MAX_NAME, MAX_PLAYERS, normalize, POWER_UPS, powerAllowed, ranking, scoreQuestion,
  type Answer, type JudgeAction, type Question, type Round, type Verdict,
} from "./engine.ts"
import { isUuid, problems, sanitize, template } from "./questions.ts"
import { gmJudge, gmStep, reopen, settleVote, startChallenge, startResults, type GmStep, type ResultsState, type Stage, type Vote } from "./results.ts"
import { sampleRounds } from "./sample.ts"

export interface Db {
  rpc(name: string, args: Record<string, unknown>): Promise<{ data: unknown; error: { message: string; code?: string } | null }>
  report(row: { room: string | null; user_id: string; message: string; details: unknown }): Promise<void>
}

export class GameError extends Error {}

export interface PlayerView {
  id: string
  name: string
  isGm: boolean
  submitted: boolean
  me: boolean
}
export interface SavedAnswer {
  value: string
  power: boolean
  rev: number
}
export interface GroupView {
  key: string
  label: string
  verdict: Verdict
  count: number
  mine: boolean
  /** The different ways people wrote it. */
  variants: { text: string; count: number }[]
  /** Who answered it: only once the points are final. */
  players: { id: string; points: number; power: boolean }[] | null
}
export interface ChallengeView {
  id: string
  by: string
  /** The change being voted on, in words: `a` is the answer it is about, `b` the other group. */
  op: JudgeAction["op"]
  a: string
  b?: string
  verdict?: Verdict
  yes: number
  no: number
  voters: number
  myVote: boolean | null
}
export interface Score {
  id: string
  total: number
  place: number
  gain: number
}
export interface ResultsView {
  question: Question
  number: number
  multiplier: number
  bonus: boolean
  stage: Stage
  /** null while the game master is judging, except for the game master. */
  groups: GroupView[] | null
  blanks: number
  blankPlayers: { id: string; points: number; power: boolean }[] | null
  challenge: ChallengeView | null
  last: { passed: boolean; yes: number; no: number } | null
  scores: Score[] | null
  /** Game master only. */
  canUndo: boolean
  scored: { id: string; number: number; text: string }[]
}
export interface FinalView {
  scores: Score[]
  questions: { id: string; text: string; kind: Question["kind"]; multiplier: number; answers: { player: string; text: string; power: boolean; points: number }[] }[]
}
export interface RoomView {
  code: string
  phase: "lobby" | "open" | "results" | "finished"
  players: PlayerView[]
  /** Game master only: people who can be let back in. */
  removed: PlayerView[]
  questionCount: number
  /** null until the questions are open. */
  rounds: Round[] | null
  answers: Record<string, SavedAnswer>
  /** Game master only, while the questions can still be edited. */
  draft: { rounds: Round[]; version: number } | null
  /** The game master can still go back to editing. */
  canUnopen: boolean
  results: ResultsView | null
  final: FinalView | null
}
export interface PastGame {
  code: string
  phase: RoomView["phase"]
  at: string
  me: string
  summary: { name: string; total: number; place: number }[] | null
}

export interface Suggestion {
  id: string
  /** Empty when the person left no name. */
  author: string
  question: Question
  /** Already part of a game that was opened. */
  used: boolean
}

export interface Stats {
  online: number
  people: number
  people7: number
  people30: number
  games: number
  finished: number
  suggestions: number
  /** The last 12 weeks, oldest first. Each starts on a Monday, as YYYY-MM-DD. */
  weeks: { start: string; people: number }[]
  recent: { at: string; phase: RoomView["phase"]; players: number }[]
}

export interface Config {
  /** Set by the owner as a secret. Without it the dashboard stays off. */
  dashboardPassword?: string
}

export interface Result {
  body: unknown
  /** Room whose other phones should refresh. */
  changed?: string
}

/** Per person per day, so nobody can flood the list. */
const MAX_SUGGESTIONS = 50

// No vowels, so codes never spell a word, and no letters that look alike.
const LETTERS = "BCDFGHJKMNPQRSTVWXZ"
const newCode = () => Array.from(crypto.getRandomValues(new Uint32Array(5)), (n) => LETTERS[n % LETTERS.length]).join("")

async function rpc<T>(db: Db, name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(name, args)
  if (!error) return data as T
  const known = /^game:(\w+)$/.exec(error.message)
  if (known) throw new GameError(known[1])
  throw Object.assign(new Error(`${name}: ${error.message}`), { code: error.code })
}

interface Snapshot {
  code: string
  phase: RoomView["phase"]
  rounds: Round[]
  version: number
  results: ResultsState | null
  players: (PlayerView & { removed: boolean })[]
  answers: Record<string, SavedAnswer>
  started: boolean
  everyone: { player: string; question: string; value: string; power: boolean }[] | null
  votes: Vote[] | null
}

async function snapshot(db: Db, code: string, user: string): Promise<Snapshot> {
  const s = await rpc<Snapshot | null>(db, "room_snapshot", { p_code: code, p_user: user })
  if (!s) throw new GameError("room_not_found")
  const me = s.players.find((p) => p.me)
  if (!me) throw new GameError("not_in_room")
  if (me.removed) throw new GameError("removed")
  return s
}

const active = (s: Snapshot) => s.players.filter((p) => !p.removed)
const isGm = (s: Snapshot) => s.players.some((p) => p.me && p.isGm)
const roundOf = (s: Snapshot, id: string) => s.rounds.find((r) => r.questions.some((q) => q.id === id))!

/** One entry per active player, blank when they didn't answer. */
function answersTo(s: Snapshot, question: string): Answer[] {
  const given = new Map(s.everyone!.filter((a) => a.question === question).map((a) => [a.player, a]))
  return active(s).map((p) => ({ playerId: p.id, value: given.get(p.id)?.value ?? "", power: given.get(p.id)?.power ?? false }))
}

const scoreOf = (s: Snapshot, q: Question) => scoreQuestion(q, roundOf(s, q.id).multiplier, answersTo(s, q.id), s.results!.questions[q.id]?.judging)
const isScored = (s: Snapshot, q: Question) => s.results!.questions[q.id]?.stage === "final"
const questionsOf = (s: Snapshot) => s.rounds.flatMap((r) => r.questions)

function scoreboard(s: Snapshot, current?: string): Score[] {
  const totals: Record<string, number> = Object.fromEntries(active(s).map((p) => [p.id, 0]))
  let gain: Record<string, number> = {}
  for (const q of questionsOf(s).filter((x) => isScored(s, x))) {
    const { points } = scoreOf(s, q)
    for (const id in points) totals[id] += points[id]
    if (q.id === current) gain = points
  }
  return ranking(totals).map((r) => ({ id: r.playerId, total: r.total, place: r.place, gain: gain[r.playerId] ?? 0 }))
}

const answerText = (q: Question, value: string) => (q.options ? q.options.find((o) => o.id === value)?.text ?? "" : clean(value))

function publicQuestion(q: Question): Question {
  return { id: q.id, kind: q.kind, text: q.text, ...(q.options ? { options: q.options } : {}) }
}

function resultsView(s: Snapshot): ResultsView {
  const me = s.players.find((p) => p.me)!
  const { current, questions } = s.results!
  const state = questions[current]
  const all = questionsOf(s)
  const q = all.find((x) => x.id === current)!
  const round = roundOf(s, current)
  const answers = answersTo(s, current)
  const score = scoreOf(s, q)
  const final = state.stage === "final"
  const person = (id: string) => ({ id, points: score.points[id], power: answers.find((a) => a.playerId === id)!.power })
  const groups = score.groups.map((g): GroupView => {
    const counts = new Map<string, number>()
    for (const a of answers) if (g.players.includes(a.playerId)) counts.set(clean(a.value), (counts.get(clean(a.value)) ?? 0) + 1)
    const variants = [...counts].map(([text, count]) => ({ text, count })).sort((a, b) => b.count - a.count || a.text.localeCompare(b.text))
    return {
      key: g.key,
      label: answerText(q, variants[0].text),
      verdict: g.verdict,
      count: g.players.length,
      mine: g.players.includes(me.id),
      variants: q.options ? [] : variants,
      players: final ? g.players.map(person) : null,
    }
  })
  // The order must not hint at who wrote what: biggest first, then alphabetical.
  groups.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))

  const label = (key: string) => groups.find((g) => g.key === key)?.label ?? ""
  const c = state.challenge
  const votes = c ? s.votes!.filter((v) => v.challenge === c.id && active(s).some((p) => p.id === v.player)) : []
  return {
    question: publicQuestion(q),
    number: all.indexOf(q) + 1,
    multiplier: round.multiplier,
    bonus: Boolean(round.bonus),
    stage: state.stage,
    groups: state.stage === "judging" && !me.isGm ? null : groups,
    blanks: score.blanks.length,
    blankPlayers: final ? score.blanks.map(person) : null,
    challenge: c
      ? {
          id: c.id,
          by: s.players.find((p) => p.id === c.by)?.name ?? "",
          op: c.action.op,
          a: c.action.op === "merge" ? label(c.action.from) : c.action.op === "split" ? c.action.value : label(c.action.group),
          ...(c.action.op === "merge" ? { b: label(c.action.into) } : {}),
          ...(c.action.op === "split" ? { b: label(groupKey(q, c.action.value, state.judging)) } : {}),
          ...(c.action.op === "verdict" ? { verdict: c.action.verdict } : {}),
          yes: votes.filter((v) => v.yes).length,
          no: votes.filter((v) => !v.yes).length,
          voters: active(s).length,
          myVote: votes.find((v) => v.player === me.id)?.yes ?? null,
        }
      : null,
    last: state.last ?? null,
    scores: final ? scoreboard(s, current) : null,
    canUndo: me.isGm && state.stage === "judging" && state.history.length > 0,
    scored: me.isGm ? all.map((x, i) => ({ id: x.id, number: i + 1, text: x.text })).filter((x) => questions[x.id]?.stage === "final") : [],
  }
}

function finalView(s: Snapshot): FinalView {
  return {
    scores: scoreboard(s),
    questions: s.rounds.flatMap((r) =>
      r.questions.map((q) => {
        const { points } = scoreOf(s, q)
        return {
          id: q.id, text: q.text, kind: q.kind, multiplier: r.multiplier,
          answers: answersTo(s, q.id).map((a) => ({ player: a.playerId, text: answerText(q, a.value), power: a.power, points: points[a.playerId] })),
        }
      }),
    ),
  }
}

async function view(db: Db, code: string, user: string): Promise<RoomView> {
  const s = await snapshot(db, code, user)
  const gm = isGm(s)
  const plain = ({ id, name, isGm, submitted, me }: PlayerView): PlayerView => ({ id, name, isGm, submitted, me })
  return {
    code: s.code,
    phase: s.phase,
    players: active(s).map(plain),
    removed: gm ? s.players.filter((p) => p.removed).map(plain) : [],
    questionCount: questionsOf(s).length,
    rounds: s.phase === "lobby" ? null : s.rounds.map((r) => ({ ...r, questions: r.questions.map(publicQuestion) })),
    answers: s.answers,
    draft: gm && s.phase === "lobby" ? { rounds: s.rounds, version: s.version } : null,
    canUnopen: gm && s.phase === "open" && !s.started,
    results: s.phase === "results" ? resultsView(s) : null,
    final: s.phase === "finished" ? finalView(s) : null,
  }
}

/**
 * Changes the results. If someone else changed them at the same moment, it looks again
 * and decides from the new situation. `next` returns null when there is nothing to do.
 */
async function changeResults(db: Db, code: string, user: string, next: (s: Snapshot) => ResultsState | "finished" | null) {
  for (let attempt = 0; attempt < 10; attempt++) {
    const s = await snapshot(db, code, user)
    const r = next(s)
    if (!r) return
    const finished = r === "finished"
    const name = (id: string) => s.players.find((p) => p.id === id)!.name
    const ok = await rpc<boolean>(db, "commit_results", {
      p_code: code,
      p_version: s.version,
      p_phase: finished ? "finished" : "results",
      p_results: finished ? s.results : r,
      p_summary: finished ? scoreboard(s).map((x) => ({ name: name(x.id), total: x.total, place: x.place })) : null,
    })
    if (ok) return
    await new Promise((resolve) => setTimeout(resolve, 20 + Math.random() * 80 * (attempt + 1)))
  }
  throw new Error("results kept changing")
}

const mustBeGm = (s: Snapshot) => {
  if (!isGm(s)) throw new GameError("not_game_master")
}
const settle = (s: Snapshot, close = false) => {
  if (s.phase !== "results") return null
  const q = findQuestion(s.rounds, s.results!.current)!
  return settleVote(s.results!, q, answersTo(s, q.id), s.votes!, active(s).map((p) => p.id), close)
}

function readName(raw: unknown): { name: string; key: string } {
  const name = clean(String(raw ?? ""))
  if (!name) throw new GameError("name_missing")
  if ([...name].length > MAX_NAME) throw new GameError("name_too_long")
  return { name, key: normalize(name) }
}

/** Pasting or phone keyboards can add spaces, line breaks or another form of the same accent. Nobody can see those. */
const tidyPassword = (x: unknown) => (typeof x === "string" ? x.normalize("NFC").trim() : "")

async function samePassword(given: unknown, real: string) {
  const hash = async (x: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(x)))
  const [a, b] = await Promise.all([hash(tidyPassword(given)), hash(tidyPassword(real))])
  return a.reduce((diff, x, i) => diff | (x ^ b[i]), 0) === 0
}

export async function handle(db: Db, user: string, body: any, config: Config = {}): Promise<Result> {
  if (typeof body !== "object" || body === null) throw new GameError("bad_request")

  if (body.action === "stats") {
    if (!tidyPassword(config.dashboardPassword)) throw new GameError("dashboard_off")
    if (!(await samePassword(body.password, config.dashboardPassword!))) {
      await new Promise((r) => setTimeout(r, 1000)) // slows down guessing
      throw new GameError("wrong_password")
    }
    return { body: { stats: await rpc<Stats>(db, "dashboard_stats", { p_tz: String(body.tz ?? "UTC") }) } }
  }

  if (body.action === "report") {
    const message = clean(String(body.message ?? "")).slice(0, 1000)
    if (!message) throw new GameError("bad_request")
    const details = JSON.stringify(body.details ?? {})
    await db.report({
      room: typeof body.code === "string" ? body.code.slice(0, 5) : null,
      user_id: user,
      message,
      details: details.length <= 5000 ? JSON.parse(details) : { tooLong: true },
    })
    return { body: { ok: true } }
  }

  if (body.action === "create") {
    const { name, key } = readName(body.name)
    const lang = body.lang === "en" ? "en" : "pt"
    for (let attempt = 0; ; attempt++) {
      const code = newCode()
      try {
        await rpc(db, "create_room", { p_code: code, p_user: user, p_name: name, p_name_key: key, p_lang: lang, p_rounds: body.sample === true ? sampleRounds(lang) : template() })
        return { body: { view: await view(db, code, user) } }
      } catch (e) {
        if ((e as { code?: string }).code !== "23505" || attempt >= 5) throw e // 23505: code already in use
      }
    }
  }

  if (body.action === "games") return { body: { games: await rpc<PastGame[]>(db, "list_games", { p_user: user }) } }

  const mySuggestions = async (): Promise<Result> => ({
    body: { suggestions: await rpc<Suggestion[]>(db, "list_suggestions", { p_user: user, p_mine: true }) },
  })
  if (body.action === "mySuggestions") return mySuggestions()
  if (body.action === "suggest") {
    if (!isUuid(body.id)) throw new GameError("bad_request")
    const rounds = sanitize([{ multiplier: 1, questions: [body.question] }])
    if (problems(rounds).length) throw new GameError("suggestion_unfinished")
    const { from: _, ...question } = rounds[0].questions[0]
    const author = clean(String(body.author ?? ""))
    if ([...author].length > MAX_NAME) throw new GameError("name_too_long")
    await rpc(db, "add_suggestion", { p_id: body.id, p_user: user, p_author: author, p_question: question, p_max: MAX_SUGGESTIONS })
    return mySuggestions()
  }
  if (body.action === "unsuggest") {
    if (!isUuid(body.id)) throw new GameError("bad_request")
    await rpc(db, "delete_suggestion", { p_id: body.id, p_user: user })
    return mySuggestions()
  }

  const code = String(body.code ?? "").toUpperCase()
  if (!/^[A-Z]{5}$/.test(code)) throw new GameError("room_not_found")

  const refreshed = async (changed = true): Promise<Result> => ({ body: { view: await view(db, code, user) }, ...(changed ? { changed: code } : {}) })
  const player = () => {
    if (!/^[0-9a-f-]{36}$/.test(String(body.player))) throw new GameError("bad_request")
    return body.player as string
  }
  // Phones say which question and stage they were looking at, so a double tap or an old screen can't skip a step.
  const upToDate = (s: Snapshot) => s.phase === "results" && s.results!.current === body.question && s.results!.questions[s.results!.current].stage === body.stage

  switch (body.action) {
    case "state": {
      // Only for the dashboard's "online now", so it must never get in the way of a game.
      const seen = rpc(db, "touch_player", { p_code: code, p_user: user }).catch((e) => console.error(e))
      const v = await view(db, code, user)
      await seen
      return { body: { view: v } }
    }
    case "join": {
      const { name, key } = readName(body.name)
      await rpc(db, "join_room", { p_code: code, p_user: user, p_name: name, p_name_key: key, p_max: MAX_PLAYERS })
      return { body: { view: await view(db, code, user) }, changed: code }
    }
    case "suggestions": {
      mustBeGm(await snapshot(db, code, user))
      return { body: { suggestions: await rpc<Suggestion[]>(db, "list_suggestions", { p_user: user, p_mine: false }) } }
    }
    case "edit": {
      const version = await rpc<number>(db, "edit_questions", { p_code: code, p_user: user, p_version: body.version, p_rounds: sanitize(body.rounds) })
      return { body: { version } }
    }
    case "open": {
      const s = await snapshot(db, code, user)
      mustBeGm(s)
      if (s.phase !== "lobby") return refreshed(false)
      const rounds = s.rounds.filter((r) => r.questions.length)
      if (!rounds.length) throw new GameError("no_questions")
      if (problems(rounds).length) throw new GameError("questions_unfinished")
      await rpc(db, "open_room", { p_code: code, p_user: user, p_version: s.version, p_rounds: rounds })
      return refreshed()
    }
    case "unopen":
      await rpc(db, "unopen_room", { p_code: code, p_user: user })
      return refreshed()
    case "manage":
      await rpc(db, "manage_player", { p_code: code, p_user: user, p_player: player(), p_what: String(body.what), p_max: MAX_PLAYERS })
      await changeResults(db, code, user, (s) => settle(s)) // someone leaving can decide an open vote
      return refreshed()
    case "link": {
      const token = crypto.randomUUID().replaceAll("-", "")
      await rpc(db, "make_claim", { p_code: code, p_user: user, p_player: player(), p_token: token })
      return { body: { token } }
    }
    case "claim":
      await rpc(db, "claim_player", { p_code: code, p_user: user, p_token: String(body.token) })
      return refreshed()

    case "start":
      await changeResults(db, code, user, (s) => {
        mustBeGm(s)
        if (s.phase !== "open") return null
        // The game master plays too, so they can't see any answers before sending their own.
        if (!s.players.find((p) => p.me)!.submitted) throw new GameError("submit_first")
        return startResults(s.rounds)
      })
      return refreshed()
    case "step":
      await changeResults(db, code, user, (s) => {
        mustBeGm(s)
        return upToDate(s) ? gmStep(s.results!, s.rounds, body.step as GmStep) : null
      })
      return refreshed()
    case "judge":
      await changeResults(db, code, user, (s) => {
        mustBeGm(s)
        return upToDate(s) ? gmJudge(s.results!, findQuestion(s.rounds, body.question)!, answersTo(s, body.question), body.change) : null
      })
      return refreshed(false)
    case "reopen":
      await changeResults(db, code, user, (s) => {
        mustBeGm(s)
        return s.phase === "results" || s.phase === "finished" ? reopen(s.results!, String(body.question)) : null
      })
      return refreshed()
    case "challenge": {
      const id = crypto.randomUUID()
      let started = false
      await changeResults(db, code, user, (s) => {
        started = false
        if (!upToDate(s)) return null
        const by = s.players.find((p) => p.me)!.id
        const next = startChallenge(s.results!, findQuestion(s.rounds, body.question)!, answersTo(s, body.question), { id, by, action: body.change })
        started = Boolean(next)
        return next
      })
      if (!started) throw new GameError("challenge_refused")
      await rpc(db, "cast_vote", { p_code: code, p_user: user, p_challenge: id, p_yes: true })
      await changeResults(db, code, user, (s) => settle(s))
      return refreshed()
    }
    case "vote": {
      const s = await snapshot(db, code, user)
      const open = s.results?.questions[s.results.current].challenge
      if (s.phase === "results" && open && open.id === body.challenge) {
        await rpc(db, "cast_vote", { p_code: code, p_user: user, p_challenge: open.id, p_yes: body.yes === true })
        await changeResults(db, code, user, (x) => settle(x))
      }
      return refreshed()
    }
    case "closeVote":
      await changeResults(db, code, user, (s) => {
        mustBeGm(s)
        return s.results?.questions[s.results.current].challenge?.id === body.challenge ? settle(s, true) : null
      })
      return refreshed()
    case "save": {
      const { rounds, phase } = await snapshot(db, code, user)
      if (phase !== "open") throw new GameError("not_open")
      const q = findQuestion(rounds, String(body.question))
      if (!q || typeof body.value !== "string" || typeof body.power !== "boolean" || !Number.isSafeInteger(body.rev) || body.rev < 1) {
        throw new GameError("bad_request")
      }
      const value = clean(body.value)
      if ([...value].length > MAX_ANSWER) throw new GameError("answer_too_long")
      if (q.options && value && !q.options.some((o) => o.id === value)) throw new GameError("bad_request")
      if (body.power && !powerAllowed(rounds, q.id)) throw new GameError("power_not_allowed")
      await rpc(db, "save_answer", {
        p_code: code, p_user: user, p_question: q.id, p_value: value, p_power: body.power, p_rev: body.rev, p_max_power: POWER_UPS,
      })
      return { body: { ok: true } }
    }
    case "submit":
      await rpc(db, "submit_answers", { p_code: code, p_user: user })
      return { body: { view: await view(db, code, user) }, changed: code }
    default:
      throw new GameError("bad_request")
  }
}
