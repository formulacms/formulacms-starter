import type { ReactNode } from "react"
import type { ReactFormState } from "react-dom/client"
import { renderToReadableStream } from "react-dom/server"
import { expect, test, vi } from "vitest"
import { getPublicMessages } from "@/lib/i18n/public-messages"
import { BLOCK_COMPONENTS } from "@/components/blocks/block-registry"
import type { Block, BlockType } from "@/convex/lib/blocks"
import type { BlockRenderContext } from "@/lib/blocks/links"
import { createSampleBlock } from "@/lib/blocks/sample"
import { blockProfile } from "@/test-utils/block-profile"
import { FIXTURE_CONTACT_TYPE, fixtureContactRenderer } from "@/test-utils/fixture-blocks"
import type { ContactBlock } from "./contact-block"
import { CONTACT_EDITABLE_DEFAULTS } from "./contact"
const getContactFormCopy = (locale: "en" | "fr") => ({ ...getPublicMessages(locale).contactForm, ...CONTACT_EDITABLE_DEFAULTS[locale] })

// A Server Function reference as React's server renderer sees it: it carries
// $$FORM_ACTION and keeps it through bind, like a real "use server" import.
const serverReference = vi.hoisted(() => {
  const reference = (): unknown => {
    const action = Object.assign(async () => ({ status: "idle" }), {
      $$FORM_ACTION: () => ({ name: "$ACTION_ID_contact", method: "POST", encType: "multipart/form-data", data: new FormData() }),
      $$IS_SIGNATURE_EQUAL: () => true,
    })
    action.bind = reference as typeof action.bind
    return action
  }
  return reference()
})
// These tests draw what a server draws, and a server has no window.
vi.hoisted(() => { vi.stubGlobal("window", undefined) })
vi.mock("@/app/(public)/[locale]/_actions/contact", () => ({ submitContactAction: serverReference }))
vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { FIXTURE_CONTACT_TYPE, fixtureContactDef, withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  return withFixtureBlocks(await importOriginal(), { definitions: { [FIXTURE_CONTACT_TYPE]: fixtureContactDef } })
})

// Every block that shows the form: one of the test's own, and the shipped one while the site has it.
const FORM_TYPES = [FIXTURE_CONTACT_TYPE, "contact-form"]
type FormBlock = Block & ContactBlock
const drawForm = (type: string) => Reflect.get(BLOCK_COMPONENTS, type) as (block: FormBlock, ctx: BlockRenderContext) => ReactNode
const formSample = (type: string, options?: { locale?: string }) =>
  createSampleBlock(type as BlockType, options) as unknown as FormBlock
Reflect.set(BLOCK_COMPONENTS, FIXTURE_CONTACT_TYPE, await fixtureContactRenderer())

// Every served copy uses a stable locale-prefixed address, including the
// default language. Canonical GET addresses may change; these form keys do not.
test.each([["en", "/en/contact"], ["fr", "/fr/contact"]] as const)("server markup posts to the page's stable form address, never action=\"\" (%s)", async (locale, publicPath) => {
  const { ContactFormClient } = await import("./contact-form-client")
  const html = await new Response(await renderToReadableStream(<ContactFormClient thankYouMessage="Thank you" blockKey="contact-one" locale={locale} copy={getContactFormCopy(locale)} publicPath={publicPath} />)).text()
  expect(html).toMatch(new RegExp(`<form[^>]* action="${publicPath}#contact-one"`))
  expect(html).not.toMatch(/action=""/)
  expect(html).not.toMatch(/\sautofocus(?:[\s=>])/i)
  expect(html).toContain('method="POST"')
  expect(html).toMatch(/<button[^>]*type="submit"/)
  expect(html).toContain(`<input type="hidden" name="$ACTION_KEY" value="p${publicPath}#contact-one"/>`)
  expect(html).toContain(`<input type="hidden" name="sourcePath" value="${publicPath}"/>`)
})

// React's postback tuple: [state, "p" + permalink, action id, bound arguments].
const postback = (state: unknown, key: string) => [state, key, "$ACTION_ID_contact", 0] as unknown as ReactFormState

