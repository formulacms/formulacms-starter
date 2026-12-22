import { providerFetch } from "../../lib/ai/provider-fetch"
import type { ApiProvider } from "../../lib/ai/execution-contract"
import { buildCatalogModel, catalogFromEntries, parseAnthropicModels, parseOpenAiModels, anthropicNextPage, type CatalogModel, type ModelCatalog, type VendorModel } from "../../lib/ai/model-catalog"
import { parseOpenRouterRows } from "../../lib/ai/openrouter-catalog"
import { providerBaseUrl } from "../../lib/ai/provider-url"
import { ProviderRequestError, providerFailure, responseFailure } from "../../lib/ai/provider-errors"

/** The local lane proves membership with its own credential. It never certifies
 * a backend connection or sends a local key to Convex. Prices remain subject to
 * the existing independent server accounting admission. Nothing is persisted. */
export async function fetchLocalApiModelCatalog(provider: ApiProvider, key: string, accountingCatalog: ModelCatalog, options: { fetch?: typeof fetch; signal?: AbortSignal } = {}): Promise<ModelCatalog> {
  const base = providerBaseUrl(provider)
  const headers: Record<string, string> = provider === "anthropic" ? { "x-api-key": key, "anthropic-version": "2026-10-21" } : { authorization: `Bearer ${key}` }
  const signal = options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000)
  async function get(path: string) {
    try {
      const response = await providerFetch(`${base}${path}`, { headers, signal, cache: "no-store" }, options.fetch)
      if (!response.ok) throw new ProviderRequestError(await responseFailure(response, provider))
      return await response.json() as unknown
    } catch (error) {
      if (error instanceof ProviderRequestError) throw error
      throw new ProviderRequestError(providerFailure(error, provider))
    }
  }
  let entries: CatalogModel[]
  if (provider === "openrouter") {
    await get("/key")
    entries = parseOpenRouterRows(await get("/models/user?output_modalities=all"), { includeAll: true }).map((row) => buildCatalogModel({ provider, model: row.modelId, openRouterRow: { ...row, syncedAt: Date.now() }, hasLiveList: true }))
  } else {
    const rows: VendorModel[] = []
    if (provider === "openai") rows.push(...parseOpenAiModels(await get("/models"), { includeAll: true }))
    else {
      let after: string | undefined
      for (let page = 0; page < 3; page++) {
        const params = new URLSearchParams({ limit: "1000" })
        for (const lifecycle of ["active", "deprecated", "retired"]) params.append("lifecycle[]", lifecycle)
        if (after) params.set("after_id", after)
        const body = await get(`/models?${params}`)
        rows.push(...parseAnthropicModels(body))
        after = anthropicNextPage(body)
        if (!after) break
      }
      if (after || rows.length > 500) throw new ProviderRequestError({ state: "unreachable", issue: "service-error" })
    }
    entries = rows.map((row) => buildCatalogModel({ provider, model: row.modelId, vendorRow: row, hasLiveList: true }))
  }
  return catalogFromEntries(entries.map((entry) => {
    const accounted = accountingCatalog.get(provider, entry.model)
    return { ...entry, ...(entry.capability ? {} : accounted?.capability ? { capability: accounted.capability, capabilitySource: accounted.capabilitySource } : {}), ...(accounted?.price ? { price: accounted.price, priceSource: accounted.priceSource } : {}) }
  }))
}
