import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react"
import { MAX_ANSWER, MAX_NAME } from "../supabase/functions/_shared/engine"
import type { PastGame } from "../supabase/functions/_shared/handler"
import { problems } from "../supabase/functions/_shared/questions"
import { ApiError } from "./api"
import { api } from "./connection"
import { Controls } from "./Controls"
import { Editor } from "./Editor"
import { EditorStore } from "./editorStore"
import { errorText, initialLang, texts, type Lang, type Texts } from "./i18n"
import { Report } from "./Report"
import { RoomStore, safeStorage } from "./roomStore"
import { Final, Results } from "./Results"
import { Bolt, Sheep } from "./Sheep"
import { Suggest } from "./Suggest"
import { Players, Share, submitting, useAction } from "./ui"

const readCode = () => /^#\/([a-z]{5})(?:\/|$)/i.exec(location.hash)?.[1].toUpperCase() ?? null
/** A link from the game master that moves a player to this phone. */
const readToken = () => /^#\/[a-z]{5}\/([0-9a-f]{32})$/i.exec(location.hash)?.[1] ?? null
const SUGGEST = "suggest"
const isSuggest = () => location.hash === `#/${SUGGEST}`
const go = (code: string | null) => (location.hash = code ? `/${code}` : "/")
const isTest = Boolean(import.meta.env.VITE_TEST_COPY)

export function App() {
  const [lang, setLang] = useState<Lang>(initialLang)
  const [code, setCode] = useState(readCode)
  const [suggesting, setSuggesting] = useState(isSuggest)
  const [where, setWhere] = useState("home")
  const [night, setNight] = useState(false)
  const t = texts[lang]
  useEffect(() => {
    const on = () => (setCode(readCode()), setSuggesting(isSuggest()), scrollTo(0, 0))
    addEventListener("hashchange", on)
    return () => removeEventListener("hashchange", on)
  }, [])
  useEffect(() => {
    document.documentElement.lang = lang === "pt" ? "pt-BR" : "en"
    safeStorage.setItem("sheep:lang", lang)
  }, [lang])
  useEffect(() => {
    document.documentElement.classList.toggle("night", night)
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", night ? "#14173a" : "#a9dcf2")
  }, [night])
  return (
    <div className="app">
      <header>
        {isTest && <span className="ribbon">{t.testRibbon}</span>}
        <button className="lang" onClick={() => setLang(lang === "pt" ? "en" : "pt")} aria-label={lang === "pt" ? "Switch to English" : "Mudar para português"}>
          {lang === "pt" ? "EN" : "PT"}
        </button>
      </header>
      <main>
        {code ? <Room key={code} code={code} t={t} lang={lang} onWhere={setWhere} onNight={setNight} /> : suggesting ? <Suggest t={t} onBack={() => go(null)} /> : <Home t={t} lang={lang} />}
      </main>
      <footer>
        <Report t={t} code={code} where={code ? where : suggesting ? SUGGEST : "home"} />
      </footer>
    </div>
  )
}

function NameField({ t, value, onChange }: { t: Texts; value: string; onChange: (v: string) => void }) {
  return (
    <label>
      {t.nameLabel}
      <input value={value} maxLength={MAX_NAME} autoComplete="given-name" onChange={(e) => onChange(e.target.value)} />
    </label>
  )
}
const savedName = () => safeStorage.getItem("sheep:name") ?? ""

