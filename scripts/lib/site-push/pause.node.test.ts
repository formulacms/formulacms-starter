import { readFileSync } from "node:fs"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { expect, test } from "vitest"
import { assertPaused, PAUSE_TEXT, pausedServer } from "./pause"

test("closes only the public builders of the server file that Convex generates today", () => {
  const source = readFileSync("convex/_generated/server.js", "utf8")
  const paused = pausedServer(source)
  expect(paused.match(/SITE_PAUSED/g)).toHaveLength(2)
  for (const open of ["query", "internalQuery", "internalMutation", "internalAction", "httpAction"])
    expect(paused).toContain(`export const ${open} = ${open}Generic;`)
  expect(() => pausedServer(source.replaceAll("mutationGeneric;", "other;"))).toThrow("exactly once")
  expect(() => pausedServer(`${source}\nexport const action = actionGeneric;`)).toThrow("exactly once")
})

test.each([
  { answer: { status: "error", errorMessage: "x", errorData: { code: "SITE_PAUSED" }, logLines: [] }, closed: true },
  { answer: { status: "error", errorMessage: "ArgumentValidationError", logLines: [] }, closed: false },
  { answer: { status: "success", value: null, logLines: [] }, closed: false },
  { answer: { status: "error", errorMessage: "x", errorData: { code: "OTHER" }, logLines: [] }, closed: false },
])("counts the site as closed only after the answer SITE_PAUSED: $answer", async ({ answer, closed }) => {
  const server = createServer((_request, response) => {
    response.writeHead(answer.status === "success" ? 200 : 560, { "content-type": "application/json" }).end(JSON.stringify(answer))
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  try {
    const result = assertPaused(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)
    if (closed) await expect(result).resolves.toBeUndefined()
    else await expect(result).rejects.toThrow("Saving and messages could not be turned off.")
  } finally { server.close() }
})

test("the line about late changes speaks of one or more", () => {
  expect(PAUSE_TEXT.late({ pages: 0, messages: 1 }, "/b.zip")).toBe("1 message was saved after you reviewed the changes. Its only copy is in /b.zip.")
  expect(PAUSE_TEXT.late({ pages: 2, messages: 1 }, "/b.zip")).toBe("2 pages and 1 message were saved after you reviewed the changes. Their only copy is in /b.zip.")
})
