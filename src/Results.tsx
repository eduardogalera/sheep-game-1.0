import { useState } from "react"
import type { JudgeAction, Verdict } from "../supabase/functions/_shared/engine"
import type { FinalView, GroupView, PlayerView, ResultsView, Score } from "../supabase/functions/_shared/handler"
import type { Texts } from "./i18n"
import type { RoomStore } from "./roomStore"
import { Bolt, Sheep } from "./Sheep"
import { Dialog, useAction } from "./ui"

const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0")

export function Results({ store, t }: { store: RoomStore; t: Texts }) {
  const { results, players } = store.view!
  const r = results!
  const gm = store.me!.isGm
  const { busy, run, error } = useAction(t)
  const [contesting, setContesting] = useState(false)
  const [proposal, setProposal] = useState<JudgeAction | null>(null)
  const at = { question: r.question.id, stage: r.stage }
  const step = (name: string) => run(() => store.act({ action: "step", step: name, ...at }))
  const reverse = r.question.kind === "reverse"
  const judgeable = !r.question.options || reverse
  const contest = contesting && r.stage === "shown" && !r.challenge
  return (
    <>
      <div className="topline">
        <span>{r.bonus ? t.bonus : `${r.multiplier}x`}{reverse && ` · ${t.reverse}`}</span>
        <span>{t.counter(r.number, store.view!.questionCount)}</span>
      </div>
      <h2>{r.question.text}</h2>

      {r.challenge && <VoteCard r={r} t={t} gm={gm} store={store} />}
      {!r.challenge && r.last && r.stage === "shown" && (
        <p className="card" role="status">{r.last.passed ? t.votePassed(r.last.yes, r.last.no) : t.voteFailed(r.last.yes, r.last.no)}</p>
      )}

      {r.groups ? (
        <>
          {r.stage === "judging" && <p className="hint">{t.judgeHint}</p>}
          {contest && <p className="hint">{t.contestHint}</p>}
          <Groups
            key={r.question.id + r.stage + contest}
            r={r}
            t={t}
            players={players}
            busy={busy}
            onAction={
              r.stage === "judging"
                ? (change) => run(() => store.act({ action: "judge", change, ...at }))
                : contest
                  ? setProposal
                  : undefined
            }
          />
          {r.blanks > 0 && !r.blankPlayers && <p className="hint">{t.blanks(r.blanks)}</p>}
        </>
      ) : (
        <div className="hero">
          <Sheep size={150} black={reverse} />
          <p>{t.judging}</p>
        </div>
      )}

      {r.scores && <Scoreboard scores={r.scores} players={players} t={t} gains black={reverse} />}
      {error}

      {r.stage === "shown" && !r.challenge && judgeable && (
        <button className="secondary" onClick={() => setContesting(!contesting)}>{contesting ? t.cancel : t.contest}</button>
      )}
      {gm && (
        <div className="sticky stack">
          {r.stage === "judging" && (
            <nav>
              <button className="secondary" disabled={busy || !r.canUndo} onClick={() => step("undo")}>{t.undo}</button>
              <button className="primary" disabled={busy} onClick={() => step("show")}>{t.showGroups}</button>
            </nav>
          )}
          {r.stage === "shown" && (
            <nav>
              <button className="secondary" disabled={busy || !judgeable} onClick={() => step("back")}>{t.adjust}</button>
              <button className="primary" disabled={busy || Boolean(r.challenge)} onClick={() => step("score")}>{t.givePoints}</button>
            </nav>
          )}
          {r.stage === "final" && (
            <button className="primary" disabled={busy} onClick={() => step("next")}>
              {r.scored.length === store.view!.questionCount ? t.showWinner : t.nextQuestion}
            </button>
          )}
        </div>
      )}
      {!gm && r.stage !== "judging" && <p className="center">{r.stage === "shown" ? t.waitPoints : t.waitNext}</p>}

      {proposal && (
        <Dialog label={t.contest} onClose={() => setProposal(null)}>
          <h2>{t.contestAsk}</h2>
          <p>{describe(t, proposal, r.groups!)}</p>
          <button
            className="primary"
            disabled={busy}
            onClick={() =>
              run(async () => {
                const change = proposal
                setProposal(null)
                setContesting(false)
                await store.act({ action: "challenge", change, ...at })
              })
            }
          >
            {t.openVote}
          </button>
          <button className="quiet" onClick={() => setProposal(null)}>{t.cancel}</button>
        </Dialog>
      )}
    </>
  )
}

