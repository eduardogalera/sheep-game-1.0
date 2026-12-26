import "@fontsource-variable/figtree/index.css"
import "@fontsource-variable/grandstander/index.css"
import { useEffect, useState } from "react"
import { createRoot } from "react-dom/client"
import type { Stats } from "../supabase/functions/_shared/handler"
import { ApiError } from "./api"
import { api } from "./connection"
import { initialLang, type Lang } from "./i18n"
import { safeStorage } from "./roomStore"
import "./style.css"
import "./dashboard.css"

const pt = {
  title: "Painel do Sheep",
  password: "Senha do painel",
  show: "Mostrar a senha",
  enter: "Entrar",
  leave: "Sair",
  online: "Online agora",
  onlineHint: "com um jogo aberto nos últimos 3 minutos",
  people: "Pessoas no total",
  peopleHint: "entraram num jogo ou sugeriram perguntas",
  people7: "Últimos 7 dias",
  people30: "Últimos 30 dias",
  peopleUnit: (n: number): string => (n === 1 ? "pessoa" : "pessoas"),
  games: "Jogos",
  gamesHint: (n: number) => (n === 1 ? "1 terminado" : `${n} terminados`),
  suggestions: "Sugestões",
  suggestionsHint: "perguntas enviadas",
  chart: "Pessoas por semana",
  weekOf: (d: string) => `Semana de ${d}`,
  week: "Semana de",
  table: "Ver em tabela",
  recent: "Últimos jogos",
  noGames: "Nenhum jogo foi aberto ainda.",
  date: "Data",
  players: "Pessoas",
  status: "Situação",
  phases: { lobby: "", open: "Respondendo", results: "Nos resultados", finished: "Terminado" },
  note: "Cada navegador conta como uma pessoa. Quem só abre a página inicial não é contado.",
  updated: (d: string) => `Atualizado às ${d}`,
  stale: "Sem conexão. Estes números podem estar velhos.",
  errors: {
    wrong_password: "Senha errada.",
    dashboard_off: "O painel ainda não tem senha. Crie o segredo DASHBOARD_PASSWORD no GitHub.",
    network: "Sem conexão. Tente de novo.",
    other: "Algo deu errado. Tente de novo.",
  } as Record<string, string>,
}
const en: typeof pt = {
  title: "Sheep dashboard",
  password: "Dashboard password",
  show: "Show the password",
  enter: "Open",
  leave: "Sign out",
  online: "Online now",
  onlineHint: "with a game open in the last 3 minutes",
  people: "People in total",
  peopleHint: "joined a game or suggested questions",
  people7: "Last 7 days",
  people30: "Last 30 days",
  peopleUnit: (n) => (n === 1 ? "person" : "people"),
  games: "Games",
  gamesHint: (n) => `${n} finished`,
  suggestions: "Suggestions",
  suggestionsHint: "questions sent in",
  chart: "People per week",
  weekOf: (d) => `Week of ${d}`,
  week: "Week of",
  table: "Show as a table",
  recent: "Latest games",
  noGames: "No game has been opened yet.",
  date: "Date",
  players: "People",
  status: "Status",
  phases: { lobby: "", open: "Answering", results: "In the results", finished: "Finished" },
  note: "Each browser counts as one person. People who only open the home screen aren’t counted.",
  updated: (d) => `Updated at ${d}`,
  stale: "No connection. These numbers may be old.",
  errors: {
    wrong_password: "Wrong password.",
    dashboard_off: "The dashboard has no password yet. Create the DASHBOARD_PASSWORD secret on GitHub.",
    network: "No connection. Try again.",
    other: "Something went wrong. Try again.",
  },
}
const KEY = "sheep:dashboard"

