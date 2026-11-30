// No-JavaScript check of prerendered public pages (CF-1 item 37).
//
// React 19.2+ outlines a completed Suspense boundary once the shell plus its
// content passes 12,800 bytes: <main> then holds only the fallback and the
// page sits in <div hidden id="S:0"> until the inline $RC script runs
// (vercel/next.js#100730, #91806; facebook/react#35460). Run it against a
// production build (`next build` + `next start`, or the built HTML files):
//
//   node scripts/check-public-static-html.mjs [form:]<url-or-file> ...
//
// Each source is a URL or a file such as .next/server/app/en/contact.html.
// A `form:` prefix also requires the contact form (name, email and message
// fields) and a block heading inside <main>. The form action, hidden sourcePath
// and React key must name a stable locale-prefixed address, independent of the
// site's current default language. The page's sourceLocale supplies that prefix.
// A URL target supplies the public path; a file maps it explicitly, for example
// form:/contact=.next/server/app/en/contact.html. Both that copy and the /contact
// response must use /en/contact and p/en/contact, even if English stops being
// the default. Exits 1 on the first failure.
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"

const sources = process.argv.slice(2)
assert(
  sources.length > 0,
  "Usage: node scripts/check-public-static-html.mjs [form:]<url | /public-path=file> ..."
)
const attribute = (tag, name) => {
  const value = tag?.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1]
  return value === undefined ? undefined : decodeURI(value.replaceAll("&amp;", "&"))
}

for (const source of sources) {
  const expectForm = source.startsWith("form:")
  let target = expectForm ? source.slice(5) : source
  let address
  let html
  let headers = {}
  const isUrl = /^https?:\/\//.test(target)
  if (isUrl) address = decodeURI(new URL(target).pathname)
  else if (expectForm) {
    const mapped = target.match(/^(\/[^=]*)=(.+)$/)
    assert(mapped, `${target}: a form: file needs its public address, e.g. form:/contact=${target}`)
    ;[, address, target] = mapped
  }
  if (isUrl) {
    const response = await fetch(target, {
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
    })
    html = await response.text()
    assert.equal(response.status, 200, `${target}: HTTP ${response.status}`)
    headers = Object.fromEntries(
      ["x-nextjs-cache", "x-nextjs-prerender"].map((name) => [
        name,
        response.headers.get(name),
      ])
    )
  } else {
    html = await readFile(target, "utf8")
  }

  assert(
    !/<div hidden id="S:\d+">/.test(html),
    `${target}: a hidden streamed segment (S:n) holds page content`
  )
  const main = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/)?.[1]
  assert(main !== undefined, `${target}: no <main>`)
  assert(
    !main.includes("<!--$?-->") && !/<template id="B:\d+">/.test(main),
    `${target}: <main> holds a pending Suspense fallback`
  )
  assert(!main.includes('aria-busy="true"'), `${target}: <main> is busy`)
  if (expectForm) {
    assert(main.includes("<form"), `${target}: no <form> in <main>`)
    for (const field of [
      /<input[^>]*\bname="name"/,
      /<input[^>]*\bname="email"/,
      /<textarea[^>]*\bname="message"/,
    ]) {
      assert(field.test(main), `${target}: <main> lacks ${field.source}`)
    }
    assert(
      /\bid="[^"]+-heading"/.test(main),
      `${target}: no block heading in <main>`
    )
    const form = main.match(/<form\b[^>]*>/)?.[0]
    const hidden = (name) => attribute(main.match(new RegExp(`<input[^>]*\\bname="${name.replace("$", "\\$")}"[^>]*>`))?.[0], "value")
    const locale = hidden("sourceLocale")
    assert(locale && /^[a-z]{2,3}(?:-[A-Z0-9]{2,8})?$/.test(locale), `${target}: missing or invalid sourceLocale`)
    const prefix = `/${locale}`
    const fullPath = address === prefix ? "/" : address.startsWith(`${prefix}/`) ? address.slice(prefix.length) : address
    const formPath = `${prefix}${fullPath === "/" ? "" : fullPath}`
    assert.equal(attribute(form, "action"), formPath, `${target}: the form action is not ${formPath}`)
    assert.equal(hidden("sourcePath"), formPath, `${target}: the hidden sourcePath is not ${formPath}`)
    const key = hidden("$ACTION_KEY")
    assert.equal(key, `p${formPath}`, `${target}: $ACTION_KEY does not match ${formPath}`)
  }
  console.log(JSON.stringify({ source: target, form: expectForm, ...(address ? { address } : {}), ...headers, ok: true }))
}
