import type { ApiProvider } from "./execution-contract"

const ORIGINS: Record<ApiProvider, string> = {
  openrouter: "https://openrouter.ai",
  anthropic: "https://api.anthropic.com",
  openai: "https://api.openai.com",
}

/** One explicit, server-supplied override map. Invalid maps are rejected in
 * their entirety; neither environment discovery nor remote URLs are allowed. */
export function providerBaseUrl(provider: ApiProvider, overrideJson?: string): string {
  let origin = ORIGINS[provider]
  if (overrideJson) {
    try {
      const map: unknown = JSON.parse(overrideJson)
      if (!map || typeof map !== "object" || Array.isArray(map)) throw new Error("Invalid map")
      const entries = Object.entries(map)
      for (const [name, value] of entries) {
        if (!Object.hasOwn(ORIGINS, name) || typeof value !== "string" ||
            !/^http:\/\/(127\.0\.0\.1|localhost):[0-9]+$/.test(value)) {
          throw new Error("Invalid origin")
        }
        const url = new URL(value)
        if (url.username || url.password || url.pathname !== "/" || url.search || url.hash ||
            Number(value.slice(value.lastIndexOf(":") + 1)) < 1) throw new Error("Invalid origin")
      }
      const value = (map as Partial<Record<ApiProvider, string>>)[provider]
      if (value) origin = new URL(value).origin
    } catch {
      // Rejected overrides never change production destinations.
    }
  }
  return `${origin}${provider === "openrouter" ? "/api/v1" : "/v1"}`
}
