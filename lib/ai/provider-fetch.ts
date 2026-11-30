/** Credential-bearing provider requests never follow a redirect. Checks,
 * catalog reads and SDK generation share this transport policy. */
export function providerFetch(
  input: Parameters<typeof globalThis.fetch>[0],
  init?: RequestInit,
  transport: typeof globalThis.fetch = globalThis.fetch
): Promise<Response> {
  return transport(input, { ...init, redirect: "error" })
}