function Home({ t, lang }: { t: Texts; lang: Lang }) {
  const [codeText, setCodeText] = useState("")
  const [name, setName] = useState(savedName)
  const [creating, setCreating] = useState(false)
  const [past, setPast] = useState(false)
  const last = safeStorage.getItem("sheep:last")
  const { busy, run, error } = useAction(t)
  if (past) return <PastGames t={t} lang={lang} onBack={() => setPast(false)} />
  return (
    <>
      <div className="hero">
        <Sheep size={210} />
        <h1>Sheep</h1>
        <p>{t.tagline}</p>
      </div>
      {creating ? (
        <form
          className="card"
          onSubmit={submitting(() =>
            run(async () => {
              const { view } = await api.call({ action: "create", name, lang })
              safeStorage.setItem("sheep:name", name)
              go(view.code)
            }),
          )}
        >
          <h2>{t.createTitle}</h2>
          <NameField t={t} value={name} onChange={setName} />
          {error}
          <button className="primary" disabled={busy || !name.trim()}>{t.create}</button>
          <button type="button" className="quiet" onClick={() => setCreating(false)}>{t.back}</button>
        </form>
      ) : (
        <>
          <form className="card" onSubmit={submitting(() => go(codeText))}>
            <h2>{t.joinTitle}</h2>
            <label>
              {t.codeLabel}
              <input
                className="code-input"
                value={codeText}
                autoCapitalize="characters"
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => setCodeText(e.target.value.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 5))}
              />
            </label>
            <button className="primary" disabled={codeText.length !== 5}>{t.join}</button>
          </form>
          {last && <button className="secondary" onClick={() => go(last)}>{t.continueGame(last)}</button>}
          <button className="secondary" onClick={() => setCreating(true)}>{t.createTitle}</button>
          {last && <button className="secondary" onClick={() => setPast(true)}>{t.pastGames}</button>}
          <section className="card">
            <h2>{t.suggestTitle}</h2>
            <p>{t.suggestTeaser}</p>
            <button className="secondary" onClick={() => go(SUGGEST)}>{t.suggestOpen}</button>
          </section>
        </>
      )}
    </>
  )
}

function PastGames({ t, lang, onBack }: { t: Texts; lang: Lang; onBack: () => void }) {
  const [games, setGames] = useState<PastGame[] | null>(null)
  const { busy, run, error } = useAction(t)
  const load = () => run(async () => setGames((await api.call({ action: "games" })).games))
  useEffect(() => void load(), [])
  return (
    <>
      <h2>{t.pastGames}</h2>
      {error}
      {error && <button className="primary" disabled={busy} onClick={load}>{t.retry}</button>}
      {!games && !error && <p className="loading">{t.loading}</p>}
      {games?.length === 0 && <p>{t.noGames}</p>}
      <ul className="review">
        {games?.map((g) => {
          const winners = g.summary?.filter((x) => x.place === 1).map((x) => x.name)
          return (
            <li key={g.code}>
              <button onClick={() => go(g.code)}>
                <small>{new Date(g.at).toLocaleDateString(lang === "pt" ? "pt-BR" : "en-GB", { day: "numeric", month: "long", year: "numeric" })} · {g.code}</small>
                <span>{winners ? t.winner(winners) : t.unfinished}</span>
              </button>
            </li>
          )
        })}
      </ul>
      <button className="secondary" onClick={onBack}>{t.back}</button>
    </>
  )
}

function Room({ code, t, lang, onWhere, onNight }: { code: string; t: Texts; lang: Lang; onWhere: (w: string) => void; onNight: (n: boolean) => void }) {
  const [store, setStore] = useState<RoomStore | null>(null)
  const [claimError, setClaimError] = useState<string | null>(null)
  useEffect(() => {
    const s = new RoomStore(code, api)
    setStore(s)
    const check = () => {
      if (document.visibilityState === "visible") void s.refresh()
      void s.flush()
    }
    const token = readToken()
    if (token) {
      // The link works once, so take it out of the address once it's used.
      s.act({ action: "claim", token })
        .then(() => history.replaceState(null, "", `#/${code}`))
        .catch((e) => {
          setClaimError(e instanceof ApiError ? e.code : "other")
          if (!(e instanceof ApiError && e.temporary)) history.replaceState(null, "", `#/${code}`)
        })
    } else void s.refresh()
    const stop = api.watch(code, () => void s.refresh())
    // Phones drop live connections when the screen locks, so also check regularly.
    const timer = setInterval(() => document.visibilityState === "visible" && void s.refresh(), 10_000)
    document.addEventListener("visibilitychange", check)
    addEventListener("online", check)
    return () => {
      stop()
      clearInterval(timer)
      document.removeEventListener("visibilitychange", check)
      removeEventListener("online", check)
      s.close()
    }
  }, [code])
  if (claimError)
    return (
      <div className="card">
        <p role="alert">{errorText(t, claimError)}</p>
        <button className="primary" onClick={() => (readToken() ? location.reload() : (setClaimError(null), void store?.refresh()))}>{t.retry}</button>
      </div>
    )
  return store && <RoomScreens store={store} t={t} lang={lang} onWhere={onWhere} onNight={onNight} />
}

