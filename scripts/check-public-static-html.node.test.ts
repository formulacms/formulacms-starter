import { spawnSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, expect, test } from "vitest"

// Post-fix default-language markup keeps a stable prefixed posting address.
// The public address can change without changing any of the three form values.
const BUILD_TIME_FORM = `<form noValidate="" aria-labelledby="_R_56hbsnqj9fivb_-title" aria-describedby="_R_56hbsnqj9fivb_-description" action="/en/contact" encType="multipart/form-data" method="POST"><input type="hidden" name="$ACTION_REF_1"/><input type="hidden" name="$ACTION_1:0" value="{&quot;id&quot;:&quot;60f7fae5bd3c7640a537184b94c1c0054c73790d19&quot;,&quot;bound&quot;:&quot;$@1&quot;}"/><input type="hidden" name="$ACTION_1:1" value="[{&quot;status&quot;:&quot;idle&quot;}]"/><input type="hidden" name="$ACTION_KEY" value="p/en/contact"/><input type="hidden" name="form" value="contact"/><input type="hidden" name="sourcePath" value="/en/contact"/><input type="hidden" name="sourceLocale" value="en"/><input type="text" maxLength="500" tabindex="-1" autoComplete="off" aria-hidden="true" name="x_f7k2"/><div><div><label for="_R_56hbsnqj9fivb_-name"><span>Name</span> (<!-- -->required<!-- -->)</label><div><input id="_R_56hbsnqj9fivb_-name" required="" maxLength="120" minLength="1" aria-invalid="false" type="text" autoComplete="name" name="name" value=""/></div></div><div><label for="_R_56hbsnqj9fivb_-email"><span>Email</span> (<!-- -->required<!-- -->)</label><div><input id="_R_56hbsnqj9fivb_-email" required="" maxLength="254" aria-invalid="false" type="email" autoComplete="email" name="email" value=""/></div></div><div><label for="_R_56hbsnqj9fivb_-message"><span>Message</span> (<!-- -->required<!-- -->)</label><p id="_R_56hbsnqj9fivb_-message-requirements">at least 10 characters</p><div><textarea id="_R_56hbsnqj9fivb_-message" name="message" required="" maxLength="5000" minLength="10" aria-invalid="false" aria-describedby="_R_56hbsnqj9fivb_-message-requirements" rows="5"></textarea></div></div></div><button type="submit" aria-busy="false"><span>Send message</span></button></form>`
const page = (form: string, locale = "en") =>
  `<!DOCTYPE html><html lang="${locale}"><body><main><section aria-labelledby="b1-heading"><h2 id="b1-heading">Contact us</h2>${form}</section></main></body></html>`

const dir = mkdtempSync(join(tmpdir(), "public-static-html-"))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
const write = (name: string, html: string) => {
  const file = join(dir, name)
  writeFileSync(file, html)
  return file
}
const check = (...args: string[]) =>
  spawnSync(process.execPath, ["scripts/check-public-static-html.mjs", ...args], { encoding: "utf8" })

test.each(["en", "fr"])("%s markup keeps its prefixed form address for either default", (locale) => {
  const form = BUILD_TIME_FORM.replaceAll("/en/contact", `/${locale}/contact`).replace('name="sourceLocale" value="en"', `name="sourceLocale" value="${locale}"`)
  const file = write(`${locale}.html`, page(form, locale))
  const result = check(`form:/contact=${file}`, `form:/${locale}/contact=${file}`)
  expect(result.stderr).toBe("")
  expect(result.status).toBe(0)
  expect(result.stdout.trim().split("\n").map((line) => JSON.parse(line).address)).toEqual(["/contact", `/${locale}/contact`])
})

test.each([
  ["action", BUILD_TIME_FORM.replace('action="/en/contact"', 'action="/contact"'), "the form action is not /en/contact"],
  ["sourcePath", BUILD_TIME_FORM.replace('value="/en/contact"', 'value="/contact"'), "the hidden sourcePath is not /en/contact"],
  ["React state key", BUILD_TIME_FORM.replace('value="p/en/contact"', 'value="p/contact"'), "$ACTION_KEY does not match /en/contact"],
  ["missing React key", BUILD_TIME_FORM.replace('<input type="hidden" name="$ACTION_KEY" value="p/en/contact"/>', ""), "$ACTION_KEY does not match /en/contact"],
  ["missing locale", BUILD_TIME_FORM.replace('name="sourceLocale" value="en"', 'name="sourceLocale" value=""'), "missing or invalid sourceLocale"],
])("a %s that cannot survive a default-language change fails", (name, form, message) => {
  const result = check(`form:/contact=${write(`${name.replaceAll(" ", "-")}.html`, page(form))}`)
  expect(result.status).toBe(1)
  expect(result.stderr).toContain(message)
})

test.each(["en", "fr"])("%s home form has no trailing slash in its stable address", (locale) => {
  const form = BUILD_TIME_FORM.replaceAll("/en/contact", `/${locale}`).replace('name="sourceLocale" value="en"', `name="sourceLocale" value="${locale}"`)
  const file = write(`${locale}-home.html`, page(form, locale))
  expect(check(`form:/=${file}`, `form:/${locale}=${file}`).status).toBe(0)
})

test("a form: file without its public address fails instead of skipping the check", () => {
  const result = check(`form:${write("unmapped.html", page(BUILD_TIME_FORM))}`)
  expect(result.status).toBe(1)
  expect(result.stderr).toContain("a form: file needs its public address")
})
