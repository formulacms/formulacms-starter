import { ConvexHttpClient } from "convex/browser"
import { makeFunctionReference } from "convex/server"
import { backendUrl } from "./target"

export type PublicConfig = { defaultLocale: string; enabledLocales: string[]; publicLocales?: string[]; siteUrl: string; onboardingCompletedAt?: number | null }
export type PageCheckOptions = {
  backendUrl: string
  env: NodeJS.ProcessEnv
  deploymentUrl: string | null
  loadConfig?: (backend: string) => Promise<unknown>
  fetchPage?: typeof fetch
}

export class PageCheckError extends Error {
  constructor(readonly check: string, message: string, readonly kind: "non-public" | "other" = "other",
    readonly finalPage?: { path: string; origin: string }) {
    super(message)
  }
}

async function publicConfig(url: string): Promise<unknown> {
  const client = new ConvexHttpClient(url, { logger: false })
  return client.query(makeFunctionReference<"query">("cms/settings:getSiteConfig"), {})
}

export async function checkPages(options: PageCheckOptions): Promise<void> {
  let config: PublicConfig
  try { config = await (options.loadConfig ?? publicConfig)(options.backendUrl) as PublicConfig }
  catch {
    await checkHomeBeforeLanguageError(undefined, options, false)
    throw new PageCheckError("public-languages", "Could not read public languages for the page checks.")
  }
  const notSetUp = config?.onboardingCompletedAt === null
  if (!config || typeof config.defaultLocale !== "string" || !Array.isArray(config.enabledLocales) ||
    !config.enabledLocales.length || !config.enabledLocales.includes(config.defaultLocale) ||
    config.enabledLocales.some((locale) => typeof locale !== "string" || !/^[a-zA-Z0-9]+(?:-[a-zA-Z0-9]+)*$/.test(locale))) {
    await checkHomeBeforeLanguageError(config, options, notSetUp)
    throw new PageCheckError("public-languages", "The restored public languages are invalid. Page checks did not pass.")
  }
  // The invoking app can have a development site URL in .env.local. With no
  // saved public origin, check the deployment we just published instead.
  let site: string
  try { site = backendUrl(config.siteUrl || options.deploymentUrl || options.env.NEXT_PUBLIC_SITE_URL) }
  catch (error) { throw new PageCheckError("public-site", (error as Error).message) }
  // A language without a published home page answers "not found" to visitors. A backend from before 0.8 has no such list.
  for (const locale of new Set(config.publicLocales ?? config.enabledLocales)) {
    const first = new URL(locale === config.defaultLocale ? "/" : `/${locale}`, site)
    await checkPublicHome(first, locale, options.fetchPage, notSetUp)
  }
}

async function checkHomeBeforeLanguageError(config: PublicConfig | undefined, options: PageCheckOptions, notSetUp: boolean): Promise<void> {
  try {
    const site = backendUrl(config?.siteUrl || options.deploymentUrl || options.env.NEXT_PUBLIC_SITE_URL)
    await checkPublicHome(new URL("/", site), typeof config?.defaultLocale === "string" ? config.defaultLocale : "en", options.fetchPage, notSetUp)
  } catch (error) {
    // Only a classified non-public home supersedes the original language error.
    if (error instanceof PageCheckError && error.kind === "non-public") throw error
  }
}

export async function checkPublicHome(first: URL, locale: string, fetchPage: typeof fetch = fetch, notSetUp = false): Promise<void> {
  try {
    let url = first
    const signal = AbortSignal.timeout(30_000)
    for (let hops = 0; ; hops++) {
      const response = await fetchPage(url.href, {
        redirect: "manual", cache: "no-store", signal,
      })
      await response.body?.cancel()
      if (response.status >= 200 && response.status < 300) {
        const path = notSetUp ? "/setup" : url.pathname.replace(/\/+$/, "") || "/"
        if (path === "/setup" || path === "/sign-in" || path === "/admin" || path.startsWith("/admin/")) {
          throw new PageCheckError(`home:${locale}`,
            `Public home page check failed for ${locale}: the site sent visitors to ${path} instead of a public page. Open ${first.origin} to see what visitors see. The restore is not complete.`,
            "non-public", { path, origin: first.origin })
        }
        break
      }
      if (![301, 302, 303, 307, 308].includes(response.status) || hops === 5) throw new Error()
      const location = response.headers.get("location")
      if (!location) throw new Error()
      const next = new URL(location, url)
      const alternateHost = first.hostname.startsWith("www.") ? first.hostname.slice(4) : `www.${first.hostname}`
      const www = first.protocol === "https:" && next.protocol === "https:" && first.port === next.port &&
        next.hostname === alternateHost
      if (next.username || next.password || (next.origin !== first.origin && !www)) throw new Error()
      url = next
    }
  } catch (error) {
    if (error instanceof PageCheckError) throw error
    throw new PageCheckError(`home:${locale}`, `Public home page check failed for ${locale}. The restore is not complete.`)
  }
}
