import { useEffect, useState, type FormEvent, type ReactNode } from "react"
import type { PlayerView } from "../supabase/functions/_shared/handler"
import { ApiError } from "./api"
import { errorText, type Texts } from "./i18n"
import { Sheep } from "./Sheep"

/** Runs one action at a time, so a double tap can't do anything twice. */
export function useAction(t: Texts) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = async (fn: () => Promise<unknown>) => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await fn()
    } catch (e) {
      setError(errorText(t, e instanceof ApiError ? e.code : "other"))
    } finally {
      setBusy(false)
    }
  }
  return { busy, run, error: error && <p className="error" role="alert">{error}</p> }
}

export const submitting = (fn: () => void) => (e: FormEvent) => (e.preventDefault(), fn())

export const roomUrl = (path: string) => `${location.origin}${location.pathname}#/${path}`

/** Opens the phone's share menu, or copies the link. Returns true when it was copied. */
export async function shareLink(text: string, url: string): Promise<boolean> {
  if (navigator.share) {
    try {
      await navigator.share({ text, url })
      return false
    } catch (e) {
      if ((e as Error).name === "AbortError") return false
    }
  }
  try {
    await navigator.clipboard.writeText(url)
    return true
  } catch {
    prompt(text, url)
    return false
  }
}

export function Share({ code, t }: { code: string; t: Texts }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 2500)
    return () => clearTimeout(timer)
  }, [copied])
  return (
    <button className="secondary" onClick={async () => setCopied(await shareLink(t.shareText(code), roomUrl(code)))}>
      {copied ? t.copied : t.share}
    </button>
  )
}

export function Players({ players, t, progress }: { players: PlayerView[]; t: Texts; progress?: boolean }) {
  return (
    <ul className="players">
      {players.map((p) => (
        <li key={p.id} className={progress && !p.submitted ? "pending" : ""}>
          <Sheep size={46} progress={progress && !p.submitted ? 0 : 1} />
          <span className="who">
            {p.name}
            {(p.me || p.isGm) && <small> {[p.me && t.you, p.isGm && t.gm].filter(Boolean).join(", ")}</small>}
          </span>
          {progress && <span className="state">{p.submitted ? t.finished : t.answering}</span>}
        </li>
      ))}
    </ul>
  )
}

export function Dialog({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const on = (e: KeyboardEvent) => e.key === "Escape" && onClose()
    addEventListener("keydown", on)
    return () => removeEventListener("keydown", on)
  }, [onClose])
  return (
    <div className="overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="card dialog" role="dialog" aria-modal="true" aria-label={label}>{children}</div>
    </div>
  )
}