function RoomScreens({ store, t, lang, onWhere, onNight }: { store: RoomStore; t: Texts; lang: Lang; onWhere: (w: string) => void; onNight: (n: boolean) => void }) {
  useSyncExternalStore(store.subscribe, store.getVersion)
  const { view, error, me } = store
  const posKey = `sheep:pos:${store.code}`
  const [pos, setPosState] = useState(() => Number(safeStorage.getItem(posKey)) || 0)
  const setPos = (n: number) => {
    setPosState(n)
    safeStorage.setItem(posKey, String(n))
    scrollTo(0, 0)
  }
  const questions = store.questions
  const current = view?.phase === "open" && !me?.submitted ? questions[pos] : undefined
  const night = (current?.question ?? view?.results?.question)?.kind === "reverse"
  const where = error ?? (view ? `${view.phase}${current ? ` question ${pos + 1}` : view.results ? ` question ${view.results.number} ${view.results.stage}` : me?.submitted ? " submitted" : ""}` : "loading")
  useEffect(() => onWhere(where), [where])
  useEffect(() => {
    onNight(Boolean(night))
    return () => onNight(false)
  }, [night])
  useEffect(() => {
    if (view) safeStorage.setItem("sheep:last", store.code)
  }, [Boolean(view)])

  if (error === "not_in_room") return <Join store={store} t={t} />
  if (error)
    return (
      <div className="card">
        <p role="alert">{errorText(t, error)}</p>
        {error !== "room_not_found" && error !== "removed" && <button className="primary" onClick={() => store.refresh()}>{t.retry}</button>}
        <button className="quiet" onClick={() => go(null)}>{t.home}</button>
      </div>
    )
  if (!view || !me) return <p className="loading">{t.loading}</p>
  if (view.phase === "lobby") return <Lobby store={store} t={t} lang={lang} />
  if (view.results || view.final)
    return (
      <>
        {view.results ? <Results key={view.results.question.id} store={store} t={t} /> : <Final final={view.final!} players={view.players} t={t} />}
        {me.isGm && <Controls store={store} t={t} />}
        {view.final && <button className="secondary" onClick={() => go(null)}>{t.home}</button>}
      </>
    )
  if (me.submitted) return <Waiting store={store} t={t} />
  if (current) return <QuestionScreen key={current.question.id} store={store} t={t} pos={pos} setPos={setPos} />
  return <Review store={store} t={t} setPos={setPos} />
}

function Join({ store, t }: { store: RoomStore; t: Texts }) {
  const [name, setName] = useState(savedName)
  const { busy, run, error } = useAction(t)
  return (
    <>
      <div className="hero"><Sheep size={170} /></div>
      <form
        className="card"
        onSubmit={submitting(() =>
          run(async () => {
            await store.act({ action: "join", name })
            safeStorage.setItem("sheep:name", name)
          }),
        )}
      >
        <h2>{t.joining(store.code)}</h2>
        <NameField t={t} value={name} onChange={setName} />
        {error}
        <button className="primary" disabled={busy || !name.trim()}>{t.join}</button>
      </form>
    </>
  )
}

