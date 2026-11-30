import { expect, test } from "vitest"
import { apiConnectionWord, type ConnectionDetails, type ConnectionWord } from "./ai-connection-status"

test.each([
  [undefined, "notSetUp"],
  [{ state: "missing" }, "notSetUp"],
  [{ state: "unchecked" }, "notChecked"],
  [{ state: "checking" }, "checking"],
  [{ state: "connected" }, "ready"],
  [{ state: "refused" }, "invalidKey"],
  [{ state: "unreachable" }, "other"],
] satisfies [ConnectionDetails | undefined, ConnectionWord][])("presents connection %j as %s", (connection, word) => {
  expect(apiConnectionWord(connection)).toBe(word)
})

test.each([
  ["credentials-rejected", "invalidKey"], ["wrong-key-type", "invalidKey"],
  ["access-refused", "accessRefused"], ["no-credit", "noCredit"],
  ["quota-exhausted", "noCredit"], ["spending-cap", "spendingLimit"],
  ["busy", "busy"], ["rate-limited", "busy"],
  ["timeout", "unreachable"], ["network", "unreachable"],
  ["request-rejected", "other"], ["resource-missing", "other"],
  ["resource-conflict", "other"], ["service-error", "other"],
] satisfies [string, ConnectionWord][])("preserves the normalized %s meaning", (issue, word) => {
  expect(apiConnectionWord({ state: "unreachable", issue })).toBe(word)
})

test("HTTP codes and past success alone do not make an unconnected provider ready", () => {
  expect(apiConnectionWord({ state: "unreachable", issue: "spending-cap", statusCode: 429, everConnected: true })).toBe("spendingLimit")
  expect(apiConnectionWord({ state: "unreachable", issue: "busy", statusCode: 429 })).toBe("busy")
  expect(apiConnectionWord({ state: "unchecked", issue: "credentials-rejected" })).toBe("notChecked")
})
