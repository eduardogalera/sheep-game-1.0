import { randomUUID } from "node:crypto"
import { beforeAll, expect, it } from "vitest"
import { GameError, handle } from "../supabase/functions/_shared/handler"
import { ApiError, type Api } from "../src/api"
import { RoomStore, type Store } from "../src/roomStore"
import { localDb } from "./localDb"

let db: Awaited<ReturnType<typeof localDb>>
beforeAll(async () => void (db = await localDb()))

/** `broken()` decides per call: "lost" never arrives, "reply" arrives but the phone never hears back. */
const phone = (user: string, broken: () => "lost" | "reply" | null = () => null): Api => ({
  async call(body) {
    const how = broken()
    if (how === "lost") throw new ApiError("network")
    try {
      const r = (await handle(db, user, structuredClone(body))).body
      if (how === "reply") throw new ApiError("network")
      return structuredClone(r)
    } catch (e) {
      throw e instanceof GameError ? new ApiError(e.message) : e
    }
  },
  watch: () => () => {},
})
const memory = (): Store => {
  const m = new Map<string, string>()
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) }
}
async function newRoom() {
  const user = randomUUID()
  const { view } = await phone(user).call({ action: "create", name: "GM", lang: "en", sample: true })
  await phone(user).call({ action: "open", code: view.code })
  return { user, code: view.code as string }
}

it("keeps every answer through a very bad connection", async () => {
  const { user, code } = await newRoom()
  let n = 0
  const s = new RoomStore(code, phone(user, () => (["lost", "reply", null] as const)[n++ % 3]), memory(), 1)
  while (!s.view) await s.refresh()
  for (const q of ["q3", "q4", "q5"]) {
    s.set(q, { value: "first" })
    void s.flush()
    s.set(q, { value: `final ${q}`, power: true })
  }
  await s.flush()
  const { view } = await phone(user).call({ action: "state", code })
  expect(Object.fromEntries(Object.entries(view.answers).map(([k, a]: any) => [k, [a.value, a.power]]))).toEqual({
    q3: ["final q3", true], q4: ["final q4", true], q5: ["final q5", true],
  })
  expect(s.saveState).toBe("saved")
})

it("restores unsent answers after a refresh, and sends them", async () => {
  const { user, code } = await newRoom()
  const storage = memory()
  let offline = false
  const a = new RoomStore(code, phone(user, () => (offline ? "lost" : null)), storage, 1)
  await a.refresh()
  offline = true
  a.set("q3", { value: "typed on the bus" })
  a.close()
  const b = new RoomStore(code, phone(user), storage, 1)
  await b.refresh()
  expect(b.answer("q3").value).toBe("typed on the bus")
  await b.flush()
  expect((await phone(user).call({ action: "state", code })).view.answers.q3.value).toBe("typed on the bus")
})

it("sends the latest words before submitting", async () => {
  const { user, code } = await newRoom()
  const s = new RoomStore(code, phone(user), memory(), 1)
  await s.refresh()
  s.set("q3", { value: "last second" })
  await s.submit()
  expect(s.me?.submitted).toBe(true)
  expect(s.answer("q3").value).toBe("last second")
})

it("an old reply that arrives late doesn't undo a newer screen", async () => {
  const { user, code } = await newRoom()
  const real = phone(user)
  let hold: Promise<void> | null = null
  let release = () => {}
  const s = new RoomStore(code, { ...real, call: async (b) => { const r = await real.call(b); if (b.action === "state" && hold) await hold; return r } }, memory(), 1)
  await s.refresh()
  hold = new Promise((r) => (release = r))
  const slow = s.refresh()
  await new Promise((r) => setTimeout(r, 30))
  await s.submit()
  release()
  await slow
  expect(s.me?.submitted).toBe(true)
})
