import react from "@vitejs/plugin-react"
import type { Plugin } from "vite"
import { defineConfig } from "vitest/config"

/** `npm run dev`: the real server logic and a real Postgres, all on this computer. */
function localServer(): Plugin {
  return {
    name: "local-server",
    async configureServer(server) {
      const { localDb } = await server.ssrLoadModule("/tests/localDb.ts")
      const { handle, GameError } = await server.ssrLoadModule("/supabase/functions/_shared/handler.ts")
      const db = await localDb()
      server.middlewares.use("/api", async (req, res) => {
        let raw = ""
        for await (const chunk of req) raw += chunk
        res.setHeader("Content-Type", "application/json")
        try {
          res.end(JSON.stringify((await handle(db, String(req.headers["x-user"]), JSON.parse(raw), { dashboardPassword: "local-password" })).body))
        } catch (e) {
          const known = e instanceof GameError
          if (!known) console.error(e)
          res.statusCode = known ? 400 : 500
          res.end(JSON.stringify({ error: known ? (e as Error).message : "server_error" }))
        }
      })
    },
  }
}

export default defineConfig(({ mode }) => ({
  base: "./",
  plugins: [react(), ...(mode === "offline" ? [localServer()] : [])],
  build: { rollupOptions: { input: ["index.html", "dashboard/index.html"] } },
  test: { include: ["tests/**/*.test.ts"] },
}))