function Lobby({ store, t, lang }: { store: RoomStore; t: Texts; lang: Lang }) {
  const { players, code, draft } = store.view!
  const gm = store.me!.isGm
  const { busy, run, error } = useAction(t)
  const [editor, setEditor] = useState<EditorStore | null>(null)
  const [editing, setEditing] = useState(false)
  useEffect(() => {
    if (!draft) return
    const e = new EditorStore(code, draft, api)
    setEditor(e)
    return () => e.close()
  }, [Boolean(draft)])
  useSyncExternalStore(editor?.subscribe ?? noSubscription, () => editor?.getVersion() ?? 0)
  if (editing && editor) return <Editor editor={editor} t={t} lang={lang} loadSuggestions={async () => (await store.request({ action: "suggestions" })).suggestions} onDone={() => (setEditing(false), scrollTo(0, 0))} />
  const count = editor?.rounds.reduce((n, r) => n + r.questions.length, 0) ?? 0
  const unfinished = editor ? problems(editor.rounds).map((p) => p.question) : []
  return (
    <>
      <div className="card">
        <h2>{gm ? t.lobbyGm : t.lobbyPlayer}</h2>
        <p>{gm ? t.lobbyGmHint : t.lobbyPlayerHint}</p>
        <p className="code">{code}</p>
        <Share code={code} t={t} />
      </div>
      {editor && (
        <div className="card">
          <h2>{t.questionCount(count)}</h2>
          {unfinished.length > 0 && <p className="error">{t.unfinishedQuestions(unfinished)}</p>}
          <button className={count ? "secondary" : "primary"} onClick={() => (setEditing(true), scrollTo(0, 0))}>{count ? t.editQuestions : t.writeQuestions}</button>
        </div>
      )}
      <h3>{t.players(players.length)}</h3>
      <Players players={players} t={t} />
      {error}
      {editor && count > 0 && (
        <button
          className="primary sticky"
          disabled={busy || unfinished.length > 0}
          onClick={() =>
            run(async () => {
              const saved = await Promise.race([editor.flush().then(() => true), new Promise((r) => setTimeout(() => r(false), 15_000))])
              if (!saved) throw new ApiError("network")
              if (editor.notice) throw new ApiError(editor.notice)
              await store.act({ action: "open" })
            })
          }
        >
          {t.openQuestions}
        </button>
      )}
      {gm && <Controls store={store} t={t} />}
    </>
  )
}
const noSubscription = () => () => {}

function SaveNote({ store, t }: { store: RoomStore; t: Texts }) {
  const touched = store.questions.some(({ question }) => store.answer(question.id).rev > 0)
  if (!touched) return <p className="save" />
  const text = store.notice ? errorText(t, store.notice) : t[store.saveState]
  return <p className={`save ${store.notice ? "notice" : store.saveState}`} role="status">{text}</p>
}

function QuestionScreen({ store, t, pos, setPos }: { store: RoomStore; t: Texts; pos: number; setPos: (n: number) => void }) {
  const all = store.questions
  const { round, question } = all[pos]
  const a = store.answer(question.id)
  const reverse = question.kind === "reverse"
  const answered = all.filter(({ question: q }) => store.answer(q.id).value.trim()).length
  const left = store.powerUpsLeft
  const next = () => setPos(pos + 1)
  const body: ReactNode = question.options ? (
    <fieldset className="options">
      <legend className="sr">{t.answerLabel}</legend>
      {question.options.map((o) => (
        <label key={o.id} className={a.value === o.id ? "on" : ""}>
          <input type="radio" name={question.id} checked={a.value === o.id} onChange={() => store.set(question.id, { value: o.id })} />
          {o.text}
        </label>
      ))}
    </fieldset>
  ) : (
    <label>
      {t.answerLabel}
      <input value={a.value} maxLength={MAX_ANSWER} autoComplete="off" enterKeyHint="next" onChange={(e) => store.set(question.id, { value: e.target.value })} />
    </label>
  )
  return (
    <form className="question" onSubmit={submitting(next)}>
      <div className="topline">
        <span>{round.bonus ? t.bonus : t.round(store.view!.rounds!.indexOf(round) + 1)}</span>
        <span>{t.counter(pos + 1, all.length)}</span>
      </div>
      <div className="stage">
        <Sheep progress={answered / all.length} black={reverse} />
        <span className={`times ${a.power ? "powered" : ""}`}>{round.multiplier + (a.power ? 1 : 0)}x</span>
      </div>
      <div className="card">
        <p className="hint">{reverse ? <><strong>{t.reverse}.</strong> {t.reverseHint}</> : t.sheepHint}</p>
        <h2>{question.text}</h2>
        {body}
        {store.canPower(question.id) ? (
          <button type="button" className={`power ${a.power ? "on" : ""}`} aria-pressed={a.power} disabled={!a.power && left === 0} onClick={() => store.set(question.id, { power: !a.power })}>
            <Bolt />
            <span>{a.power ? t.powerOn : t.usePower}</span>
            <small>{t.powerLeft(left)}</small>
          </button>
        ) : (
          <p className="hint">{t.powerNone}</p>
        )}
      </div>
      <SaveNote store={store} t={t} />
      <nav>
        <button type="button" className="secondary" disabled={pos === 0} onClick={() => setPos(pos - 1)}>{t.back}</button>
        <button className="primary">{pos + 1 === all.length ? t.toReview : t.next}</button>
      </nav>
    </form>
  )
}

