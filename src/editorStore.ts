import type { Round } from "../supabase/functions/_shared/engine"
import { ApiError, type Api } from "./api"
import type { SaveState, Store } from "./roomStore"
import { safeStorage } from "./roomStore"

interface Draft {
  rounds: Round[]
  version: number
}

/** The question list being written. Like answers, it is kept on the phone until the server has it. */
export class EditorStore {
  rounds: Round[]
  saveState: SaveState = "saved"
  notice: string | null = null
  private version: number
  private dirty = false
  /** Sent, but no reply came. It may have arrived, so exactly this is sent again before anything newer. */
  private unconfirmed: Round[] | null = null
  private count = 0
  private listeners = new Set<() => void>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private saving: Promise<void> | null = null
  private wake: (() => void) | null = null
  private closed = false
  private code: string
  private api: Api
  private storage: Store
  private retryMs: number

  constructor(code: string, server: Draft, api: Api, storage: Store = safeStorage, retryMs = 2000) {
    this.code = code
    this.api = api
    this.storage = storage
    this.retryMs = retryMs
    this.rounds = server.rounds
    this.version = server.version
    try {
      const kept: (Draft & { unconfirmed: Round[] | null }) | null = JSON.parse(storage.getItem(this.key) || "null")
      if (kept) {
        this.rounds = kept.rounds
        this.version = kept.version
        this.unconfirmed = kept.unconfirmed
        this.dirty = true
        void this.flush()
      }
    } catch {}
  }
  private get key() {
    return `sheep:editor:${this.code}`
  }
  subscribe = (cb: () => void) => {
    this.listeners.add(cb)
    return () => this.listeners.delete(cb)
  }
  getVersion = () => this.count
  private emit() {
    this.count++
    this.listeners.forEach((l) => l())
  }

  set(rounds: Round[]) {
    this.rounds = rounds
    this.dirty = true
    this.notice = null
    this.saveState = "saving"
    this.keep()
    this.emit()
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.flush(), 800)
  }
  private keep() {
    this.storage.setItem(this.key, this.dirty ? JSON.stringify({ rounds: this.rounds, version: this.version, unconfirmed: this.unconfirmed }) : "")
  }

  flush(): Promise<void> {
    clearTimeout(this.timer)
    this.wake?.()
    return (this.saving ??= this.run().finally(() => (this.saving = null)))
  }
  private async run() {
    while (this.dirty && !this.closed) {
      const sent = this.unconfirmed ?? this.rounds
      this.unconfirmed = sent
      this.keep()
      try {
        const { version } = await this.api.call({ action: "edit", code: this.code, version: this.version, rounds: sent })
        this.version = version
        this.unconfirmed = null
        if (this.rounds === sent) this.dirty = false
      } catch (e) {
        const code = e instanceof ApiError ? e.code : "server_error"
        if (code !== "edited_elsewhere" && code !== "questions_locked") {
          this.saveState = "offline"
          this.emit()
          await new Promise<void>((resolve) => {
            const t = setTimeout(resolve, this.retryMs)
            this.wake = () => (clearTimeout(t), resolve())
          })
          this.wake = null
          continue
        }
        // Another phone or tab has newer questions: show those.
        this.notice = code
        this.dirty = false
        this.unconfirmed = null
        try {
          const { view } = await this.api.call({ action: "state", code: this.code })
          if (view.draft) {
            this.rounds = view.draft.rounds
            this.version = view.draft.version
          }
        } catch {}
      }
      this.keep()
    }
    if (!this.dirty) this.saveState = "saved"
    this.emit()
  }
  close() {
    this.closed = true
    clearTimeout(this.timer)
    this.wake?.()
  }
}
