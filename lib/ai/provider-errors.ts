import type { ApiProvider } from "./execution-contract"

/** Credential-free failure facts shared by checks, lists and generation. */
export const PROVIDER_ISSUES = [
  "credentials-rejected", "access-refused", "no-credit", "spending-cap",
  "busy", "timeout", "network", "request-rejected", "resource-missing",
  "resource-conflict", "service-error",
] as const
export type ProviderIssue = (typeof PROVIDER_ISSUES)[number]
export interface ProviderFailure {
  state: "refused" | "unreachable"
  issue: ProviderIssue
  /** Present only when an HTTP response was actually received. */
  statusCode?: number
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object"
    ? value as Record<string, unknown> : undefined
}

function facts(value: unknown): string {
  const row = record(value)
  if (!row) return ""
  const error = record(row.error) ?? row
  const details = record(error.details)
  const metadata = record(error.metadata)
  return [error.code, error.type, error.message, details?.error_code, metadata?.limit_source]
    .filter((field): field is string => typeof field === "string")
    .join(" ").toLowerCase()
}

export function providerHttpFailure(statusCode: number, payload?: unknown, provider?: ApiProvider): ProviderFailure {
  const detail = facts(payload)
  const status = { statusCode }
  if (statusCode === 401) return { ...status, state: "refused", issue: "credentials-rejected" }
  if (statusCode === 403) return { ...status, state: "refused", issue: "access-refused" }
  if (statusCode === 402) return { ...status, state: "refused", issue: "no-credit" }
  if ((statusCode === 429 || statusCode === 400) &&
      /spend[ _-]?(?:ing[ _-]?)?(?:limit|cap)|(?:budget|usage)[ _-]?limit|enforced_spend/.test(detail)) {
    return { ...status, state: "refused", issue: "spending-cap" }
  }
  if ((statusCode === 408 && provider === "anthropic") || (statusCode === 409 && provider === "openrouter")) return { ...status, state: "unreachable", issue: "busy" }
  if (statusCode === 429 && /credit_balance_exhausted/.test(detail)) return { ...status, state: "refused", issue: "no-credit" }
  if (statusCode === 408 || statusCode === 504 ||
      (statusCode >= 500 && /timeout_error/.test(detail))) {
    return { ...status, state: "unreachable", issue: "timeout" }
  }
  if (statusCode === 429 || statusCode >= 500) return { ...status, state: "unreachable", issue: "busy" }
  if (statusCode === 404) return { ...status, state: "unreachable", issue: "resource-missing" }
  if (statusCode === 409) return { ...status, state: "unreachable", issue: "resource-conflict" }
  if ([400, 412, 413, 422].includes(statusCode)) {
    return { ...status, state: "unreachable", issue: "request-rejected" }
  }
  return { ...status, state: "unreachable", issue: "service-error" }
}

export function providerFailure(error: unknown, provider?: ApiProvider): ProviderFailure {
  const row = record(error)
  const code = row?.statusCode ?? row?.status
  if (typeof code === "number" && Number.isInteger(code) && code >= 400 && code <= 599) {
    let payload = row?.data ?? row
    if (typeof row?.responseBody === "string") {
      try { payload = JSON.parse(row.responseBody) } catch { /* use parsed SDK data */ }
    }
    return providerHttpFailure(code, payload, provider)
  }
  const timeout = ["AbortError", "TimeoutError", "APITimeoutError"].includes(String(row?.name)) ||
    row?.code === "ETIMEDOUT"
  return { state: "unreachable", issue: timeout ? "timeout" : "network" }
}

export class ProviderRequestError extends Error {
  constructor(readonly failure: ProviderFailure) {
    super(`Provider request failed: ${failure.issue}`)
  }
}

export async function responseFailure(response: Response, provider?: ApiProvider): Promise<ProviderFailure> {
  let payload: unknown
  try { payload = await response.json() } catch { /* status still available */ }
  return providerHttpFailure(response.status, payload, provider)
}
