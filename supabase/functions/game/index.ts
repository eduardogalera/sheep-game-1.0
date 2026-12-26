import { createClient } from "npm:@supabase/supabase-js@2"
import { GameError, handle, type Db } from "../_shared/handler.ts"

const URL = Deno.env.get("SUPABASE_URL")!
const KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default
const admin = createClient(URL, KEY, { auth: { persistSession: false, autoRefreshToken: false } })

const db: Db = {
  rpc: async (name, args) => await admin.rpc(name, args),
  report: async (row) => {
    const { error } = await admin.from("reports").insert(row)
    if (error) throw new Error(error.message)
  },
}

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } })

/** Tells the room's phones to refresh. It carries no game data, and phones also check by themselves. */
async function nudge(code: string) {
  try {
    const r = await fetch(`${URL}/realtime/v1/api/broadcast`, {
      method: "POST",
      headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messages: [{ topic: `room-${code}`, event: "changed", payload: {}, private: false }] }),
    })
    if (!r.ok) console.error("broadcast", r.status)
  } catch (e) {
    console.error("broadcast", e)
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors })
  try {
    const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "")
    const { data, error } = await admin.auth.getClaims(jwt)
    const user = data?.claims
    if (error || !user?.sub || user.role !== "authenticated") return json({ error: "auth_failed" }, 401)

    const { body, changed } = await handle(db, user.sub, await req.json(), { dashboardPassword: Deno.env.get("DASHBOARD_PASSWORD") })
    if (changed) (globalThis as any).EdgeRuntime.waitUntil(nudge(changed))
    return json(body)
  } catch (e) {
    if (e instanceof GameError) return json({ error: e.message }, 400)
    console.error(e)
    return json({ error: "server_error" }, 500)
  }
})
