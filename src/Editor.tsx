import { useState, useSyncExternalStore } from "react"
import type { Question, Round } from "../supabase/functions/_shared/engine"
import { MAX_QUESTIONS, newId, parse, problems } from "../supabase/functions/_shared/questions"
import { sampleRounds } from "../supabase/functions/_shared/sample"
import type { EditorStore } from "./editorStore"
import type { Suggestion } from "../supabase/functions/_shared/handler"
import { errorText, type Lang, type Texts } from "./i18n"
import { PickSuggestions } from "./Suggest"
import { Dialog } from "./ui"

export function Editor({ editor, t, lang, loadSuggestions, onDone }: { editor: EditorStore; t: Texts; lang: Lang; loadSuggestions: () => Promise<Suggestion[]>; onDone: () => void }) {
  useSyncExternalStore(editor.subscribe, editor.getVersion)
  const [openId, setOpenId] = useState<string | null>(null)
  const [pasting, setPasting] = useState(false)
  const [picking, setPicking] = useState(false)
  const { rounds } = editor
  const total = rounds.reduce((n, r) => n + r.questions.length, 0)
  const broken = new Map(problems(rounds).map((p) => [p.question, p.code]))
  const replaceAll = (next: Round[]) => {
    if (total && !confirm(t.replaceAsk(total))) return false
    editor.set(next)
    return true
  }
  const setRound = (i: number, change: Partial<Round>) => editor.set(rounds.map((r, x) => (x === i ? { ...r, ...change } : r)))
  const setQuestion = (ri: number, q: Question) => setRound(ri, { questions: rounds[ri].questions.map((x) => (x.id === q.id ? q : x)) })
  const move = (ri: number, qi: number, by: -1 | 1) => {
    const next = rounds.map((r) => ({ ...r, questions: [...r.questions] }))
    const [q] = next[ri].questions.splice(qi, 1)
    if (next[ri].questions.length >= qi + by && qi + by >= 0) next[ri].questions.splice(qi + by, 0, q)
    else if (by < 0) next[ri - 1].questions.push(q) // past the edge: into the neighbouring round
    else next[ri + 1].questions.unshift(q)
    editor.set(next)
  }
  let number = 0
  return (
    <>
      <h2>{t.editorTitle}</h2>
      <p>{t.editorHint}</p>
      {rounds.length > 0 && <button className="secondary" onClick={() => setPicking(true)}>{t.pickSuggestions}</button>}
      <div className="row">
        <button className="secondary" onClick={() => setPasting(true)}>{t.paste}</button>
        <button className="secondary" onClick={() => replaceAll(sampleRounds(lang))}>{t.useSample}</button>
      </div>
      {rounds.map((r, ri) => (
        <section key={r.id} className="card round">
          <div className="round-head">
            <h3>{t.round(ri + 1)}</h3>
            <label className="inline">
              {t.multiplier}
              <Multiplier value={r.multiplier} onChange={(multiplier) => setRound(ri, { multiplier })} />
            </label>
          </div>
          {ri === 0 ? (
            <p className="hint">{t.openingRound}</p>
          ) : (
            <label className="check">
              <input type="checkbox" checked={Boolean(r.bonus)} onChange={(e) => setRound(ri, { bonus: e.target.checked || undefined })} />
              {t.bonusRound}
            </label>
          )}
          <ol className="questions">
            {r.questions.map((q, qi) => {
              const n = ++number
              const problem = broken.get(n)
              return (
                <li key={q.id}>
                  {openId === q.id ? (
                    <QuestionForm
                      q={q}
                      n={n}
                      t={t}
                      onChange={(x) => setQuestion(ri, x)}
                      onClose={() => setOpenId(null)}
                      onDelete={() => {
                        if (q.text.trim() && !confirm(t.deleteAsk)) return
                        setOpenId(null)
                        setRound(ri, { questions: r.questions.filter((x) => x.id !== q.id) })
                      }}
                      onUp={qi > 0 || ri > 0 ? () => move(ri, qi, -1) : undefined}
                      onDown={qi < r.questions.length - 1 || ri < rounds.length - 1 ? () => move(ri, qi, 1) : undefined}
                    />
                  ) : (
                    <button className={`q ${problem ? "blank" : ""}`} onClick={() => setOpenId(q.id)}>
                      <span>{n}. {q.text.trim() || t.noText}</span>
                      <small>
                        {[q.kind === "reverse" && t.reverse, q.options && t.choices(q.options.length), problem && t.problems[problem]].filter(Boolean).join(" · ")}
                      </small>
                    </button>
                  )}
                </li>
              )
            })}
          </ol>
          <div className="row">
            <button
              className="quiet"
              disabled={total >= MAX_QUESTIONS}
              onClick={() => {
                const q: Question = { id: newId(), kind: "sheep", text: "" }
                setRound(ri, { questions: [...r.questions, q] })
                setOpenId(q.id)
              }}
            >
              {t.addQuestion}
            </button>
            {!r.questions.length && rounds.length > 1 && (
              <button className="quiet" onClick={() => editor.set(rounds.filter((x) => x !== r))}>{t.deleteRound}</button>
            )}
          </div>
        </section>
      ))}
      {rounds.length < 20 && (
        <button className="secondary" onClick={() => editor.set([...rounds, { id: newId(), multiplier: rounds.length + 1, questions: [] }])}>{t.addRound}</button>
      )}
      <div className={`stack ${openId ? "" : "sticky"}`}>
        <p className={`save ${editor.notice ? "notice" : editor.saveState}`} role="status">
          {editor.notice ? errorText(t, editor.notice) : t[editor.saveState]}
        </p>
        <button className="primary" onClick={onDone}>{t.editorDone(total)}</button>
      </div>
      {picking && (
        <PickSuggestions
          t={t}
          rounds={rounds}
          load={loadSuggestions}
          onClose={() => setPicking(false)}
          onAdd={(i, questions) => (setRound(i, { questions: [...rounds[i].questions, ...questions] }), setPicking(false))}
        />
      )}
      {pasting && <Paste t={t} onClose={() => setPasting(false)} onUse={(r) => replaceAll(r) && setPasting(false)} />}
    </>
  )
}

