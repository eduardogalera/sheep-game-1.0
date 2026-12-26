import "@fontsource-variable/figtree/index.css"
import "@fontsource-variable/grandstander/index.css"
import { createRoot } from "react-dom/client"
import { App } from "./App"
import { noteError } from "./Report"
import "./style.css"

addEventListener("error", (e) => noteError(e.message))
addEventListener("unhandledrejection", (e) => noteError(String(e.reason)))
createRoot(document.getElementById("root")!).render(<App />)
