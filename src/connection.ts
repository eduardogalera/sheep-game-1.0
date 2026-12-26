import { localApi, onlineApi, type Api } from "./api"

const { VITE_SUPABASE_URL: url, VITE_SUPABASE_KEY: key, MODE } = import.meta.env
export const api: Api = MODE === "offline" ? localApi() : onlineApi(url, key)