function describe(t: Texts, a: JudgeAction, groups: GroupView[]) {
  const label = (key: string) => groups.find((g) => g.key === key)?.label ?? ""
  if (a.op === "merge") return t.change.merge(label(a.from), label(a.into))
  if (a.op === "split") return t.change.split(a.value, groups.find((g) => g.variants.some((v) => v.text === a.value))?.label ?? "")
  return t.change.verdict(label(a.group), a.verdict)
}

function VoteCard({ r, t, gm, store }: { r: ResultsView; t: Texts; gm: boolean; store: RoomStore }) {
  const c = r.challenge!
  const { busy, run, error } = useAction(t)
  const text = c.op === "merge" ? t.change.merge(c.a, c.b!) : c.op === "split" ? t.change.split(c.a, c.b!) : t.change.verdict(c.a, c.verdict!)
  const vote = (yes: boolean) => run(() => store.act({ action: "vote", challenge: c.id, yes }))
  return (
    <div className="card vote" role="group" aria-label={t.contest}>
      <p className="hint">{t.challengeBy(c.by)}</p>
      <h2>{text}</h2>
      <div className="row">
        <button className={`secondary ${c.myVote === true ? "chosen" : ""}`} aria-pressed={c.myVote === true} disabled={busy} onClick={() => vote(true)}>{t.agree} ({c.yes})</button>
        <button className={`secondary ${c.myVote === false ? "chosen" : ""}`} aria-pressed={c.myVote === false} disabled={busy} onClick={() => vote(false)}>{t.disagree} ({c.no})</button>
      </div>
      <p className="hint">{t.votesCast(c.yes + c.no, c.voters)}</p>
      {error}
      {gm && <button className="quiet" disabled={busy} onClick={() => run(() => store.act({ action: "closeVote", challenge: c.id }))}>{t.closeVote}</button>}
    </div>
  )
}

/** The answers, grouped. With `onAction`, tapping a group shows what can be changed about it. */
function Groups({ r, t, players, busy, onAction }: { r: ResultsView; t: Texts; players: PlayerView[]; busy: boolean; onAction?: (a: JudgeAction) => void }) {
  const [openKey, setOpenKey] = useState<string | null>(null)
  const [from, setFrom] = useState<string | null>(null)
  const groups = r.groups!
  const merging = onAction && groups.find((g) => g.key === from)
  const send = (a: JudgeAction) => {
    setFrom(null)
    setOpenKey(null)
    onAction!(a)
  }
  const verdicts: Verdict[] = r.question.kind === "reverse" ? ["ok", "wrong", "forbidden"] : ["ok", "forbidden"]
  const text = !r.question.options
  return (
    <>
      {merging && (
        <div className="card merging" role="status">
          <p>{t.mergeInto(merging.label)}</p>
          <button className="quiet" onClick={() => setFrom(null)}>{t.cancel}</button>
        </div>
      )}
      <ul className="groups">
        {groups.map((g) => {
          const open = onAction && openKey === g.key && !merging
          const face = (
            <>
              <b className="count">{g.count}</b>
              <span className="label">
                {g.label}
                {g.mine && <small> {t.yours}</small>}
                {g.variants.length > 1 && <small className="also"> {g.variants.slice(1).map((v) => v.text).join(", ")}</small>}
              </span>
              {g.verdict !== "ok" && <span className="tag">{t.verdicts[g.verdict]}</span>}
            </>
          )
          return (
            <li key={g.key} className={g.verdict !== "ok" ? "out" : ""}>
              {onAction ? (
                <button
                  className="face"
                  aria-expanded={merging ? undefined : Boolean(open)}
                  disabled={busy || merging?.key === g.key}
                  onClick={() => (merging ? send({ op: "merge", from: merging.key, into: g.key }) : setOpenKey(open ? null : g.key))}
                >
                  {face}
                </button>
              ) : (
                <div className="face">{face}</div>
              )}
              {open && (
                <div className="edit">
                  <div className="seg">
                    {verdicts.map((v) => (
                      <button key={v} className={g.verdict === v ? "on" : ""} aria-pressed={g.verdict === v} onClick={() => g.verdict !== v && send({ op: "verdict", group: g.key, verdict: v })}>
                        {t.verdicts[v]}
                      </button>
                    ))}
                  </div>
                  {text && groups.length > 1 && <button className="secondary" onClick={() => (setFrom(g.key), setOpenKey(null))}>{t.merge}</button>}
                  {g.variants.length > 1 &&
                    g.variants.map((v) => (
                      <div className="variant" key={v.text}>
                        <span>{v.text} ({v.count})</span>
                        <button className="quiet" onClick={() => send({ op: "split", value: v.text })}>{t.split}</button>
                      </div>
                    ))}
                </div>
              )}
              {g.players && <People list={g.players} players={players} />}
            </li>
          )
        })}
        {r.blankPlayers && r.blankPlayers.length > 0 && (
          <li className="out">
            <div className="face"><b className="count">{r.blankPlayers.length}</b><span className="label">{t.blank}</span></div>
            <People list={r.blankPlayers} players={players} />
          </li>
        )}
      </ul>
    </>
  )
}