// After a no-JavaScript POST, Next.js renders the page with the action's
// result as React's form state, keyed by the permalink.
test.each([
  ["en", "/en/contact", ["email", "name"]],
  ["fr", "/fr/contact", ["email", "name"]],
  ["en", "/en/contact", ["message", "email"]],
  ["fr", "/fr/contact", ["message", "email"]],
] as const)("server markup after a no-JavaScript refusal marks fields and focuses only the first (%s, %s, %j)", async (locale, publicPath, fields) => {
  const { ContactFormClient } = await import("./contact-form-client")
  const copy = getContactFormCopy(locale)
  const refusal = { status: "error", kind: "validation", fields, message: copy.formError,
    values: { name: "Ada", email: "a@b", message: "" } }
  const stream = await renderToReadableStream(<ContactFormClient thankYouMessage="Thank you" blockKey="contact-one" locale={locale} copy={copy} publicPath={publicPath} />,
    { formState: postback(refusal, `p${publicPath}#contact-one`) })
  const html = await new Response(stream).text()
  const email = html.match(/<input[^>]*name="email"[^>]*>/)?.[0] ?? ""
  expect(email).toContain('aria-invalid="true"')
  expect(email).toContain('value="a@b"')
  const describedBy = email.match(/aria-describedby="([^"]+)"/)?.[1] ?? ""
  expect(html).toContain(`<p id="${describedBy}" class="mt-stack text-caption text-destructive">${copy.emailError}</p>`)
  expect(html.match(/<input[^>]*name="name"[^>]*>/)?.[0]).toContain(`aria-invalid="${fields.some((field) => field === "name")}"`)
  const emailId = email.match(/id="([^"]+)"/)?.[1]
  expect(html).toContain(`href="#${emailId}">${copy.emailLabel}</a>`)
  const focusedControls = html.match(/<(?:input|textarea)\b[^>]*\sautofocus(?:[\s=>])[^>]*>/gi) ?? []
  expect(html.match(/\sautofocus(?:[\s=>])/gi)).toHaveLength(1)
  expect(focusedControls).toHaveLength(1)
  expect(focusedControls[0]).toContain(`name="${fields[0]}"`)
})

test.each([["en", "/en/contact"], ["fr", "/fr/contact"]] as const)("server success markup has no autofocus (%s)", async (locale, publicPath) => {
  const { ContactFormClient } = await import("./contact-form-client")
  const copy = getContactFormCopy(locale)
  const html = await new Response(await renderToReadableStream(
    <ContactFormClient thankYouMessage="Thank you" blockKey="contact-one" locale={locale} copy={copy} publicPath={publicPath} />,
    { formState: postback({ status: "success" }, `p${publicPath}#contact-one`) })).text()
  expect(html).toContain("Thank you")
  expect(html).toContain("data-contact-success")
  expect(html).not.toMatch(/<form\b/)
  expect(html).not.toMatch(/\sautofocus(?:[\s=>])/i)
})

test.each([["en", "/en/contact"], ["fr", "/fr/contact"]] as const)("server preview markup keeps Send editable without a native submission control (%s)", async (locale, publicPath) => {
  const { ContactFormClient } = await import("./contact-form-client")
  const copy = getContactFormCopy(locale)
  const html = await new Response(await renderToReadableStream(
    <ContactFormClient thankYouMessage="Thank you" blockKey="contact-one" locale={locale} copy={copy} publicPath={publicPath} preview />)).text()
  const form = html.match(/<form\b[^>]*>[\s\S]*?<\/form>/)?.[0] ?? ""
  expect(form).not.toBe("")
  expect(form).not.toMatch(/<(?:button|input)\b[^>]*type="(?:submit|image)"/i)
  const buttons = form.match(/<button\b[^>]*>/g) ?? []
  expect(buttons).toHaveLength(1)
  expect(buttons[0]).toContain('type="button"')
  expect(buttons[0]).not.toMatch(/\sdisabled(?:[\s=>])/i)
  expect(form).toContain(`${copy.submitLabel}</button>`)
  // Name and email alone block Enter submission without a submit button.
  // The text honeypot is a third blocker; readOnly is not a spec exemption.
  for (const [name, type] of [["name", "text"], ["email", "email"]]) {
    const input = form.match(new RegExp(`<input[^>]*name="${name}"[^>]*>`))?.[0] ?? ""
    expect(input).toContain(`type="${type}"`)
    expect(input).toContain('readOnly=""')
  }
})

