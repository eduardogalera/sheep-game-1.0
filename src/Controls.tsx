import { useState } from "react"
import type { Texts } from "./i18n"
import type { RoomStore } from "./roomStore"
import { roomUrl, shareLink, useAction } from "./ui"

/** The game master's tools for when something goes wrong. */
export function Controls({ store, t }: { store: RoomStore; t: Texts }) {
  const { players, removed, phase, results, final, canUnopen, code } = store.view!
  const { busy, run, error } = useAction(t)
  const [copied, setCopied] = useState<string | null>(null)
  const manage = (player: string, what: string) => run(() => store.act({ action: "manage", player, what }))
  const scored = results?.scored ?? final?.questions.map((q, i) => ({ id: q.id, number: i + 1, text: q.text })) ?? []
  return (
    <details className="card controls">
      <summary>{t.controls}</summary>
      {error}
      {canUnopen && <button className="secondary" disabled={busy} onClick={() => run(() => store.act({ action: "unopen" }))}>{t.unopen}</button>}
      {phase !== "finished" && (
        <ul>
          {players.map((p) => (
            <li key={p.id}>
              <b>{p.name}</b>
              <div className="row">
                <button
                  className="quiet"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      const { token } = await store.request({ action: "link", player: p.id })
                      if (await shareLink(t.newPhoneText(p.name), roomUrl(`${code}/${token}`))) setCopied(p.id)
                    })
                  }
                >
                  {copied === p.id ? t.copied : t.newPhone}
                </button>
                {phase === "open" && p.submitted && <button className="quiet" disabled={busy} onClick={() => manage(p.id, "unsubmit")}>{t.unsubmit}</button>}
                {!p.isGm && <button className="quiet danger" disabled={busy} onClick={() => confirm(t.removeAsk(p.name)) && manage(p.id, "remove")}>{t.removePlayer}</button>}
              </div>
            </li>
          ))}
          {removed.map((p) => (
            <li key={p.id}>
              <s>{p.name}</s>
              <button className="quiet" disabled={busy} onClick={() => manage(p.id, "restore")}>{t.restore}</button>
            </li>
          ))}
        </ul>
      )}
      {scored.length > 0 && (
        <>
          <h3>{t.reopenTitle}</h3>
          <p className="hint">{t.reopenHint}</p>
          <ul>
            {scored.map((q) => (
              <li key={q.id}>
                <span>{q.number}. {q.text}</span>
                <button className="quiet" disabled={busy} onClick={() => run(() => store.act({ action: "reopen", question: q.id }))}>{t.reopen}</button>
              </li>
            ))}
          </ul>
        </>
      )}
    </details>
  )
}
