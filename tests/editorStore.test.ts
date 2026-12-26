import { expect, it } from "vitest"
import { ApiError, type Api } from "../src/api"
import { EditorStore } from "../src/editorStore"

const round = (text: string) => [{ id: "r", multiplier: 1, questions: [{ id: "q", kind: "sheep" as const, text }] }]
const memory = () => {
  const m = new Map<string, string>()
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }
}
/** A server that follows the same version rule as edit_questions. */
function server(broken: () => boolean = () => false) {
  const s = { rounds: round("start"), version: 1 }
  const api: Api = {
    async call(b: any) {
      const lost = broken()
      if (b.action === "state") return { view: { draft: structuredClone(s) } }
      if (JSON.stringify(b.rounds) !== JSON.stringify(s.rounds)) {
        if (b.version !== s.version) throw new ApiError("edited_elsewhere")
        s.rounds = structuredClone(b.rounds)
        s.version++
      }
      if (lost) throw new ApiError("network") // saved, but the phone never hears back
      return { version: s.version }
    },
    watch: () => () => {},
  }
  return { s, api }
}

it("keeps the questions through lost replies", async () => {
  let n = 0
  const { s, api } = server(() => n++ % 2 === 0)
  const e = new EditorStore("X", structuredClone(s), api, memory(), 1)
  e.set(round("one"))
  await e.flush()
  e.set(round("two"))
  await e.flush()
  expect(s.rounds[0].questions[0].text).toBe("two")
  expect(e.saveState).toBe("saved")
  expect(e.notice).toBeNull()
})

it("restores unsent questions after a refresh", async () => {
  const { s, api } = server()
  const storage = memory()
  const a = new EditorStore("X", structuredClone(s), api, storage, 1)
  a.set(round("unsent"))
  a.close()
  const b = new EditorStore("X", structuredClone(s), api, storage, 1)
  expect(b.rounds[0].questions[0].text).toBe("unsent")
  await b.flush()
  expect(s.rounds[0].questions[0].text).toBe("unsent")
})

it("typing while a save is lost keeps the newest text", async () => {
  let first = true
  const { s, api } = server(() => first && !(first = false))
  const e = new EditorStore("X", structuredClone(s), api, memory(), 1)
  e.set(round("one"))
  const saving = e.flush()
  e.set(round("newer"))
  await saving
  await e.flush()
  expect(e.rounds[0].questions[0].text).toBe("newer")
  expect(s.rounds[0].questions[0].text).toBe("newer")
})

it("a refresh right after a lost reply keeps the newest text", async () => {
  let first = true
  const { s, api } = server(() => first && !(first = false))
  const storage = memory()
  const a = new EditorStore("X", structuredClone(s), api, storage, 1000)
  a.set(round("one"))
  void a.flush()
  await new Promise((r) => setTimeout(r, 10))
  a.set(round("newer"))
  a.close()
  const b = new EditorStore("X", structuredClone(s), api, storage, 1)
  await b.flush()
  expect(b.notice).toBeNull()
  expect(s.rounds[0].questions[0].text).toBe("newer")
})

it("shows the newer questions when another phone changed them", async () => {
  const { s, api } = server()
  const e = new EditorStore("X", structuredClone(s), api, memory(), 1)
  s.rounds = round("from the other phone")
  s.version = 5
  e.set(round("old tab"))
  await e.flush()
  expect(e.notice).toBe("edited_elsewhere")
  expect(e.rounds[0].questions[0].text).toBe("from the other phone")
})