/** Lets the box be empty while typing, and only keeps real numbers. */
function Multiplier({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  const [text, setText] = useState(String(value))
  return (
    <input
      className="mult"
      inputMode="numeric"
      value={text}
      onBlur={() => setText(String(value))}
      onChange={(e) => {
        const digits = e.target.value.replace(/\D/g, "").slice(0, 3)
        setText(digits)
        const n = Number(digits)
        if (n >= 1 && n <= 100) onChange(n)
      }}
    />
  )
}

/** What a question is made of. Used in the editor and for suggestions. */
export function QuestionFields({ q, label, autoFocus, t, onChange }: { q: Question; label: string; autoFocus?: boolean; t: Texts; onChange: (q: Question) => void }) {
  const [forbidden, setForbidden] = useState((q.forbidden ?? []).join(", "))
  const { options, forbidden: _, ...base } = q
  const pick = (label: string, on: boolean, next: Question) => (
    <button
      type="button"
      aria-pressed={on}
      className={on ? "on" : ""}
      onClick={() => {
        if (on) return
        if (next.options && !options) setForbidden("") // multiple choice has no forbidden answers
        onChange(next)
      }}
    >
      {label}
    </button>
  )
  return (
    <>
      <label>
        {label}
        <textarea rows={2} maxLength={200} value={q.text} autoFocus={autoFocus} onChange={(e) => onChange({ ...q, text: e.target.value })} />
      </label>
      <div className="seg">
        {pick("Sheep", q.kind === "sheep", { ...q, kind: "sheep" })}
        {pick(t.reverse, q.kind === "reverse", { ...q, kind: "reverse" })}
      </div>
      <div className="seg">
        {pick(t.openAnswer, !options, base)}
        {pick(t.multipleChoice, Boolean(options), { ...base, options: [{ id: "a", text: "" }, { id: "b", text: "" }] })}
      </div>
      {options ? (
        <div className="stack">
          {options.map((o, i) => (
            <div className="option" key={i}>
              <input aria-label={t.optionLabel(i + 1)} placeholder={t.optionLabel(i + 1)} maxLength={80} value={o.text} onChange={(e) => onChange({ ...q, options: options.map((x, k) => (k === i ? { ...x, text: e.target.value } : x)) })} />
              {options.length > 2 && (
                <button type="button" className="quiet" aria-label={t.removeOption(i + 1)} onClick={() => onChange({ ...q, options: options.filter((_, k) => k !== i) })}>✕</button>
              )}
            </div>
          ))}
          {options.length < 10 && <button type="button" className="quiet" onClick={() => onChange({ ...q, options: [...options, { id: String(options.length), text: "" }] })}>{t.addOption}</button>}
        </div>
      ) : (
        <label>
          {t.forbiddenLabel}
          <input
            value={forbidden}
            placeholder={t.forbiddenExample}
            onChange={(e) => {
              setForbidden(e.target.value)
              onChange({ ...q, forbidden: e.target.value.split(",").map((x) => x.trim()).filter(Boolean) })
            }}
          />
        </label>
      )}
    </>
  )
}

function QuestionForm(p: {
  q: Question
  n: number
  t: Texts
  onChange: (q: Question) => void
  onClose: () => void
  onDelete: () => void
  onUp?: () => void
  onDown?: () => void
}) {
  const { t } = p
  return (
    <div className="qform">
      <QuestionFields q={p.q} autoFocus={!p.q.text} label={t.questionLabel(p.n)} t={t} onChange={p.onChange} />
      <div className="row tools">
        <button className="quiet" disabled={!p.onUp} onClick={p.onUp}>{t.up}</button>
        <button className="quiet" disabled={!p.onDown} onClick={p.onDown}>{t.down}</button>
        <button className="quiet danger" onClick={p.onDelete}>{t.remove}</button>
      </div>
      <button className="secondary" onClick={p.onClose}>{t.done}</button>
    </div>
  )
}

function Paste({ t, onClose, onUse }: { t: Texts; onClose: () => void; onUse: (r: Round[]) => void }) {
  const [text, setText] = useState("")
  const rounds = parse(text)
  const count = rounds.reduce((n, r) => n + r.questions.length, 0)
  return (
    <Dialog label={t.paste} onClose={onClose}>
      <label>
        {t.paste}
        <textarea rows={9} value={text} placeholder={t.pasteExample} onChange={(e) => setText(e.target.value)} autoFocus />
      </label>
      <p className="hint">{count ? t.pasteFound(count, rounds.length) : t.pasteHint}</p>
      <button className="primary" disabled={!count} onClick={() => onUse(rounds)}>{t.pasteUse}</button>
      <button className="quiet" onClick={onClose}>{t.cancel}</button>
    </Dialog>
  )
}