// React drops a mismatched key. All post-fix copies use p/en/contact so a
// default-language change cannot create the previous p/contact mismatch.
test("a refusal keyed to another permalink is dropped; keyed to the page's address it is drawn", async () => {
  const { ContactFormClient } = await import("./contact-form-client")
  const copy = getContactFormCopy("en")
  const refusal = { status: "error", kind: "validation", fields: ["email"], message: copy.formError,
    values: { name: "Ada", email: "a@b", message: "Please call me back." } }
  const render = async (key: string) => new Response(await renderToReadableStream(
    <ContactFormClient thankYouMessage="Thank you" blockKey="contact-one" locale="en" copy={copy} publicPath="/en/contact" />, { formState: postback(refusal, key) })).text()
  const stale = await render("p/contact")
  expect(stale).not.toContain('aria-invalid="true"')
  expect(stale).not.toContain(copy.formError)
  expect(stale.match(/<input[^>]*name="email"[^>]*>/)?.[0]).toContain('value=""')
  const matched = await render("p/en/contact#contact-one")
  expect(matched.match(/<input[^>]*name="email"[^>]*>/)?.[0]).toContain('aria-invalid="true"')
  expect(matched.match(/<input[^>]*name="email"[^>]*>/)?.[0]).toContain('value="a@b"')
  expect(matched).toContain(copy.emailLabel)
})

// Prototype A: the public route supplies this locale-prefixed address through
// the real render context. Default changes affect canonical URLs, not form keys.
test.each(["en", "fr"] as const)("stable %s form HTML and outcomes survive both default-language states", async (locale) => {
  const { ContactFormClient } = await import("./contact-form-client")
  const { buildBlockRenderContext } = await import("@/lib/blocks/render-context")
  const copy = getContactFormCopy(locale)
  for (const fullPath of ["/contact", "/company/contact", "/"]) {
    const formPath = `/${locale}${fullPath === "/" ? "" : fullPath}`
    const addresses = []
    for (const defaultLocale of ["en", "fr"]) {
      const ctx = await buildBlockRenderContext({ blocks: [], renderLocale: locale, defaultLocale, isPreview: false, languageVersion: 1, publicPath: formPath })
      const render = async (state?: unknown) => new Response(await renderToReadableStream(
        <ContactFormClient thankYouMessage="Thank you" blockKey="contact-one" locale={locale} copy={copy} publicPath={ctx.publicPath!} />,
        state === undefined ? {} : { formState: postback(state, `p${formPath}#contact-one`) })).text()
      const html = await render()
      addresses.push([
        html.match(/<form[^>]* action="([^"]+)"/)?.[1],
        html.match(/name="sourcePath" value="([^"]+)"/)?.[1],
        html.match(/name="\$ACTION_KEY" value="([^"]+)"/)?.[1],
      ])
      expect(addresses.at(-1)).toEqual([`${formPath}#contact-one`, formPath, `p${formPath}#contact-one`])
      expect(await render({ status: "success" })).toContain("Thank you")
      const error = await render({ status: "error", kind: "validation", fields: ["email"], message: copy.formError,
        values: { name: "Ada", email: "a@b", message: "Please call me back." } })
      expect(error).toContain(copy.emailError)
      expect(error).toContain('value="a@b"')
      expect(error).toContain('aria-invalid="true"')
    }
    expect(addresses[0]).toEqual(addresses[1])
  }
})

// A no-JS tab can post after the module is disabled. React must still consume
// its state, although this answering render has no form element at all.
test.each(["en", "fr"] as const)("Form-off receiver renders nothing without a postback (%s)", async (locale) => {
  const { ContactFormClient } = await import("./contact-form-client")
  const html = await new Response(await renderToReadableStream(
    <ContactFormClient thankYouMessage="Thank you" blockKey="contact-one" locale={locale} copy={getContactFormCopy(locale)} publicPath={`/${locale}/contact`} statusOnly />)).text()
  expect(html.replace(/<!--.*?-->/g, "")).toBe("")
})

test.each([
  ["en", false], ["fr", false],
] as const)("Form-off receiver restores the stable-key refusal with localized or authored copy (%s, authored %s)", async (locale, authored) => {
  const { ContactFormClient } = await import("./contact-form-client")
  const copy = getContactFormCopy(locale)
  const publicPath = `/${locale}/contact`
  const text = copy.unavailableError
  const refusal = { status: "error", kind: "unavailable", message: "untrusted detail",
    values: { name: "Ada", email: "ada@example.test", message: "Please call me back." } }
  const html = await new Response(await renderToReadableStream(
    <ContactFormClient thankYouMessage="Thank you" blockKey="contact-one" locale={locale} copy={copy} publicPath={publicPath} statusOnly />,
    { formState: postback(refusal, `p${publicPath}#contact-one`) })).text()
  expect(html).toContain(`>${text.replaceAll("'", "&#x27;")}</div>`)
  expect(html.match(/role="status"/g)).toHaveLength(1)
  expect(html).toContain('tabindex="-1"')
  expect(html).toContain('aria-live="polite"')
  expect(html).not.toMatch(/<(?:form|input|textarea|button|h[1-6])\b/)
  expect(html).not.toContain("untrusted detail")
  expect(html).not.toContain("ada@example.test")
})