function People({ list, players }: { list: { id: string; points: number; power: boolean }[]; players: PlayerView[] }) {
  return (
    <ul className="people">
      {list.map((x) => (
        <li key={x.id}>
          {players.find((p) => p.id === x.id)?.name} {x.power && <span className="bolt" role="img" aria-label="Power-Up"><Bolt /></span>} <b>{signed(x.points)}</b>
        </li>
      ))}
    </ul>
  )
}

/** The leader's sheep has the most wool and the last one is shorn. */
export function Scoreboard({ scores, players, t, gains, black }: { scores: Score[]; players: PlayerView[]; t: Texts; gains?: boolean; black?: boolean }) {
  const top = Math.max(...scores.map((s) => s.total))
  const low = Math.min(...scores.map((s) => s.total))
  return (
    <>
      <h3>{t.scoreboard}</h3>
      <ol className="players scores">
        {scores.map((s) => {
          const p = players.find((x) => x.id === s.id)!
          return (
            <li key={s.id} className={p.me ? "me" : ""}>
              <b className="place">{s.place}</b>
              <Sheep size={46} black={black} progress={top === low ? 1 : (s.total - low) / (top - low)} />
              <span className="who">{p.name}</span>
              {gains && <span className="gain">{signed(s.gain)}</span>}
              <b className="total">{signed(s.total).replace("+", "")}</b>
            </li>
          )
        })}
      </ol>
    </>
  )
}

export function Final({ final, players, t }: { final: FinalView; players: PlayerView[]; t: Texts }) {
  const name = (id: string) => players.find((p) => p.id === id)!.name
  const winners = final.scores.filter((s) => s.place === 1).map((s) => name(s.id))
  return (
    <>
      <div className="hero">
        <Sheep size={220} crown />
        <h1 className="winner">{t.winner(winners)}</h1>
      </div>
      <Scoreboard scores={final.scores} players={players} t={t} />
      <h3>{t.everyAnswer}</h3>
      {final.questions.map((q, i) => (
        <details key={q.id} className="card">
          <summary>{i + 1}. {q.text} <small>{q.multiplier}x{q.kind === "reverse" ? ` · ${t.reverse}` : ""}</small></summary>
          <ul className="answers">
            {[...q.answers].sort((a, b) => b.points - a.points).map((a) => (
              <li key={a.player}>
                <span><b>{name(a.player)}</b> {a.text || t.blank} {a.power && <span className="bolt" role="img" aria-label="Power-Up"><Bolt /></span>}</span>
                <b>{signed(a.points)}</b>
              </li>
            ))}
          </ul>
        </details>
      ))}
    </>
  )
}
