// A real Postgres inside Node, with the same migrations as the real project.
import { PGlite } from "@electric-sql/pglite"
import { readdirSync, readFileSync } from "node:fs"
import type { Db } from "../supabase/functions/_shared/handler"

export async function localDb(): Promise<Db & { pg: PGlite }> {
  const pg = new PGlite()
  await pg.exec("create role anon; create role authenticated; create role service_role bypassrls; grant usage on schema public to anon, authenticated, service_role;")
  const dir = new URL("../supabase/migrations/", import.meta.url)
  for (const f of readdirSync(dir).sort()) await pg.exec(readFileSync(new URL(f, dir), "utf8"))
  await pg.exec("set role service_role")
  return {
    pg,
    async rpc(name, args) {
      const keys = Object.keys(args)
      try {
        const r = await pg.query<{ v: unknown }>(
          `select ${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")}) as v`,
          keys.map((k) => (typeof args[k] === "object" ? JSON.stringify(args[k]) : args[k])),
        )
        return { data: r.rows[0].v, error: null }
      } catch (e) {
        return { data: null, error: { message: (e as Error).message, code: (e as { code?: string }).code } }
      }
    },
    async report(row) {
      await pg.query("insert into reports (room, user_id, message, details) values ($1, $2, $3, $4)", [row.room, row.user_id, row.message, JSON.stringify(row.details)])
    },
  }
}
