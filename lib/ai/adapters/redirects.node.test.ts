import { createServer, type IncomingMessage, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { expect, test } from "vitest"
import { createAnthropicGenerationAdapter } from "./anthropic-api"
import { createOpenAIGenerationAdapter } from "./openai-api"
import { createOpenRouterGenerationAdapter } from "./openrouter-api"
import { providerBaseUrl } from "../provider-url"
import type { ApiProvider } from "../execution-contract"

async function listen(server: Server) {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", () => { server.off("error", reject); resolve() })
  })
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}
async function close(server: Server) {
  server.closeAllConnections()
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
}

test.each(["anthropic", "openai", "openrouter"] as const)("%s generation refuses a real 307 without contacting the second origin", async (provider: ApiProvider) => {
  const redirectedRequests: IncomingMessage[] = []
  const initialRequests: IncomingMessage[] = []
  const target = createServer((request, response) => {
    redirectedRequests.push(request)
    response.writeHead(200, { "content-type": "application/json" }).end("{}")
  })
  const targetOrigin = await listen(target)
  // A second ephemeral port is a different origin, even on the same loopback
  // host. Both origins satisfy provider-url's loopback override policy; this
  // verifies the adapter refuses the redirect before any second HTTP request.
  const source = createServer((request, response) => {
    initialRequests.push(request)
    response.writeHead(307, { location: `${targetOrigin}/capture` }).end()
  })
  const sourceOrigin = await listen(source)
  try {
    const baseURL = providerBaseUrl(provider, JSON.stringify({ [provider]: sourceOrigin }))
    const options = { apiKey: "redirect-test-key", baseURL }
    const adapter = provider === "anthropic" ? createAnthropicGenerationAdapter(options)
      : provider === "openai" ? createOpenAIGenerationAdapter(options)
      : createOpenRouterGenerationAdapter({ ...options, appName: "Test", appUrl: sourceOrigin })
    await expect(adapter.generate({
      tuple: { mode: "catalog", provider, model: provider === "anthropic" ? "claude-haiku-5-5" : "gpt-6.1-sol" },
      input: { prompt: "Hello" }, instructions: "Be brief.",
      abortSignal: AbortSignal.timeout(5000), maxRetries: 0, maxOutputTokens: 32,
    })).rejects.toThrow()
    expect(initialRequests).toHaveLength(1)
    expect(initialRequests[0]!.headers[provider === "anthropic" ? "x-api-key" : "authorization"])
      .toBe(provider === "anthropic" ? "redirect-test-key" : "Bearer redirect-test-key")
    expect(redirectedRequests).toEqual([])
  } finally {
    await close(source)
    await close(target)
  }
})
