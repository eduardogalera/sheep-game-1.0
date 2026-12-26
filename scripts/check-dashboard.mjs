// Signs in to both published dashboards with the saved password, the way a person would. Reads only totals.
// Runs on GitHub (check-dashboard.yml), where the password is. Never prints it.
import { chromium } from "playwright-core"

const password = (process.env.DASHBOARD_PASSWORD ?? "").normalize("NFC").trim()
if (password.length < 12) throw new Error("DASHBOARD_PASSWORD is missing or too short")
const site = "https://eduardogalera.github.io/sheep-game-1.0/"
const browser = await chromium.launch({ channel: "chrome" })
let failed = false

async function check(name, path) {
  const page = await (await browser.newContext({ locale: "pt-BR", timezoneId: "America/Sao_Paulo" })).newPage()
  page.setDefaultTimeout(20_000)
  let request
  page.on("request", (r) => r.method() === "POST" && r.url().includes("/functions/v1/game") && (request = r))
  await page.goto(site + path)
  await page.fill("input[autocomplete]", password)
  await page.click("button.primary")
  const result = await Promise.race([
    page.waitForSelector(".tiles").then(() => "opens"),
    page.waitForSelector(".error").then((e) => e.textContent()),
  ]).catch(() => "no answer")
  console.log(`${name}: the page ${result === "opens" ? "opens" : `says "${result}"`}`)
  if (result !== "opens") failed = true

  // The server runs in several places; a friend in Brazil may reach another one than GitHub does.
  const { authorization, apikey } = await request.allHeaders()
  await Promise.all(["sa-east-1", "us-east-1", "eu-west-1"].map(async (region) => {
    const r = await fetch(request.url(), {
      method: "POST",
      headers: { authorization, apikey, "Content-Type": "application/json", "x-region": region },
      body: JSON.stringify({ action: "stats", password, tz: "America/Sao_Paulo" }),
      signal: AbortSignal.timeout(20_000),
    })
    const ran = r.headers.get("x-sb-edge-region")
    console.log(`${name}: server ${region} (answered from ${ran}): ${r.ok ? "opens" : (await r.json()).error}`)
    if (!r.ok) failed = true
  }))
}

await Promise.all([check("test copy", "test/dashboard/"), check("real game", "dashboard/")])
await browser.close()
process.exit(failed ? 1 : 0)
