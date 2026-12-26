import { useState } from "react"
import { ApiError } from "./api"
import { api } from "./connection"
import { errorText, type Texts } from "./i18n"

const errors: string[] = []
export const noteError = (m: string) => {
  errors.push(`${new Date().toISOString()} ${m}`.slice(0, 300))
  if (errors.length > 8) errors.shift()
}

export function Report({ t, code, where }: { t: Texts; code: string | null; where: string }) {
  const [open, setOpen] = useState(false)
  const [message, setMessage] = useState("")
  const [state, setState] = useState<"idle" | "busy" | "done" | string>("idle")
  if (!open) return <button className="link" onClick={() => (setOpen(true), setState("idle"))}>{t.report}</button>
  return (
    <div className="overlay" onClick={(e) => e.target === e.currentTarget && setOpen(false)}>
      <form
        className="card dialog"
        role="dialog"
        aria-label={t.report}
        onSubmit={async (e) => {
          e.preventDefault()
          setState("busy")
          try {
            const details = { where, errors, browser: navigator.userAgent, screen: `${innerWidth}x${innerHeight}`, online: navigator.onLine }
            await api.call({ action: "report", code, message, details })
            setMessage("")
            setState("done")
          } catch (err) {
            setState(errorText(t, err instanceof ApiError ? err.code : "other"))
          }
        }}
      >
        {state === "done" ? (
          <p role="status">{t.reportThanks}</p>
        ) : (
          <>
            <label>
              {t.reportHint}
              <textarea rows={4} maxLength={1000} value={message} onChange={(e) => setMessage(e.target.value)} autoFocus />
            </label>
            {state !== "idle" && state !== "busy" && <p className="error" role="alert">{state}</p>}
            <button className="primary" disabled={!message.trim() || state === "busy"}>{t.reportSend}</button>
          </>
        )}
        <button type="button" className="quiet" onClick={() => setOpen(false)}>{t.close}</button>
      </form>
    </div>
  )
}
