import { powerAllowed, POWER_UPS } from "../supabase/functions/_shared/engine"
import type { RoomView, SavedAnswer } from "../supabase/functions/_shared/handler"
import type { Api } from "./api"
import { ApiError } from "./api"

export type SaveState = "saved" | "saving" | "offline"

export interface Store {
  getItem(k: string): string | null
  setItem(k: string, v: string): void
}

// The test copy and the real game share one web address, so their storage is kept apart.
const PREFIX = import.meta.env?.VITE_TEST_COPY ? "test:" : ""

/** Storage can be blocked or full. The game then still works, just without drafts on the phone. */
export const safeStorage: Store = {
  getItem: (k) => {
    try {
      return localStorage.getItem(PREFIX + k)
    } catch {
      return null
    }
  },
  setItem: (k, v) => {
    try {
      localStorage.setItem(PREFIX + k, v)
    } catch {}
  },
}

const BLANK: SavedAnswer = { value: "", power: false, rev: 0 }

/**
 * One phone's copy of the room. Every change is kept on the phone first and then sent,
 * and is retried until the server has it, so losing signal or refreshing loses nothing.
 */
export class RoomStore {
  view: RoomView | null = null
  /** Why the room couldn't be shown, such as not_in_room. */
  error: string | null = null
  /** A message about something that was refused after the fact. */
  notice: string | null = null
  saveState: SaveState = "saved"

  private drafts: Record<string, SavedAnswer>
  private listeners = new Set<() => void>()
  private version = 0
  private started = 0
  private applied = 0
  private flushing: Promise<void> | null = null
  private timer: ReturnType<typeof setTimeout> | undefined
  private wake: (() => void) | null = null
  private closed = false
  readonly code: string
  private api: Api
  private storage: Store
  private retryMs: number

  constructor(code: string, api: Api, storage: Store = safeStorage, retryMs = 1500) {
    this.code = code
    this.api = api
    this.storage = storage
    this.retryMs = retryMs
    try {
      this.drafts = JSON.parse(storage.getItem(this.key) ?? "{}")
    } catch {
      this.drafts = {}
    }
  }

  private get key() {
    return `sheep:drafts:${this.code}`
  }
  subscribe = (cb: () => void) => {
    this.listeners.add(cb)
    return () => this.listeners.delete(cb)
  }
  getVersion = () => this.version
  private emit() {
    this.version++
    this.listeners.forEach((l) => l())
  }

  answer(q: string): SavedAnswer {
    return this.drafts[q] ?? this.view?.answers[q] ?? BLANK
  }
  get questions() {
    return this.view?.rounds?.flatMap((round) => round.questions.map((question) => ({ round, question }))) ?? []
  }
  get powerUpsLeft() {
    return POWER_UPS - this.questions.filter(({ question }) => this.answer(question.id).power).length
  }
  canPower(q: string) {
    return powerAllowed(this.view?.rounds ?? [], q)
  }
  get me() {
    return this.view?.players.find((p) => p.me)
  }

  /** Replies can arrive out of order: one that was asked for earlier never replaces a later one. */
  private async load(body: Record<string, unknown>) {
    const n = ++this.started
    const { view } = (await this.api.call({ code: this.code, ...body })) as { view: RoomView }
    if (n < this.applied) return
    this.applied = n
    this.view = view
    this.error = null
    for (const [q, d] of Object.entries(this.drafts)) {
      if (this.me?.submitted || (view.answers[q]?.rev ?? 0) >= d.rev) delete this.drafts[q]
    }
    this.persist()
    this.emit()
    if (Object.keys(this.drafts).length) void this.flush()
  }

  async refresh() {
    try {
      await this.load({ action: "state" })
    } catch (e) {
      const code = e instanceof ApiError ? e.code : "server_error"
      // With a room on screen, a failed refresh is not worth interrupting anyone for.
      if (this.view && !["room_not_found", "not_in_room", "removed"].includes(code)) return
      this.view = null
      this.error = code
      this.emit()
    }
  }
  /** Does something in the room and shows the result. */
  act(body: Record<string, unknown>) {
    return this.load(body)
  }
  /** Asks for something that doesn't change what's on screen. */
  request(body: Record<string, unknown>) {
    return this.api.call({ code: this.code, ...body })
  }

  set(q: string, change: Partial<Pick<SavedAnswer, "value" | "power">>) {
    const now = this.answer(q)
    if (change.power && !now.power && this.powerUpsLeft <= 0) return
    this.drafts[q] = { ...now, ...change, rev: Math.max(Date.now(), now.rev + 1) }
    this.notice = null
    this.saveState = "saving"
    this.persist()
    this.emit()
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.flush(), 500)
  }

  private persist() {
    this.storage.setItem(this.key, JSON.stringify(this.drafts))
  }

  /** Sends everything unsent. Resolves once the server has it all. */
  flush(): Promise<void> {
    clearTimeout(this.timer)
    this.wake?.()
    return (this.flushing ??= this.run().finally(() => (this.flushing = null)))
  }

  private async run() {
    while (!this.closed) {
      // A Power-Up being given back goes first, to free it for the question that needs it.
      const next = Object.entries(this.drafts).sort((a, b) => Number(a[1].power) - Number(b[1].power))[0]
      if (!next) break
      const [q, sent] = next
      try {
        await this.api.call({ action: "save", code: this.code, question: q, ...sent })
        if (this.view) this.view.answers[q] = sent
        if (this.drafts[q]?.rev === sent.rev) delete this.drafts[q]
        this.saveState = "saving"
      } catch (e) {
        const err = e instanceof ApiError ? e : new ApiError("server_error")
        if (err.temporary || err.code === "auth_failed" || err.code === "too_many_sign_ins") {
          this.saveState = "offline"
          this.emit()
          await new Promise<void>((resolve) => {
            const t = setTimeout(resolve, this.retryMs)
            this.wake = () => (clearTimeout(t), resolve())
          })
          this.wake = null
          continue
        }
        this.notice = err.code
        if (this.drafts[q]?.rev === sent.rev) {
          // Keep the words and only drop the refused Power-Up. Anything else can't be saved any more.
          if (sent.power && (err.code === "no_power_ups_left" || err.code === "power_not_allowed")) {
            this.drafts[q] = { ...sent, power: false, rev: sent.rev + 1 }
          } else delete this.drafts[q]
        }
      }
      this.persist()
      this.emit()
    }
    this.saveState = "saved"
    this.emit()
  }

  async submit() {
    this.notice = null
    // If the signal is gone this fails visibly instead of waiting without end.
    const saved = await Promise.race([this.flush().then(() => true), new Promise<false>((r) => setTimeout(() => r(false), 15_000))])
    if (!saved) throw new ApiError("network")
    if (this.notice) throw new ApiError(this.notice)
    await this.load({ action: "submit" })
  }

  close() {
    this.closed = true
    clearTimeout(this.timer)
    this.wake?.()
  }
}
