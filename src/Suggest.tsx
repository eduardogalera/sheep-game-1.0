import { useEffect, useState } from "react"
import { MAX_NAME, type Question, type Round } from "../supabase/functions/_shared/engine"
import type { Suggestion } from "../supabase/functions/_shared/handler"
import { MAX_QUESTIONS, newId } from "../supabase/functions/_shared/questions"
import { api } from "./connection"
import { QuestionFields } from "./Editor"
import type { Texts } from "./i18n"
import { safeStorage } from "./roomStore"
import { Dialog, submitting, useAction } from "./ui"

const blank = (): Question => ({ id: newId(), kind: "sheep", text: "" })

const details = (t: Texts, s: Suggestion) =>
  [
    s.question.kind === "reverse" && t.reverse,
    s.question.options?.map((o) => o.text).join(" / "),
    s.question.forbidden?.length ? t.forbids(s.question.forbidden.join(", ")) : false,
    s.used && t.alreadyUsed,
  ].filter(Boolean).join(" · ")

/** Opened from the home screen: anyone can send questions for a future game. */
export function Suggest({ t, onBack }: { t: Texts; onBack: () => void }) {
  const [q, setQ] = useState(blank)
  const [id, setId] = useState(() => crypto.randomUUID() as string) // the same id on a retry, so it is never sent twice
  const [author, setAuthor] = useState(() => safeStorage.getItem("sheep:name") ?? "")
  const [mine, setMine] = useState<Suggestion[] | null>(null)
  const [sent, setSent] = useState(false)
  const send = useAction(t)
  const list = useAction(t)
  useEffect(() => void list.run(async () => setMine((await api.call({ action: "mySuggestions" })).suggestions)), [])
  return (
    <>
      <h2>{t.suggestTitle}</h2>
      <p>{t.suggestHint}</p>
      <form
        className="card"
        onSubmit={submitting(() =>
          send.run(async () => {
            const r = await api.call({ action: "suggest", id, author, question: q })
            if (author.trim()) safeStorage.setItem("sheep:name", author)
            setMine(r.suggestions)
            setQ(blank())
            setId(crypto.randomUUID())
            setSent(true)
            scrollTo(0, 0)
          }),
        )}
      >
        {sent && <p className="sent" role="status">{t.suggestSent}</p>}
        <QuestionFields key={q.id} q={q} label={t.suggestLabel} t={t} onChange={(x) => (setQ(x), setSent(false))} />
        <label>
          {t.suggestName}
          <input value={author} maxLength={MAX_NAME} autoComplete="given-name" onChange={(e) => setAuthor(e.target.value)} />
        </label>
        {send.error}
        <button className="primary" disabled={send.busy || !q.text.trim()}>{t.suggestSend}</button>
      </form>
      {list.error}
      {mine && mine.length > 0 && (
        <>
          <h3>{t.mySuggestions}</h3>
          <ul className="players">
            {mine.map((s) => (
              <li key={s.id}>
                <span className="who">
                  {s.question.text}
                  <small className="also"> {details(t, s)}</small>
                </span>
                <button
                  className="quiet danger"
                  disabled={list.busy}
                  aria-label={t.deleteSuggestion(s.question.text)}
                  onClick={() => confirm(t.deleteAsk) && list.run(async () => setMine((await api.call({ action: "unsuggest", id: s.id })).suggestions))}
                >
                  {t.remove}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <button className="secondary" onClick={onBack}>{t.back}</button>
    </>
  )
}

/** Inside the question editor: choose suggestions and the round they go to. */
export function PickSuggestions(p: { t: Texts; rounds: Round[]; load: () => Promise<Suggestion[]>; onAdd: (round: number, q: Question[]) => void; onClose: () => void }) {
  const { t, rounds } = p
  const [all, setAll] = useState<Suggestion[] | null>(null)
  const [picked, setPicked] = useState<string[]>([])
  const [round, setRound] = useState(() => Math.max(0, rounds.findIndex((r) => !r.questions.length)))
  const { busy, run, error } = useAction(t)
  const load = () => run(async () => setAll(await p.load()))
  useEffect(() => void load(), [])
  const questions = rounds.flatMap((r) => r.questions)
  const added = new Set(questions.map((q) => q.from))
  const left = MAX_QUESTIONS - questions.length
  const shown = all?.filter((s) => !added.has(s.id))
  return (
    <Dialog label={t.pickSuggestions} onClose={p.onClose}>
      <h2>{t.pickSuggestions}</h2>
      {error}
      {error && <button className="secondary" disabled={busy} onClick={load}>{t.retry}</button>}
      {!all && !error && <p>{t.loading}</p>}
      {shown?.length === 0 && <p>{all!.length ? t.allPicked : t.noSuggestions}</p>}
      {shown && shown.length > 0 && (
        <>
          <ul className="picks">
            {shown.map((s) => {
              const on = picked.includes(s.id)
              return (
                <li key={s.id}>
                  <label className={on ? "on" : ""}>
                    <input
                      type="checkbox"
                      checked={on}
                      disabled={!on && picked.length >= left}
                      onChange={() => setPicked(on ? picked.filter((x) => x !== s.id) : [...picked, s.id])}
                    />
                    <span>
                      {s.question.text}
                      <small>{[details(t, s), s.author && t.suggestedBy(s.author)].filter(Boolean).join(" · ")}</small>
                    </span>
                  </label>
                </li>
              )
            })}
          </ul>
          <label className="inline">
            {t.addTo}
            <select value={round} onChange={(e) => setRound(Number(e.target.value))}>
              {rounds.map((r, i) => <option key={r.id} value={i}>{t.round(i + 1)} ({r.multiplier}x)</option>)}
            </select>
          </label>
          <button
            className="primary"
            disabled={!picked.length}
            onClick={() => p.onAdd(round, picked.map((id) => ({ ...all!.find((s) => s.id === id)!.question, id: newId(), from: id })))}
          >
            {t.addPicked(picked.length)}
          </button>
        </>
      )}
      <button className="quiet" onClick={p.onClose}>{t.close}</button>
    </Dialog>
  )
}