function Dashboard() {
  const [lang, setLang] = useState<Lang>(initialLang)
  const t = lang === "pt" ? pt : en
  const locale = lang === "pt" ? "pt-BR" : "en-GB"
  const [password, setPassword] = useState(() => safeStorage.getItem(KEY) ?? "")
  const [tries, setTries] = useState(0) // so the same password can be tried again
  const [typed, setTyped] = useState("")
  const [show, setShow] = useState(false)
  const [stats, setStats] = useState<Stats | null>(null)
  const [at, setAt] = useState<Date | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    document.documentElement.lang = locale
    document.title = t.title
    safeStorage.setItem("sheep:lang", lang)
  }, [lang])
  useEffect(() => {
    if (!password) return
    let gone = false
    const load = async () => {
      setBusy(true)
      try {
        const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
        const r = await api.call({ action: "stats", password, tz })
        if (gone) return
        setStats(r.stats)
        setAt(new Date())
        setError(null)
        setTyped("")
        safeStorage.setItem(KEY, password)
      } catch (e) {
        if (gone) return
        const code = e instanceof ApiError ? e.code : "other"
        setError(code)
        if (code === "wrong_password" || code === "dashboard_off") leave()
      } finally {
        if (!gone) setBusy(false)
      }
    }
    const check = () => document.visibilityState === "visible" && void load()
    check()
    const timer = setInterval(check, 30_000)
    document.addEventListener("visibilitychange", check)
    return () => {
      gone = true
      setBusy(false)
      clearInterval(timer)
      document.removeEventListener("visibilitychange", check)
    }
  }, [password, tries])
  const leave = () => {
    safeStorage.setItem(KEY, "")
    setPassword("")
    setStats(null)
  }

  return (
    <div className="app dashboard">
      <header>
        {import.meta.env.VITE_TEST_COPY && <span className="ribbon">{lang === "pt" ? "Cópia de teste" : "Test copy"}</span>}
        <button className="lang" onClick={() => setLang(lang === "pt" ? "en" : "pt")} aria-label={lang === "pt" ? "Switch to English" : "Mudar para português"}>
          {lang === "pt" ? "EN" : "PT"}
        </button>
      </header>
      <main>
        <h2>{t.title}</h2>
        {!stats ? (
          <form className="card login" onSubmit={(e) => (e.preventDefault(), setError(null), setPassword(typed), setTries(tries + 1))}>
            <label>
              {t.password}
              <input type={show ? "text" : "password"} autoComplete="current-password" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} />
            </label>
            <label className="show">
              <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} />
              {t.show}
            </label>
            {error && <p className="error" role="alert">{t.errors[error] ?? t.errors.other}</p>}
            <button className="primary" disabled={busy || !typed.trim()}>{t.enter}</button>
          </form>
        ) : (
          <>
            <p role="status">{error ? t.stale : at && t.updated(at.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" }))}</p>
            <div className="tiles">
              <Tile label={t.online} value={stats.online} hint={t.onlineHint} />
              <Tile label={t.people} value={stats.people} hint={t.peopleHint} />
              <Tile label={t.people7} value={stats.people7} hint={t.peopleUnit(stats.people7)} />
              <Tile label={t.people30} value={stats.people30} hint={t.peopleUnit(stats.people30)} />
              <Tile label={t.games} value={stats.games} hint={t.gamesHint(stats.finished)} />
              <Tile label={t.suggestions} value={stats.suggestions} hint={t.suggestionsHint} />
            </div>
            <Weeks stats={stats} t={t} locale={locale} />
            <section className="card">
              <h3>{t.recent}</h3>
              {stats.recent.length === 0 ? (
                <p>{t.noGames}</p>
              ) : (
                <table>
                  <thead><tr><th>{t.date}</th><th className="n">{t.players}</th><th>{t.status}</th></tr></thead>
                  <tbody>
                    {stats.recent.map((g, i) => (
                      <tr key={i}>
                        <td>{new Date(g.at).toLocaleDateString(locale, { day: "2-digit", month: "2-digit", year: "2-digit" })}</td>
                        <td className="n">{g.players}</td>
                        <td>{t.phases[g.phase]}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
            <p className="note">{t.note}</p>
            <button className="quiet" onClick={leave}>{t.leave}</button>
          </>
        )}
      </main>
    </div>
  )
}

const Tile = ({ label, value, hint }: { label: string; value: number; hint: string }) => (
  <div className="tile">
    <span>{label}</span>
    <b>{value}</b>
    <small>{hint}</small>
  </div>
)

/** The top of the axis: a round number whose half is also whole. */
const roundTop = (max: number) => [2, 4, 10, 20, 40, 100, 200, 400, 1000, 2000, 4000].find((n) => n >= max) ?? Math.ceil(max / 2000) * 2000

function Weeks({ stats, t, locale }: { stats: Stats; t: typeof pt; locale: string }) {
  const [active, setActive] = useState<number | null>(null)
  const { weeks } = stats
  const day = (iso: string) => new Date(`${iso}T12:00`).toLocaleDateString(locale, { day: "2-digit", month: "2-digit" })
  const max = Math.max(...weeks.map((w) => w.people))
  const top = roundTop(max)
  const peak = weeks.findLastIndex((w) => w.people === max)
  return (
    <section className="card">
      <h3>{t.chart}</h3>
      <div className="chart" onPointerLeave={() => setActive(null)}>
        <div className="axis" aria-hidden="true">{[top, top / 2, 0].map((n) => <span key={n}>{n}</span>)}</div>
        <div className="plot">
          {weeks.map((w, i) => (
            <div
              key={w.start}
              className={`col ${active === i ? "active" : ""}`}
              role="img"
              tabIndex={0}
              aria-label={`${t.weekOf(day(w.start))}: ${w.people} ${t.peopleUnit(w.people)}`}
              onPointerEnter={() => setActive(i)}
              onPointerDown={() => setActive(i)}
              onFocus={() => setActive(i)}
              onBlur={() => setActive(null)}
            >
              <div className="bar" style={{ height: `${(w.people / top) * 100}%` }}>
                {active === null && w.people > 0 && (i === peak || i === weeks.length - 1) && <span>{w.people}</span>}
              </div>
            </div>
          ))}
          {active !== null && (
            <div className="tip" style={{ left: `${((active + 0.5) / weeks.length) * 100}%`, translate: `-${((active + 0.5) / weeks.length) * 100}% 0` }}>
              <b>{weeks[active].people} {t.peopleUnit(weeks[active].people)}</b> {t.weekOf(day(weeks[active].start))}
            </div>
          )}
        </div>
        <div className="dates" aria-hidden="true">
          {weeks.map((w, i) => <span key={w.start}>{(weeks.length - 1 - i) % 4 === 0 ? day(w.start) : ""}</span>)}
        </div>
      </div>
      <details>
        <summary>{t.table}</summary>
        <table>
          <thead><tr><th>{t.week}</th><th className="n">{t.players}</th></tr></thead>
          <tbody>{[...weeks].reverse().map((w) => <tr key={w.start}><td>{day(w.start)}</td><td className="n">{w.people}</td></tr>)}</tbody>
        </table>
      </details>
    </section>
  )
}

createRoot(document.getElementById("root")!).render(<Dashboard />)
