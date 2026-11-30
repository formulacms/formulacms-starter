"use client"

import { useSyncExternalStore } from "react"

const STORAGE_KEY = "formulacms.ai.model-favourites.v1"
const EVENT = "formulacms-ai-favourites"
function snapshot() {
  try { return localStorage.getItem(STORAGE_KEY) ?? "{}" } catch { return "{}" }
}
function subscribe(update: () => void) {
  window.addEventListener("storage", update)
  window.addEventListener(EVENT, update)
  return () => { window.removeEventListener("storage", update); window.removeEventListener(EVENT, update) }
}
export function readModelFavourites(raw: string, provider: string): string[] {
  try {
    const data: unknown = JSON.parse(raw)
    if (!data || typeof data !== "object") return []
    const ids: unknown = (data as Record<string, unknown>)[provider]
    return Array.isArray(ids) ? [...new Set(ids.filter((id): id is string => typeof id === "string"))] : []
  } catch { return [] }
}
/** Browser-local preferences; no key, provider response or assistant draft is stored. */
export function useModelFavourites(provider: string) {
  const raw = useSyncExternalStore(subscribe, snapshot, () => "{}")
  const favourites = readModelFavourites(raw, provider)
  function toggle(model: string) {
    try {
      const current = snapshot()
      const parsed: unknown = JSON.parse(current)
      const data = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {}
      const ids = readModelFavourites(current, provider)
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...data, [provider]: ids.includes(model) ? ids.filter((id) => id !== model) : [...ids, model] }))
      window.dispatchEvent(new Event(EVENT))
    } catch { /* Private browsing can refuse storage; selection remains usable. */ }
  }
  return { favourites, toggle }
}
