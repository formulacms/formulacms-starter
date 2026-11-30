import { providerFetch } from "./provider-fetch"
import type { ApiProvider } from "./execution-contract"
import { providerBaseUrl } from "./provider-url"
import { providerFailure, responseFailure, type ProviderIssue } from "./provider-errors"

export type AiConnectionMethod = "api-key"

/** How a local tool is signed in: the owner's plan, an API key, or not verified. */
export type LocalToolSignInMethod = "plan" | "api-key" | "unknown"

export type AiConnectionIssue = ProviderIssue
  | "missing-key"
  | "missing-cli"
  | "signed-out"
  | "credentials-rejected"
  | "wrong-key-type"
  | "quota-exhausted"
  | "rate-limited"
  | "timeout"
  | "network"
  | "service-error"
  | "command-failed"

export type AiConnectionCheck = (
  | { state: "authenticated"; method: AiConnectionMethod }
  | { state: "not-configured"; issue: AiConnectionIssue }
  | { state: "invalid"; issue: AiConnectionIssue }
  | { state: "unreachable"; issue: AiConnectionIssue }
) & { statusCode?: number }

export type ApiConnectionIssue = ProviderIssue | "missing-key" | "wrong-key-type" | "quota-exhausted"
export type ApiConnectionCheck =
  | { state: "authenticated"; method: "api-key"; statusCode?: number }
  | { state: "not-configured"; issue: ApiConnectionIssue; statusCode?: number }
  | { state: "invalid"; issue: ApiConnectionIssue; statusCode?: number }
  | { state: "unreachable"; issue: ApiConnectionIssue; statusCode?: number }

/** A local tool's status: like an API check, with its sign-in method. */
export type LocalToolConnectionCheck =
  | Exclude<AiConnectionCheck, { state: "authenticated" }>
  | { state: "authenticated"; method: LocalToolSignInMethod }

export type AiConnectionStatus =
  | { state: "off" }
  | { state: "configured"; method: "api-key" }
  | { state: "checking" }
  | AiConnectionCheck
  | LocalToolConnectionCheck

export type FetchLike = typeof fetch

const API_CHECKS: Record<
  ApiProvider,
  (apiKey: string, baseUrl: string) => { url: string; headers: Record<string, string> }
> = {
  openrouter: (apiKey, baseUrl) => ({
    url: `${baseUrl}/key`,
    headers: { Authorization: `Bearer ${apiKey}` },
  }),
  anthropic: (apiKey, baseUrl) => ({
    url: `${baseUrl}/models?limit=1`,
    headers: {
      "anthropic-version": "2023-06-01",
      "x-api-key": apiKey,
    },
  }),
  openai: (apiKey, baseUrl) => ({
    url: `${baseUrl}/models`,
    headers: { Authorization: `Bearer ${apiKey}` },
  }),
}

const DEFAULT_TIMEOUT_MS = 5_000

/**
 * Validate one API credential without generating content. Provider response
 * bodies are never returned or included in errors; only this normalized state
 * crosses into Settings.
 */
export async function validateApiConnection(
  provider: ApiProvider,
  apiKey: string | undefined,
  options: { fetch?: FetchLike; timeoutMs?: number; overrideJson?: string } = {}
): Promise<ApiConnectionCheck> {
  const credential = apiKey?.trim()
  if (!credential) return { state: "not-configured", issue: "missing-key" }

  const request = API_CHECKS[provider](credential, providerBaseUrl(provider, options.overrideJson))
  const controller = new AbortController()
  const timeout = setTimeout(
    () => controller.abort(),
    options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  )

  try {
    const response = await providerFetch(request.url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        ...request.headers,
      },
      cache: "no-store",
      signal: controller.signal,
    }, options.fetch)

    if (response.ok) {
      if (provider === "openrouter") {
        const issue = await openRouterKeyIssue(response)
        if (issue) return { state: "invalid", issue }
      }
      return { state: "authenticated", method: "api-key" }
    }
    const failure = await responseFailure(response, provider)
    return {
      state: failure.state === "refused" ? "invalid" : "unreachable",
      issue: failure.issue,
      statusCode: failure.statusCode,
    }
  } catch (error) {
    const failure = providerFailure(error, provider)
    return { state: "unreachable", issue: controller.signal.aborted ? "timeout" : failure.issue }
  } finally {
    clearTimeout(timeout)
  }
}

async function openRouterKeyIssue(
  response: Response
): Promise<"wrong-key-type" | "spending-cap" | null> {
  try {
    const body = (await response.json()) as {
      data?: {
        is_management_key?: unknown
        is_provisioning_key?: unknown
        limit_remaining?: unknown
      }
    }
    const data = body.data
    if (
      data?.is_management_key === true ||
      data?.is_provisioning_key === true
    ) {
      return "wrong-key-type"
    }
    if (typeof data?.limit_remaining === "number" && data.limit_remaining <= 0) return "spending-cap"
  } catch {
    // A successful response already authenticated the credential. Treat an
    // unfamiliar optional metadata shape as authenticated, not as a failure.
  }
  return null
}
