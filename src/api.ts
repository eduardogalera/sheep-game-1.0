import { createClient, type SupabaseClient } from "@supabase/supabase-js"

/** `code` is a reason from the server, or "network" when it couldn't be reached. */
export class ApiError extends Error {
  code: string
  constructor(code: string) {
    super(code)
    this.code = code
  }
  get temporary() {
    return this.code === "network" || this.code === "server_error"
  }
}

export interface Api {
  call(body: Record<string, unknown>): Promise<any>
  /** Runs `onChange` when something happens in the room. Returns a function that stops it. */
  watch(code: string, onChange: () => void): () => void
}

async function post(url: string, headers: Record<string, string>, body: unknown) {
  let status: number, data: any
  try {
    const r = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(12_000),
    })
    status = r.status
    data = await r.json()
  } catch {
    throw new ApiError("network")
  }
  if (status >= 400) throw new ApiError(typeof data?.error === "string" ? data.error : "server_error")
  return data
}

export function localApi(): Api {
  const user = (localStorage["sheep:user"] ??= crypto.randomUUID())
  return { call: (body) => post("/api", { "x-user": user }, body), watch: () => () => {} }
}

export function onlineApi(url: string, key: string): Api {
  const sb: SupabaseClient = createClient(url, key)
  let signingIn: Promise<string> | null = null
  // One sign-in at a time: two at once would create two different players.
  const token = () =>
    (signingIn ??= (async () => {
      const { data } = await sb.auth.getSession()
      if (data.session) return data.session.access_token
      const { data: created, error } = await sb.auth.signInAnonymously()
      if (error || !created.session) throw new ApiError(error?.status === 429 ? "too_many_sign_ins" : "network")
      return created.session.access_token
    })().finally(() => (signingIn = null)))
  return {
    call: async (body) => post(`${url}/functions/v1/game`, { apikey: key, Authorization: `Bearer ${await token()}` }, body),
    watch(code, onChange) {
      const channel = sb.channel(`room-${code}`).on("broadcast", { event: "changed" }, onChange).subscribe()
      return () => void sb.removeChannel(channel)
    },
  }
}