test.each(["en", "fr"] as const)("Form-off receiver does not consume a different permalink (%s)", async (locale) => {
  const { ContactFormClient } = await import("./contact-form-client")
  const copy = getContactFormCopy(locale)
  const html = await new Response(await renderToReadableStream(
    <ContactFormClient thankYouMessage="Thank you" blockKey="contact-one" locale={locale} copy={copy} publicPath={`/${locale}/contact`} statusOnly />,
    { formState: postback({ status: "error", kind: "unavailable" }, "p/contact") })).text()
  expect(html.replace(/<!--.*?-->/g, "")).toBe("")
})

for (const type of FORM_TYPES) {
  test.each([
    ["en", "en"], ["en", "fr"], ["fr", "en"], ["fr", "fr"],
  ] as const)(`form off keeps postback result: old-tab refusal (%s, default %s, ${type})`, blockProfile([type]), async (locale, defaultLocale) => {
    const { BlockList } = await import("@/components/blocks/block-list")
    const { resolvePageOutline } = await import("@/lib/blocks/page-outline")
    const block = formSample(type)
    // The sample authors English copy; clear this slot to exercise locale defaults.
    const publicPath = `/${locale}/contact`
    const text = getContactFormCopy(locale).unavailableError
    const element = <BlockList blocks={[block]} outline={resolvePageOutline({ blocks: [block], locale, mode: "section" })} ctx={{ locale, defaultLocale, publicPath,
      publicLinksOnly: true, moduleAvailability: { form: false }, pagePaths: {} }} />
    const render = async (formState?: ReactFormState) => new Response(await renderToReadableStream(element, { formState })).text()
    const idle = await render()
    expect(idle).toBe("")
    expect(idle).not.toContain(text)
    expect(idle).not.toMatch(/<(?:form|input|textarea|button)\b/)
    const refused = await render(postback({ status: "error", kind: "unavailable" }, `p${publicPath}#${block.id}`))
    expect(refused).toContain(text.replaceAll("'", "&#x27;"))
    expect(refused.match(/role="status"/g)).toHaveLength(1)
    expect(refused).not.toMatch(/<(?:form|input|textarea|button)\b/)
  })

  test.each([
    ["en", "en"], ["en", "fr"], ["fr", "en"], ["fr", "fr"],
  ] as const)(`form off keeps postback result: in-flight success and occurrence isolation (%s, default %s, ${type})`, blockProfile([type]), async (locale, defaultLocale) => {
    const { BlockList } = await import("@/components/blocks/block-list")
    const { resolvePageOutline } = await import("@/lib/blocks/page-outline")
    const blocks = ["first", "sender"].map((id) => ({ ...formSample(type, { locale }), id }))
    // An empty text shows the text of the page language.
    blocks[1].primary.thankYouMessage = ""
    blocks[0].primary.thankYouMessage = "Other occurrence thanks"
    const publicPath = `/${locale}/contact`
    const render = async (state?: ReactFormState) => new Response(await renderToReadableStream(
      <BlockList blocks={blocks} outline={resolvePageOutline({ blocks, locale, mode: "section" })}
        ctx={{ locale, defaultLocale, publicPath, publicLinksOnly: true, moduleAvailability: { form: false }, pagePaths: {} }} />,
      { formState: state })).text()
    const success = await render(postback({ status: "success" }, `p${publicPath}#sender`))
    expect(success).toContain(CONTACT_EDITABLE_DEFAULTS[locale].thankYouMessage.replaceAll("'", "&#x27;"))
    expect(success.match(/role="status"/g)).toHaveLength(1)
    expect(success).toContain("data-contact-success")
    expect(success).not.toContain("Other occurrence thanks")
    expect(success).not.toMatch(/<(?:form|input|textarea|button|section|h[1-6])\b/)
    expect(success).not.toContain("data-block")
    blocks[1].primary.thankYouMessage = "Authored sender thanks"
    expect(await render(postback({ status: "success" }, `p${publicPath}#sender`))).toContain("Authored sender thanks")
    const refused = await render(postback({ status: "error", kind: "unavailable" }, `p${publicPath}#sender`))
    expect(refused.match(/role="status"/g)).toHaveLength(1)
    expect(refused).toContain(getContactFormCopy(locale).unavailableError.replaceAll("'", "&#x27;"))
    expect(await render()).toBe("")
    expect((await render(postback({ status: "success" }, "p/another-page#sender"))).replace(/<!--.*?-->/g, "")).toBe("")
    blocks[1].enabled = false
    expect((await render(postback({ status: "success" }, `p${publicPath}#sender`))).replace(/<!--.*?-->/g, "")).toBe("")
  })

  test(`form off: an edited copy of the block prints nothing of its own content, and the result still shows (${type})`, blockProfile([type]), async () => {
    const { BlockList } = await import("@/components/blocks/block-list")
    const { resolvePageOutline } = await import("@/lib/blocks/page-outline")
    const block = formSample(type)
    const original = drawForm(type)
    Reflect.set(BLOCK_COMPONENTS, type, () => <p>Edited copy</p>)
    try {
      const render = async (form: boolean, formState?: ReactFormState) => new Response(await renderToReadableStream(
        <BlockList blocks={[block]} outline={resolvePageOutline({ blocks: [block], locale: "en", mode: "section" })}
          ctx={{ locale: "en", defaultLocale: "en", publicPath: "/en/contact", publicLinksOnly: true, moduleAvailability: { form }, pagePaths: {} }} />,
        { formState })).text()
      expect(await render(true)).toContain("Edited copy")
      expect(await render(false)).toBe("")
      const success = await render(false, postback({ status: "success" }, `p/en/contact#${block.id}`))
      expect(success).not.toContain("Edited copy")
      expect(success).toContain(block.primary.thankYouMessage)
    } finally {
      Reflect.set(BLOCK_COMPONENTS, type, original)
    }
  })

  // Use the actual block renderer on both the served page and the POST response.
  // Persisted occurrence ids survive route/default-language changes and reordering.
  test.each(["en", "fr"] as const)(`two %s blocks isolate no-JavaScript success, refusal and Form-off results (${type})`, blockProfile([type]), async (locale) => {
    const { ContactFormResult } = await import("./contact-presentation")
    const blocks = ["block-a", "block-b"].map((id) => ({ ...formSample(type), id }))
    const publicPath = `/${locale}/contact`
    const refusal = { status: "error", kind: "validation", fields: ["email"],
      values: { name: "Ada", email: "a@b", message: "Please call me back." } }
    const key = `p${publicPath}#block-b`
    for (const defaultLocale of ["en", "fr"]) {
      for (const outcome of ["idle", "success", "refusal", "off"] as const) {
        const ctx = { locale, defaultLocale, publicPath, publicLinksOnly: true,
          moduleAvailability: { form: outcome !== "off" }, pagePaths: {} }
        const state = outcome === "success" ? { status: "success" }
          : outcome === "off" ? { status: "error", kind: "unavailable" } : refusal
        const shown = (block: FormBlock) => outcome === "off" ? <ContactFormResult block={block} ctx={ctx} /> : drawForm(type)(block, ctx)
        const html = await new Response(await renderToReadableStream(<>
          {blocks.map((block) => <div key={block.id} data-occurrence={block.id}>{shown(block)}</div>)}
        </>, outcome === "idle" ? {} : { formState: postback(state, key) })).text()
        const [a, b] = html.split('data-occurrence="block-b"')
        expect(a).not.toContain('aria-invalid="true"')
        expect(a).not.toContain("data-contact-success")
        expect(a).not.toContain(getContactFormCopy(locale).unavailableError.replaceAll("'", "&#x27;"))
        if (outcome === "off") {
          expect(html).not.toMatch(/<form\b/)
          expect(b).toContain(getContactFormCopy(locale).unavailableError.replaceAll("'", "&#x27;"))
        } else {
          expect(a).toMatch(/<form\b/)
          expect(a).toContain(`name="sourcePath" value="${publicPath}"`)
          if (outcome === "success") {
            expect(b).not.toMatch(/<form\b/)
            expect(b).toContain("data-contact-success")
          } else {
            expect(b).toContain(`action="${publicPath}#block-b"`)
            expect(b).toContain(`name="sourcePath" value="${publicPath}"`)
            expect(b.includes('aria-invalid="true"')).toBe(outcome === "refusal")
          }
          if (outcome === "idle") expect(a).toContain(`name="$ACTION_KEY" value="p${publicPath}#block-a"`)
        }
      }
    }
  })
}