function Review({ store, t, setPos }: { store: RoomStore; t: Texts; setPos: (n: number) => void }) {
  const [asking, setAsking] = useState(false)
  const { busy, run, error } = useAction(t)
  const rows = store.questions.map(({ question }) => {
    const a = store.answer(question.id)
    return { question, power: a.power, text: question.options ? question.options.find((o) => o.id === a.value)?.text ?? "" : a.value.trim() }
  })
  const blanks = rows.filter((r) => !r.text).length
  return (
    <>
      <h2>{t.reviewTitle}</h2>
      <p>{t.blankCount(blanks)} {t.powerUnused(store.powerUpsLeft)}</p>
      <ol className="review">
        {rows.map((r, i) => (
          <li key={r.question.id}>
            <button className={r.text ? "" : "blank"} onClick={() => setPos(i)}>
              <small>{i + 1}. {r.question.text}</small>
              <span>{r.text || t.blank} {r.power && <span className="bolt" role="img" aria-label="Power-Up"><Bolt /></span>}</span>
            </button>
          </li>
        ))}
      </ol>
      <SaveNote store={store} t={t} />
      {error}
      {asking ? (
        <div className="card">
          <p>{t.submitAsk}</p>
          <nav>
            <button className="secondary" disabled={busy} onClick={() => setAsking(false)}>{t.cancel}</button>
            <button className="primary" disabled={busy} onClick={() => run(() => store.submit())}>{t.submitYes}</button>
          </nav>
        </div>
      ) : (
        <nav>
          <button className="secondary" onClick={() => setPos(rows.length - 1)}>{t.back}</button>
          <button className="primary" onClick={() => setAsking(true)}>{t.submit}</button>
        </nav>
      )}
      {store.me!.isGm && <Controls store={store} t={t} />}
    </>
  )
}

function Waiting({ store, t }: { store: RoomStore; t: Texts }) {
  const { players, code } = store.view!
  const gm = store.me!.isGm
  const missing = players.filter((p) => !p.submitted).map((p) => p.name)
  const { busy, run, error } = useAction(t)
  const start = () => (!missing.length || confirm(t.startAsk(missing))) && run(() => store.act({ action: "start" }))
  return (
    <>
      <div className="hero small">
        <Sheep size={150} />
        <h2>{missing.length ? t.waitingTitle : t.allDone}</h2>
        <p>{missing.length ? t.waitingHint : gm ? t.allDoneGm : t.allDoneHint}</p>
      </div>
      <Players players={players} t={t} progress />
      {missing.length > 0 && <Share code={code} t={t} />}
      {error}
      {gm && <button className={missing.length ? "secondary" : "primary sticky"} disabled={busy} onClick={start}>{missing.length ? t.startAnyway : t.start}</button>}
      {gm && <Controls store={store} t={t} />}
    </>
  )
}
