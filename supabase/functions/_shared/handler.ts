// What the server does with each request. It has no Supabase code, so the tests and
// the local version run exactly the same logic against a real Postgres.
import { clean, findQuestion, MAX_ANSWER, MAX_NAME, MAX_PLAYERS, normalize, POWER_UPS, powerAllowed, type Round } from "./engine.ts"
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
export interface RoomView {
  code: string
  phase: "lobby" | "open" | "results" | "finished"
  players: PlayerView[]
  questionCount: number
  /** null until the questions are open. */
  rounds: Round[] | null
  answers: Record<string, SavedAnswer>
}

export interface Result {
  body: unknown
  /** Room whose other phones should refresh. */
  changed?: string
}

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

type Snapshot = Omit<RoomView, "questionCount" | "rounds"> & { rounds: Round[] }

async function snapshot(db: Db, code: string, user: string): Promise<Snapshot> {
  const s = await rpc<Snapshot | null>(db, "room_snapshot", { p_code: code, p_user: user })
  if (!s) throw new GameError("room_not_found")
  if (!s.players.some((p) => p.me)) throw new GameError("not_in_room")
  return s
}

async function view(db: Db, code: string, user: string): Promise<RoomView> {
  const s = await snapshot(db, code, user)
  return {
    code: s.code,
    phase: s.phase,
    players: s.players,
    questionCount: s.rounds.reduce((n, r) => n + r.questions.length, 0),
    rounds:
      s.phase === "lobby"
        ? null
        : s.rounds.map((r) => ({ ...r, questions: r.questions.map((q) => ({ id: q.id, kind: q.kind, text: q.text, options: q.options })) })),
    answers: s.answers,
  }
}

function readName(raw: unknown): { name: string; key: string } {
  const name = clean(String(raw ?? ""))
  if (!name) throw new GameError("name_missing")
  if ([...name].length > MAX_NAME) throw new GameError("name_too_long")
  return { name, key: normalize(name) }
}

export async function handle(db: Db, user: string, body: any): Promise<Result> {
  if (typeof body !== "object" || body === null) throw new GameError("bad_request")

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
        await rpc(db, "create_room", { p_code: code, p_user: user, p_name: name, p_name_key: key, p_lang: lang, p_rounds: sampleRounds(lang) })
        return { body: { view: await view(db, code, user) } }
      } catch (e) {
        if ((e as { code?: string }).code !== "23505" || attempt >= 5) throw e // 23505: code already in use
      }
    }
  }

  const code = String(body.code ?? "").toUpperCase()
  if (!/^[A-Z]{5}$/.test(code)) throw new GameError("room_not_found")

  switch (body.action) {
    case "state":
      return { body: { view: await view(db, code, user) } }
    case "join": {
      const { name, key } = readName(body.name)
      await rpc(db, "join_room", { p_code: code, p_user: user, p_name: name, p_name_key: key, p_max: MAX_PLAYERS })
      return { body: { view: await view(db, code, user) }, changed: code }
    }
    case "open":
      await rpc(db, "open_room", { p_code: code, p_user: user })
      return { body: { view: await view(db, code, user) }, changed: code }
    case "save": {
      const { rounds } = await snapshot(db, code, user)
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
