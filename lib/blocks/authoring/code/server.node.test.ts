import { readFileSync } from "node:fs"
import React from "react"
import ts from "typescript"
import { INSTALLED_BLOCK_TYPES, type Block } from "@/convex/lib/blocks"
import type { BlockRenderContext } from "@/lib/blocks/links"
import * as kit from "@/components/block-kit"
import { blockLinkAttrs } from "@/components/blocks/render-helpers"
import { scaffoldBlock, specToPrimitive } from "../scaffold"
import { verifyFieldCoverage } from "../verify-coverage"
import { rendererComponentName, toCamel } from "../naming"
import { createTranslator } from "next-intl"
import { describe, expect, it } from "vitest"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import { exceedsServerActionBody, SERVER_ACTION_BODY_LIMIT_BYTES } from "@/lib/server-action-body-limit"
import { MAX_LOCALE_PUBLICATION_CANDIDATE_BYTES, serializeLocalePublicationCandidate, type LocalePublicationCandidatePayload } from "@/convex/lib/publishing/localeCandidate"
import { writePageHeading } from "@/convex/lib/contentTypes/pageHeading"
import { pageContentType } from "@/convex/lib/contentTypes/page"
import { buildPrePublishChecklist } from "@/convex/lib/publishing/checklist"
import type { Doc } from "@/convex/_generated/dataModel"
import { parseBlockSpecJson } from "../persist"
import { assertCompleteSample } from "../factory-policy"
import { gallery, team } from "./fixtures/tailblocks"
import { generateFromCode, previewFromCode } from "./server"
import { analyseLists } from "./emit"
import { parseBlockHtml } from "./parse-html"
import { parseBlockTsx } from "./parse-tsx"
import { blockFieldGaps } from "@/convex/lib/blocks/requiredFields"

// Repair 1, item 9 (owner: "remove it also!"): no paste ceiling of our own. Only a
// paste the server cannot receive (the Server Actions body limit) is refused.
it("accepts a 2,000,000-character paste of many small elements", { timeout: 120_000 }, async () => {
  const code = `<section><h2>Welcome</h2>${'<div class="h-1"></div>'.repeat(87_000)}</section>`
  expect(code.length).toBeGreaterThan(2_000_000)
  expect(exceedsServerActionBody([code, "html", "Example paste", "as-pasted"])).toBe(false)
  const result = await previewFromCode(code, "html", "Example paste", "as-pasted")
  expect(result.reasonInfo?.key).not.toBe("code.pasteLimit")
  expect(result.creatable, result.reason).toBe(true)
})

it.each(["html", "tsx"] as const)("refuses a paste the server cannot receive in %s", async language => {
  const code = "<section>Hi</section>".padEnd(SERVER_ACTION_BODY_LIMIT_BYTES)
  const result = await previewFromCode(code, language, "Example paste", "as-pasted")
  expect(result.creatable).toBe(false)
  expect(result.reasonInfo).toEqual({ key: "code.pasteLimit" })
  expect(result.reason).toBe("This section is too large to send to the server. Paste a smaller section.")
  expect(result.warnings[0]).toMatchObject({ message: result.reason })
  expect(result.fields).toEqual([])
  for (const [locale, messages] of [["en", en], ["fr", fr]] as const)
    expect(createTranslator({ locale, messages, namespace: "blocks.create" })("code.pasteLimit")).not.toMatch(/\d/)
})

async function checkPaste(code: string, language: "tsx" | "html") {
  const input = [code, language, "Example paste", "as-pasted"] as const
  const preview = await previewFromCode(...input)
  expect(preview.creatable).toBe(true)
  const created = await generateFromCode(...input)
  expect(created).toEqual({
    spec: parseBlockSpecJson(JSON.stringify(preview.spec)),
    rendererBody: preview.rendererBody, styleSource: preview.styleSource,
  })
  return { ...preview, created }
}

// From code walk, p3.jsx:42-75 (owner 2026-12-21: a list that does not fold refuses the paste).
it("refuses the three illustrated list items, whose structures differ, with the split-the-list text", async () => {
  const code = `        <ul className="space-y-2 sm:space-y-4">
          <li className="flex gap-x-3">
            <span className="mt-0.5 size-5 flex justify-center items-center rounded-full bg-blue-50 text-blue-600">
              <svg className="shrink-0 size-3.5" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
            </span>
            <div className="grow">
              <span className="text-sm sm:text-base text-gray-500">
                <span className="font-bold">Less routine</span> – more creativity
              </span>
            </div>
          </li>

          <li className="flex gap-x-3">
            <span className="mt-0.5 size-5 flex justify-center items-center rounded-full bg-blue-50 text-blue-600">
              <svg className="shrink-0 size-3.5" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
            </span>
            <div className="grow">
              <span className="text-sm sm:text-base text-gray-500">
                Hundreds of thousands saved
              </span>
            </div>
          </li>

          <li className="flex gap-x-3">
            <span className="mt-0.5 size-5 flex justify-center items-center rounded-full bg-blue-50 text-blue-600">
              <svg className="shrink-0 size-3.5" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
            </span>
            <div className="grow">
              <span className="text-sm sm:text-base text-gray-500">
                Scale budgets <span className="font-bold">efficiently</span>
              </span>
            </div>
          </li>
        </ul>`
  const preview = await previewFromCode(code, "tsx", "Example paste", "as-pasted")
  expect(preview.creatable).toBe(false)
  expect(preview.reasonInfo).toEqual({ key: "code.mixedList" })
  await expect(generateFromCode(code, "tsx", "Example paste", "as-pasted")).rejects.toThrow(en.blocks.create.code.mixedList)
})

// From code walk, cl-footer-4.html:3-8.
it("keeps the named footer navigation and its four editable link pairs through Create", async () => {
  const { fields, rendererBody } = await checkPaste(`  <nav aria-label="Footer Navigation" class="mx-auto mb-10 flex max-w-lg flex-col gap-10 text-center sm:flex-row sm:text-left">
    <a href="#" class="font-medium text-white">Demo</a>
    <a href="#" class="font-medium text-white">Support</a>
    <a href="#" class="font-medium text-white">Privacy Policy</a>
    <a href="#" class="font-medium text-white">Terms & Conditions</a>
  </nav>`, "html")
  const nav = rendererBody.match(/<nav [^>]*>([\s\S]*?)<\/nav>/)
  expect(nav?.[0]).toContain('<nav className="mx-auto mb-10 flex max-w-lg flex-col gap-10 text-center sm:flex-row sm:text-left" aria-label="Footer Navigation">')
  const anchors = nav?.[1]?.match(/<a [^>]*>[\s\S]*?<\/a>/g)
  expect(anchors).toHaveLength(4)
  const labels = ["Demo", "Support", "Privacy Policy", "Terms & Conditions"]
  expect(fields).toEqual(labels.flatMap((sample, i) => {
    const path = `primary.link${i + 1}`
    expect(anchors?.[i]).toContain(`blockLinkAttrs(${path}, ctx)`)
    expect(anchors?.[i]).toContain(`fieldPath="${path}Label"`)
    return [
      { path: path + "Label", kind: "text", sample },
      { path, kind: "link", sample: { type: "none" } },
    ]
  }))
})

it.each([
  {
    source: "hero.jsx:4-7", language: "tsx",
    code: `          <h1 className="title-font sm:text-4xl text-3xl mb-4 font-medium text-gray-900">
            Before they sold out<br className="hidden lg:inline-block" />
            readymade gluten
          </h1>`,
    sample: "Before they sold out readymade gluten",
  },
  {
    source: "cl-content-7.html:4-9", language: "html",
    code: `      <h2 class="text-3xl font-medium text-white">
        Unmatched <br />
        Services.<br />
        Unmatched <br />
        Excellence.
      </h2>`,
    sample: "Unmatched Services. Unmatched Excellence.",
  },
  {
    source: "hero-buttons:35-37", language: "tsx",
    code: readFileSync("lib/blocks/authoring/code/fixtures/hero-buttons.tsx.txt", "utf8")
      .split("\n").slice(34, 37).join("\n"),
    sample: "Websites built to last.",
  },
] as const)("keeps $source as one kit title and warns once about lost breaks", async ({ code, language, sample }) => {
  const { fields, rendererBody, spec, warnings } = await checkPaste(code, language)
  expect(fields).toEqual([{ path: "primary.heading", kind: "richText", sample }])
  expect(spec.primary.fields.heading).toMatchObject({
    config: { contract: "title", heading: { role: "blockTitle" } },
  })
  expect(rendererBody.match(/<RichText [^>]*fieldPath="primary.heading"/g)).toHaveLength(1)
  expect(rendererBody).not.toMatch(/<(?:div|br|h[1-6])\b/)
  expect(warnings.filter(w => w.code === "title-line-breaks")).toHaveLength(1)
  expect(warnings.map(w => w.code)).not.toContain("unsupported-heading")
})

const contact = readFileSync("lib/blocks/authoring/code/fixtures/contact-slice.tsx.txt", "utf8").split("\n")

it("preserves the contact response break between editable phrases", async () => {
  const { fields, rendererBody } = await checkPaste(contact.slice(479, 488).join("\n"), "tsx")
  expect(fields.map(f => f.sample)).toEqual([
    "Response within ", "one business day.", "No deposit required before assessment.",
  ])
  expect(rendererBody).toMatch(/<strong className="text-foreground font-semibold"><Text [^>]*fieldPath="primary.text2"[^>]*\/><\/strong><br \/><Text [^>]*fieldPath="primary.text3"/)
})

it("keeps the contact emphasis fixed around only the editable words", async () => {
  const prose = await checkPaste(contact.slice(205, 214).join("\n"), "tsx")
  expect(prose.fields.map(f => f.kind)).toEqual(["text", "text", "text"])
  expect(prose.fields[1].sample).toBe("calm first step")
  expect(prose.rendererBody).toMatch(/<strong className="text-foreground font-semibold"><Text [^>]*fieldPath="primary.text2"[^>]*\/><\/strong>/)

  // Paste just the original em as ordinary content, outside its heading.
  const italic = await checkPaste(contact.slice(201, 204).join("\n"), "tsx")
  expect(italic.fields).toEqual([{ path: "primary.intro", kind: "text", sample: "your building." }])
  expect(italic.rendererBody).toMatch(/<em className="italic"><Text [^>]*fieldPath="primary.intro"[^>]*\/><\/em>/)
})

// From code review regression, including a link below an intervening span.
it.each([
  ["strong", '<strong><a href="/help">Help</a></strong>', "html"],
  ["em", '<em><a href="/help">Help</a></em>', "html"],
  ["nested", '<strong><span><a href="/help">Help</a></span></strong>', "tsx"],
] as const)("unwraps %s emphasis around a link for preview and Create", async (_, code, language) => {
  const { fields, rendererBody, warnings } = await checkPaste(code, language)
  expect(fields).toEqual([
    { path: "primary.link1Label", kind: "text", sample: "Help" },
    { path: "primary.link1", kind: "link", sample: { type: "none" } },
  ])
  expect(rendererBody).toContain("<a href={blockLinkAttrs(primary.link1, ctx)")
  expect(rendererBody).not.toMatch(/<(strong|em)\b/)
  expect(warnings.map(w => w.code)).toEqual(["unsupported-element", "section-wrapper", "unsupported-attribute"])
})

it("keeps the contact ordered list and refuses its unevaluated map without generating rows", async () => {
  const input = [contact.slice(147, 178).join("\n"), "tsx", "Example paste", "as-pasted"] as const
  const { fields, rendererBody, warnings, creatable, reason, reasonInfo } = await previewFromCode(...input)
  // Week 1 (release 0.5.4): the mapped rows would be left out, so Create refuses at the map.
  expect(creatable).toBe(false)
  expect(reasonInfo).toEqual({ key: "code.cannotAdapt" })
  await expect(generateFromCode(...input)).rejects.toThrow(reason!)
  expect(rendererBody).toContain('<ol className="space-y-4"></ol>')
  expect(fields).toEqual([])
  expect(warnings.map(w => [w.code, w.line])).toEqual([["section-wrapper", 1], ["cannot-adapt", 2]])
})

it("returns Team samples, nine located placeholders and only the selected server styles", async () => {
  const preview = await previewFromCode(team, "tsx", "Team", "as-pasted")
  expect(preview.reason).toBeUndefined()
  expect(preview.creatable).toBe(true)
  expect(preview.fields).toHaveLength(29)
  expect(preview.fields[0]).toMatchObject({ path: "primary.heading", sample: "Our Team" })
  expect(preview.fields.filter(field => field.kind === "image")).toHaveLength(9)
  expect(JSON.stringify(preview)).not.toContain("dummyimage")
  expect(preview.warnings.map(w => w.line)).toEqual(team.split("\n").flatMap((line, i) => line.includes("src=") ? [i + 1] : []))
  expect(preview.warnings).toHaveLength(9)
  for (const warning of preview.warnings) expect(warning.message).toContain("image address")
  expect(preview.replacements).toHaveLength(3)
  expect(preview.rendererBody.match(/rounded-lg/g)).toHaveLength(9)
  const site = await previewFromCode(team, "tsx", "Team", "site-styles")
  expect(site).toEqual({ ...preview, styleSource: site.styleSource })
  expect(site.styleSource).not.toContain("var(--radius)")
  expect(site.styleSource).toContain("var(--font-sans)")
  expect(site.styleSource).not.toEqual(preview.styleSource)
  for (const look of ["as-pasted", "site-styles"] as const) {
    const { spec, rendererBody, styleSource } = look === "as-pasted" ? preview : site
    expect(await generateFromCode(team, "tsx", "Team", look)).toEqual({
      spec: parseBlockSpecJson(JSON.stringify(spec)), rendererBody, styleSource,
    })
  }
})

it.each([
  ["html", '<img width="360" height="240" src="https://dummyimage.com/720x600" class="rounded">'],
  ["tsx", '<img width={360} height={240} className="rounded" />'],
] as const)("FPS-2 applies explicit %s dimensions only to placeholders in preview and Create", async (language, img) => {
  const code = `<section>${img}</section>`
  const preview = await previewFromCode(code, language, "Sized photo", "as-pasted")
  expect(preview.creatable, preview.reason).toBe(true)
  expect(preview.rendererBody).toContain('placeholderSize="360x240"')
  const warning = language === "html" ? "unsupported-attribute" : "not-yet-supported"
  expect(preview.warnings.slice(0, 2).map(w => w.code)).toEqual([warning, warning])
  if (language === "html") expect(preview.rendererBody).toContain('placeholderNaturalSize="720x600"')
  expect(JSON.stringify(preview)).not.toContain("dummyimage")
  const created = await generateFromCode(code, language, "Sized photo", "as-pasted")
  expect(created.rendererBody).toEqual(preview.rendererBody)
})

it.each([
  ["html", 'width="1200"', "unsupported-attribute", 'width="1200"'],
  ["tsx", "height={800}", "not-yet-supported", 'height="800"'],
  ["tsx", 'className="h-48"', undefined, 'className="h-48"'],
] as const)("FPS-2 keeps %s %s independent of the address size and preserves base warnings", async (language, attr, warning, emitted) => {
  const code = `<section>\n<img ${attr} src="https://dummyimage.com/600x400" />\n</section>`
  const preview = await previewFromCode(code, language, "Sized photo", "as-pasted")
  expect(preview.creatable, preview.reason).toBe(true)
  expect(preview.warnings.map(w => [w.code, w.line])).toEqual([
    ...(warning ? [[warning, 2]] : []), ["removed-attribute", 2],
  ])
  if (warning) {
    const { start, end } = preview.warnings[0].range
    expect(code.slice(start, end)).toBe(attr)
  }
  expect(preview.rendererBody).toContain('placeholderNaturalSize="600x400"')
  expect(preview.rendererBody).not.toContain("placeholderSize=")
  expect(preview.rendererBody).toContain(emitted)
  const created = await generateFromCode(code, language, "Sized photo", "as-pasted")
  expect(created.rendererBody).toEqual(preview.rendererBody)
})

it("FPS-1 uses p2's Unsplash crop but leaves p3's width-only image at the default", async () => {
  const code = `<section>
    <img class="w-full h-full lg:h-auto object-cover rounded-xl" src="https://images.unsplash.com/photo-1587614203976-365c74645e83?q=80&w=480&h=600&auto=format&fit=crop">
    <img src="https://images.unsplash.com/photo-1606868306217-dbf5046868d2?w=920">
  </section>`
  const preview = await previewFromCode(code, "html", "Photos", "as-pasted")
  expect(preview.creatable, preview.reason).toBe(true)
  expect(preview.rendererBody.match(/placeholderNaturalSize="[^"]+"/g)).toEqual(['placeholderNaturalSize="480x600"'])
  expect(JSON.stringify(preview)).not.toContain("unsplash")
  const created = await generateFromCode(code, "html", "Photos", "as-pasted")
  expect(created.rendererBody).toEqual(preview.rendererBody)
})

it.each(["placehold.co/600x400", "picsum.photos/600/400"])(
  "FPS-2 keeps only the natural size from %s in preview and Create",
  async address => {
    const code = `<section><img src="https://${address}" /></section>`
    const preview = await previewFromCode(code, "tsx", "Photo", "as-pasted")
    expect(preview.creatable, preview.reason).toBe(true)
    expect(preview.rendererBody).toContain('placeholderNaturalSize="600x400"')
    expect(preview.rendererBody).not.toContain("placeholderSize=")
    expect(JSON.stringify(preview)).not.toContain(address)
    expect(preview.warnings[0].message).toContain("image address")
    const created = await generateFromCode(code, "tsx", "Photo", "as-pasted")
    expect(created.rendererBody).toEqual(preview.rendererBody)
  }
)

it("FPS-1 keeps class-only image sizing without imposing a default ratio", async () => {
  const code = '<section><img class="w-full aspect-[16/9] object-cover"><img class="w-full h-48"></section>'
  const result = await generateFromCode(code, "html", "Photo pair", "as-pasted")
  expect(result.rendererBody).toContain('className="w-full aspect-16/9 object-cover"')
  expect(result.rendererBody).toContain('className="w-full h-48"')
  expect(result.rendererBody).not.toContain("placeholderSize")
})

it.each([" ", "123 Team", "Hero"])("does not generate refused Team name %j", async name => {
  const preview = await previewFromCode(team, "tsx", name, "site-styles")
  expect(preview.creatable).toBe(false)
  expect(preview.reason).toBeTruthy()
  await expect(generateFromCode(team, "tsx", name, "site-styles")).rejects.toThrow(preview.reason!)
})

// Reduced from the literal Blog and Hero extractions, including their escaped backticks.
it.each([["a", "text"], ["button", "bg"]])("locates invalid literal template on %s", async (tag, utility) => {
  const attr = "className={\\`" + utility + "-\\${props.theme}-500\\`}"
  const code = `<section>\r\n<p>Intro</p>\r\n<${tag} ${attr}>More</${tag}></section>`
  const result = await previewFromCode(code, "tsx", "Example paste", "as-pasted")
  expect(result.creatable).toBe(false)
  expect(result.reason).toContain("syntax")
  await expect(generateFromCode(code, "tsx", "Example paste", "as-pasted")).rejects.toThrow(result.reason!)
  expect(result.warnings).toContainEqual(expect.objectContaining({ line: 3, message: result.reason }))
})

it("bounds Team names before deriving styles or parsing the section", async () => {
  const name = "a".repeat(80)
  expect((await previewFromCode(team, "tsx", ` ${name} `, "as-pasted")).creatable).toBe(true)
  expect((await generateFromCode(team, "tsx", ` ${name} `, "as-pasted")).spec.label).toBe(name)
  const reason = "Invalid block operation: label must be 80 characters or less"
  await expect(generateFromCode(team, "tsx", name + "a", "as-pasted")).rejects.toThrow(reason)
  for (const code of [team, "<broken"]) {
    const preview = await previewFromCode(code, "tsx", name + "a", "as-pasted")
    expect(preview.creatable).toBe(false)
    expect(preview.reason).toBe(reason)
    expect(preview.fields).toEqual([])
    expect(preview.styleSource).toBe("")
    expect(preview.warnings[0].message).toBe(reason)
  }
})

it("names the derived code name when 41 accented letters expand to 81 characters", async () => {
  const name = "é".repeat(41)
  const reason = "Invalid block operation: code name must be 80 characters or less"
  const preview = await previewFromCode("<broken", "tsx", name, "as-pasted")
  expect(preview).toMatchObject({ creatable: false, reason, fields: [], styleSource: "", warnings: [{ message: reason }] })
  await expect(generateFromCode(team, "tsx", name, "as-pasted")).rejects.toThrow(reason)
})

it("keeps JSX literals together as editable text without decoding JS strings as markup", async () => {
  const code = '<section><p>Save {"50%"} today</p><p>Two{" "}words</p><p>{\'A\'}{`&amp;`}{1e2}{""}{0}</p></section>'
  const preview = await previewFromCode(code, "tsx", "Literal example", "site-styles")
  expect(preview.fields.map(field => field.sample)).toEqual(["Save 50% today", "Two words", "A&amp;1000"])
  expect(preview.warnings).toEqual([])
  expect(preview.creatable).toBe(true)
})

it("shows product card warnings on their source lines in the admin language", async () => {
  const code = `<section>
    <a href>
      <img alt="Product" src="https://dummyimage.com/420x260" />
    </a>
    <h2>New<br />arrivals</h2>
  </section>`
  const { warnings } = await previewFromCode(code, "tsx", "Product grid", "as-pasted")
  for (const [locale, messages, expected] of [
    ["fr", fr, [
      [2, "Cette partie de la section n'a pas pu être copiée."],
      [3, "L'adresse de l'image n'a pas été copiée. Choisissez une image sur la page."],
      [5, "Les titres tiennent sur une seule ligne. Les sauts de ligne de ce titre seront supprimés."],
    ]],
    ["en", en, [
      [2, "This part of the section could not be copied."],
      [3, "The image address was not copied. Choose an image on the page."],
      [5, "Titles use one line. Line breaks in this heading will be lost."],
    ]],
  ] as const) {
    const t = createTranslator({ locale, messages, namespace: "blocks.create" })
    expect(warnings.map(w => [w.line, w.messageKey ? t(w.messageKey) : w.message])).toEqual(expected)
  }
})

it.each([
  {
    paste: "noimage",
    code: '<button className={`flex-shrink-0 text-white bg-indigo-500 border-0 py-2 px-8 focus:outline-none hover:bg-indigo-600 rounded text-lg mt-10 sm:mt-0`}>Button</button>',
    classes: "flex-shrink-0 text-white bg-indigo-500 border-0 py-2 px-8 focus:outline-none hover:bg-indigo-600 rounded text-lg mt-10 sm:mt-0 inline-block",
    lines: [],
  },
  {
    paste: "hero.jsx",
    code: '<button className={`inline-flex text-white bg-${props.theme}-500 border-0 py-2 px-6 focus:outline-none hover:bg-${props.theme}-600 rounded text-lg`}>Button</button>',
    classes: "inline-flex text-white border-0 py-2 px-6 focus:outline-none rounded text-lg",
    lines: [1, 1],
  },
  {
    paste: "blog",
    code: '<a\n  href\n  className={`text-${props.theme}-500 inline-flex items-center md:mb-2 lg:mb-0`}\n>Learn More</a>',
    classes: "inline-flex items-center md:mb-2 lg:mb-0",
    lines: [3],
  },
])("B762 keeps complete $paste template classes in preview and Create", async ({ code, classes, lines, paste }) => {
  const input = [code, "tsx", "Template example", "as-pasted"] as const
  const preview = await previewFromCode(...input)
  expect(preview.creatable, preview.reason).toBe(true)
  const warnings = preview.warnings.filter(w => !["section-wrapper", "unsupported-attribute"].includes(w.code))
  expect(warnings.map(w => [w.code, w.line, code.slice(w.range.start, w.range.end)]))
    .toEqual(lines.map(line => ["dynamic-class", line, "${props.theme}"]))
  for (const [locale, messages, expected] of [
    ["en", en, "A CSS class depends on a value in the code and could not be copied."],
    ["fr", fr, "Une classe CSS dépend d'une valeur dans le code et n'a pas pu être copiée."],
  ] as const) {
    const t = createTranslator({ locale, messages, namespace: "blocks.create" })
    expect(warnings.map(w => w.messageKey ? t(w.messageKey) : w.message))
      .toEqual(lines.map(() => expected))
  }
  const created = await generateFromCode(...input)
  expect(created.rendererBody).toBe(preview.rendererBody)
  expect(created.rendererBody).toContain(`<a className="${classes}"`)
  if (paste !== "blog") expect(created.rendererBody).toContain(`<button type="button" className="${classes}"`)
  expect(preview.fields).toContainEqual(expect.objectContaining({
    kind: "text", sample: paste === "blog" ? "Learn More" : "Button",
  }))
  expect(created.spec.primary.fields).toEqual(preview.spec.primary.fields)
})

it("locates omitted dynamic JSX text and refuses a section with no fields left", async () => {
  const code = "<section>\n<p>Save {discount} today</p></section>"
  const preview = await previewFromCode(code, "tsx", "Dynamic example", "as-pasted")
  const warning = preview.warnings.find(w => w.code === "not-yet-supported")!
  expect(warning.line).toBe(2)
  expect(code.slice(warning.range.start, warning.range.end)).toBe("{discount}")
  expect((await previewFromCode("<p>{discount}</p>", "tsx", "Dynamic example", "as-pasted")).creatable).toBe(false)
})

// Week 1 (release 0.5.4): a section whose mapped rows would be left out is refused, not created without them.
const tsxPreview = (code: string) => previewFromCode(code, "tsx", "Mapped rows", "as-pasted")
const refusalOf = (preview: Awaited<ReturnType<typeof previewFromCode>>) =>
  preview.warnings.find(warning => warning.message === preview.reason)

it("refuses a heading with a mapped list at the line of the map, once", async () => {
  const row = "{items.map(item => <li>{item}</li>)}"
  const code = `<section>\n  <h2>Team</h2>\n  {/* the team */}\n  <ul>{/* each */}${row}</ul>\n</section>`
  const preview = await tsxPreview(code)
  expect(preview.creatable).toBe(false)
  expect(preview.reasonInfo).toEqual({ key: "code.cannotAdapt" })
  const refusal = refusalOf(preview)!
  expect(refusal.line).toBe(4)
  expect(code.slice(refusal.range.start, refusal.range.end)).toBe(row)
  expect(preview.warnings.filter(({ range }) =>
    range.start === refusal.range.start && range.end === refusal.range.end)).toEqual([refusal])
  await expect(generateFromCode(code, "tsx", "Mapped rows", "as-pasted")).rejects.toThrow(preview.reason!)
})

it.each([
  "<section><h2>Team</h2>{items.map(render)}<p>Meet us</p></section>",
  "<section><h2>Team</h2><ul>{items.map(render)}</ul></section>",
  "<><h2>Team</h2>{items.map(render)}</>",
  "<>{items.map(render)}</>",
])("refuses the mapped row in %s", async code => {
  const preview = await tsxPreview(code)
  expect(preview.creatable).toBe(false)
  expect(preview.reasonInfo).toEqual({ key: "code.cannotAdapt" })
  const refusal = refusalOf(preview)!
  expect(code.slice(refusal.range.start, refusal.range.end)).toBe("{items.map(render)}")
})

// Week 1 fix 1 (release 0.5.4): the same mapped rows through other call spellings,
// inside a fragment, a container and a drawing.
it.each([
  ["<section><h2>Team</h2><ul>{(items.map)(render)}</ul></section>", "{(items.map)(render)}"],
  ['<section><h2>Team</h2><ul>{items["map"](render)}</ul></section>', '{items["map"](render)}'],
  ["<section><h2>Team</h2><ul>{items.map!(render)}</ul></section>", "{items.map!(render)}"],
  ["<section><h2>Team</h2><ul>{(items.map as Render)(render) satisfies Rows}</ul></section>",
    "{(items.map as Render)(render) satisfies Rows}"],
  ['<><h2>Team</h2>{items?.["map"](render)}</>', '{items?.["map"](render)}'],
  ["<section><h2>Team</h2><div>{items.map?.(render)!}</div></section>", "{items.map?.(render)!}"],
  ['<section><h2>Sales</h2><svg>{points.map(p => <circle cx={p.x} cy={p.y} r="3" />)}</svg></section>',
    '{points.map(p => <circle cx={p.x} cy={p.y} r="3" />)}'],
  // Week 1 fix 2: a map invoked anywhere inside a part that Create leaves out.
  ['<section><h2>Team</h2><ul>{items[("map")](render)}</ul></section>', '{items[("map")](render)}'],
  ['<section><h2>Team</h2><ul>{items["map" as const](render)}</ul></section>', '{items["map" as const](render)}'],
  ["<section><h2>Sales</h2><svg><>{points.map(dot)}</></svg></section>", "<>{points.map(dot)}</>"],
  ["<section><h2>Team</h2>{ok && (<ul>{items.map(render)}</ul>)}</section>", "{ok && (<ul>{items.map(render)}</ul>)}"],
  ["<section><h2>Team</h2><ul>{items.map.call(items, render)}</ul></section>", "{items.map.call(items, render)}"],
  ["<section><h2>Team</h2><Card>{items.map(render)}</Card></section>", "<Card>{items.map(render)}</Card>"],
  ['<section><h2>Sales</h2><svg><path d="M0 0h4" /><g fill="url(#fade)">{points.map(dot)}</g></svg></section>',
    '<g fill="url(#fade)">{points.map(dot)}</g>'],
  ["<section><h2>Team</h2><ul>{(0, items.map)(render)}</ul></section>", "{(0, items.map)(render)}"],
  // Week 1 fix 3: a comma inside the key.
  ['<section><h2>Team</h2><ul>{items[(track(), "map")](render)}</ul></section>', '{items[(track(), "map")](render)}'],
])("refuses the mapped row written as %s", async (code, row) => {
  const preview = await tsxPreview(code)
  expect(preview.creatable).toBe(false)
  expect(preview.reasonInfo).toEqual({ key: "code.cannotAdapt" })
  const refusal = refusalOf(preview)!
  expect(code.slice(refusal.range.start, refusal.range.end)).toBe(row)
  expect(preview.warnings.filter(({ range }) =>
    range.start === refusal.range.start && range.end === refusal.range.end)).toEqual([refusal])
  await expect(generateFromCode(code, "tsx", "Mapped rows", "as-pasted")).rejects.toThrow(preview.reason!)
})

it("keeps creating a section with a drawing expression, a map in an attribute or an unrelated call", async () => {
  for (const code of [
    '<section><h2>Sales</h2><svg><path d="M0 0h4" />{label}</svg></section>',
    '<section><h2>Sales</h2><svg><path d={points.map(p => p.x).join(" ")} /><path d="M0 0h4" /></svg></section>',
    "<section><h2 title={items.map(i => i.name)}>Team</h2></section>",
    "<section><h2>Team</h2><p>{format(price)}</p></section>",
    // Week 1 fix 2: a member read, a map only in an attribute of a left-out part, a spread
    // child and a static drawing invoke no map in a left-out row.
    "<section><h2>Team</h2><p>{location.map}</p></section>",
    "<section><h2>Team</h2><Card title={items.map(i => i.name)} /></section>",
    '<section><h2>Sales</h2><svg><path d="M0 0h4" /></svg></section>',
    // A closed part is left out as a whole, as before, with what it holds.
    "<section><h2>Team</h2><nav hidden><ul>{items.map(render)}</ul></nav></section>",
  ]) {
    const preview = await tsxPreview(code)
    expect(preview.creatable).toBe(true)
    expect(preview.warnings.map(({ code }) => code)).not.toContain("mapped-rows-left-out")
  }
  // A list left with no item by its spread child is refused like any empty list (owner 2026-12-21).
  const spread = await tsxPreview("<section><h2>Team</h2><ul>{...items.map(render)}</ul></section>")
  expect(spread.reasonInfo).toEqual({ key: "code.cannotAdapt" })
  expect(spread.warnings.map(({ code }) => code)).not.toContain("mapped-rows-left-out")
})

// Week 1 fix 3: a top-level statement that is not JSX keeps the result it had at 4e12ad34.
const shown = (code: string, preview: Awaited<ReturnType<typeof previewFromCode>>) =>
  preview.warnings.map(({ code: kind, range }) => [kind, code.slice(range.start, range.end)])
it("creates a section with a logging statement beside it, with the line warning", async () => {
  const code = "console.log([1,2].map(String)); <section><h2>Team</h2></section>"
  const preview = await tsxPreview(code)
  expect(preview.creatable).toBe(true)
  expect(shown(code, preview)).toEqual([["not-yet-supported", "console.log([1,2].map(String))"]])
  expect((await generateFromCode(code, "tsx", "Mapped rows", "as-pasted")).rendererBody).toContain('fieldPath="primary.heading"')
})

it.each([
  "items.map(i => <li>{i}</li>)",
  "export default function Team(){return items.map(i => <li key={i}>{i}</li>)}",
])("refuses a paste that only maps rows with the generic reason at the statement: %s", async code => {
  const preview = await tsxPreview(code)
  expect(preview.creatable).toBe(false)
  expect(preview.reasonInfo).toEqual({ key: "code.cannotAdapt" })
  expect(shown(code, preview)).toEqual([["cannot-adapt", code], ["not-yet-supported", code], ["section-wrapper", ""]])
  await expect(generateFromCode(code, "tsx", "Mapped rows", "as-pasted")).rejects.toThrow(preview.reason!)
})

// Week 1 fix 3, documented limit (docs/planning/supported-limits.md, owner rule 2026-12-12).
it.each([
  "{items.map.bind(items).call(null, render)}",
  "{(ok ? items.map : other.map).call(items, render)}",
])("creates a section with a composed map call left out with the line warning (documented limit): %s", async part => {
  const code = `<section><h2>Team</h2>${part}</section>`
  const preview = await tsxPreview(code)
  expect(preview.creatable).toBe(true)
  expect(shown(code, preview)).toEqual([["not-yet-supported", part]])
})

it("gives the form reason when a loose field sits beside a mapped row", async () => {
  const preview = await tsxPreview("<section><h2>Team</h2><input />{items.map(render)}</section>")
  expect(preview.creatable).toBe(false)
  expect(preview.reasonInfo).toEqual({ key: "code.formField" })
  const mostly = await tsxPreview("<section><form><label>Your name</label><input type=\"text\" /><button type=\"submit\">Send</button></form>{items.map(render)}</section>")
  expect(mostly.reasonInfo).toEqual({ key: "code.mostlyForm" })
})

// Week 1 fix 2: a form reason wins over every generic refusal, for its range, sentence and key,
// also when no part of the paste is kept.
const loose = "<input />"
const wholeForm = '<form><label>Your name</label><input type="text" /><button type="submit">Send</button></form>'
// Week 1 fix 3: the sentences are written out here, not read from the code under test.
const formSentence: Record<string, string> = {
  "code.formField": "This section has a form field. From code cannot make forms yet.",
  "code.mostlyForm": "This section is mostly a form. From code cannot make forms yet.",
}
it.each([
  [`<>${loose}{items.map(render)}{note}</>`, "code.formField"],
  [`<>${loose}{items.map(render)}</>`, "code.formField"],
  [`<>${loose}{note}</>`, "code.formField"],
  [`<>${loose}{items.map(render)}{rows.map(render)}</>`, "code.formField"],
  [`<section><h2>Team</h2>${loose}{items.map(render)}{rows.map(render)}</section>`, "code.formField"],
  [`<>${wholeForm}{items.map(render)}{note}</>`, "code.mostlyForm"],
  [`<>${wholeForm}{items.map(render)}{rows.map(render)}</>`, "code.mostlyForm"],
])("gives the form reason for %s", async (code, key) => {
  const preview = await tsxPreview(code)
  expect(preview.creatable).toBe(false)
  expect(preview.reasonInfo).toEqual({ key })
  expect(preview.reason).toBe(formSentence[key])
  const refusal = refusalOf(preview)!
  expect(refusal.reasonInfo).toEqual({ key })
  expect(refusal.message).toBe(formSentence[key])
  // A loose field is refused at the field; a section that is mostly a form has no single place.
  expect(code.slice(refusal.range.start, refusal.range.end)).toBe(key === "code.formField" ? loose : "")
})

it("keeps the results it gave before for pastes without a left-out mapped row", async () => {
  expect((await tsxPreview("<section><h2>Team</h2><ul><li>Ana</li></ul></section>")).creatable).toBe(true)
  expect((await previewFromCode("<section><h2>Team</h2><ul><li>Ana</li></ul></section>", "html", "Mapped rows", "as-pasted")).creatable).toBe(true)
  const conditional = await tsxPreview("<section><h2>Team</h2>{open && <p>Hi</p>}</section>")
  expect(conditional.creatable).toBe(true)
  expect(conditional.warnings.map(({ code, messageKey }) => [code, messageKey])).toEqual([["not-yet-supported", "code.partNotCopied"]])
  const broken = await tsxPreview("<section>\n<h2>Team</h2><ul>{items.map(render)}</ul>\n<p>Broken</section>")
  expect(broken.reasonInfo).toEqual({ key: "code.syntax" })
  const oversized = await tsxPreview("<section><h2>Team</h2>{items.map(render)}</section>".padEnd(SERVER_ACTION_BODY_LIMIT_BYTES))
  expect(oversized.reasonInfo).toEqual({ key: "code.pasteLimit" })
})

it("keeps decoded HTML entities in editable text", async () => {
  const preview = await previewFromCode("<p>Save &#53;0% &amp; more</p>", "html", "Entity example", "as-pasted")
  expect(preview.fields[0].sample).toBe("Save 50% & more")
})

it.each([
  { label: "brackets with break", code: "<h2>[New]<br>Summer collection</h2>", text: "[New] Summer collection" },
  { label: "braces with break", code: "<h2>{New}<br>Summer collection</h2>", text: "{New} Summer collection" },
  { label: "brackets without break", code: "<h2>[New] Summer collection</h2>", text: "[New] Summer collection" },
  { label: "ordinary title", code: "<h2>Summer collection</h2>", text: "Summer collection" },
])("keeps literal title text for $label", async ({ code, text }) => {
  const { fields, created, warnings } = await checkPaste(code, "html")
  const primary = created.spec.preview!.primary as Record<string, string>
  expect(JSON.parse(primary.heading).content[0].content).toEqual([{ type: "text", text }])
  expect(fields).toEqual([{ path: "primary.heading", kind: "richText", sample: text }])
  expect(warnings.filter(w => w.code === "title-line-breaks")).toHaveLength(code.includes("<br>") ? 1 : 0)
})

// Tailblocks hero.jsx:24 and blog.jsx:6–10,76–80,146–150. Gallery is tracked in full.
const heroPhoto = '<section><img className="object-cover object-center rounded" alt="hero" src="https://dummyimage.com/720x600" /></section>'
const blogPhotos = `<section>
              <img
                className="lg:h-48 md:h-36 w-full object-cover object-center"
                src="https://dummyimage.com/720x400"
                alt="blog"
              />
              <img
                className="lg:h-48 md:h-36 w-full object-cover object-center"
                src="https://dummyimage.com/721x401"
                alt="blog"
              />
              <img
                className="lg:h-48 md:h-36 w-full object-cover object-center"
                src="https://dummyimage.com/722x402"
                alt="blog"
              />
</section>`

// The generated renderer needs a registry slot even when a starter omits Hero.
const verificationSlot = INSTALLED_BLOCK_TYPES[0]

it.each([
  ["hero.jsx", heroPhoto],
  ["blog.jsx", blogPhotos],
  ["gallery.jsx", gallery],
])("Create field coverage accepts sized empty images in %s", async (_, code) => {
  const { spec, rendererBody } = await generateFromCode(code, "tsx", "Walk sample", "as-pasted")
  const { rendererSource } = scaffoldBlock(spec, { customRendererBody: rendererBody })
  const descriptor = { primary: specToPrimitive(spec.primary), coverage: spec.coverage }
  const modules = {
    "@/components/block-kit": kit,
    "./render-helpers": { blockLinkAttrs },
    "@/convex/lib/blocks": { [toCamel(spec.type) + "Def"]: descriptor },
  }
  const { outputText } = ts.transpileModule(rendererSource, {
    fileName: "walk.tsx",
    compilerOptions: { jsx: ts.JsxEmit.React, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const component = new Function("React", "exports", "require", outputText + "\nreturn exports." + rendererComponentName(spec.type))(
    React, {}, (name: keyof typeof modules) => modules[name],
  )
  const failures = await verifyFieldCoverage(verificationSlot, descriptor, {
    registry: {
      [verificationSlot]: (block: Block, ctx: BlockRenderContext) => component({ block, ctx }),
    },
  })
  expect(failures).toEqual([])
})

it("Create field coverage rejects a dropped hero image", async () => {
  const { spec } = await generateFromCode(heroPhoto, "tsx", "Walk sample", "as-pasted")
  const failures = await verifyFieldCoverage(verificationSlot, { primary: specToPrimitive(spec.primary) }, {
    registry: { [verificationSlot]: () => null },
  })
  expect(failures.join()).toContain("primary.image1: missing emitted kit host")
})

const frame = "block relative h-48 rounded overflow-hidden"
const productImage = '<img alt="ecommerce" className="object-cover object-center w-full h-full block" src="https://dummyimage.com/420x260" />'
const productCard = (anchor: string) => `<section>${anchor}<div className="mt-4">Caption</div></section>`

it.each([" href", ' href="#"', ""])("unit 10 F1 ecommerce.jsx keeps the image frame for <a%s>", async href => {
  const anchor = `<a${href} className="${frame}">${productImage}</a>`
  const code = productCard(anchor)
  const { fields, rendererBody, warnings } = await checkPaste(code, "tsx")
  const start = code.indexOf(anchor)
  expect(warnings).toContainEqual(expect.objectContaining({
    code: "unsupported-element", range: { start, end: start + anchor.length },
  }))
  expect(fields).toMatchObject([
    { path: "primary.image1", kind: "image", sample: { alt: "ecommerce", width: 1200, height: 800 } },
    { path: "primary.intro", kind: "text", sample: "Caption" },
  ])
  expect(rendererBody).toContain(`<span className="${frame}"><KitImage fields={fields} fieldPath="primary.image1" ctx={ctx} placeholderNaturalSize="420x260" className="object-cover object-center w-full h-full block" /></span><Text`)
})

it("unit 10 F1 ecommerce.jsx keeps a text-only link editable (PR 349)", async () => {
  const { fields, rendererBody } = await checkPaste('<a href="#" className="underline">Learn more</a>', "tsx")
  expect(fields).toEqual([
    { path: "primary.link1Label", kind: "text", sample: "Learn more" },
    { path: "primary.link1", kind: "link", sample: { type: "none" } },
  ])
  expect(rendererBody).toContain('<a className="underline" href={blockLinkAttrs(primary.link1, ctx)')
})

it("unit 10 F1 ecommerce.jsx frames the image and label without creating a link", async () => {
  const code = `<a href="#" className="rounded">${productImage}Learn more</a>`
  const { fields, rendererBody } = await checkPaste(code, "tsx")
  expect(fields).toMatchObject([
    { path: "primary.image1", kind: "image" },
    { path: "primary.intro", kind: "text", sample: "Learn more" },
  ])
  expect(rendererBody).toMatch(/<span className="rounded"><KitImage [^>]*\/><Text [^>]*\/><\/span>/)
})

it("creates from a component that only returns markup, the same as the bare markup", async () => {
  const bare = '<section className="p-4"><h1>Title</h1><p>Body</p></section>'
  const wrapped = await checkPaste(`export default function Hero() { return (${bare}) }`, "tsx")
  const plain = await checkPaste(bare, "tsx")
  expect(wrapped.fields).toEqual(plain.fields)
  expect(wrapped.rendererBody).toBe(plain.rendererBody)
})

it.each([
  "export default function Hero({ title }) { return <h1>{title}</h1> }",
  "export default function Hero() { return <ul>{items.map(i => <li>{i}</li>)}</ul> }",
  "export default function Hero() { return <div>{open && <p>Hi</p>}</div> }",
])("still refuses %s", async code => {
  const input = [code, "tsx", "Example paste", "as-pasted"] as const
  const result = await previewFromCode(...input)
  expect(result.creatable).toBe(false)
  await expect(generateFromCode(...input)).rejects.toThrow(result.reason!)
})

// Round B: a pasted section in HTML or TSX. Shapes from the Tailwind Plus
// Hero and FAQ are written here as the smallest markup of the same shape.
const roundB = (markup: string, language: "html" | "tsx") => previewFromCode(
  `<section><h2>Welcome</h2>${language === "tsx" ? markup.replaceAll("class=", "className=") : markup}</section>`,
  language, "Round B", "as-pasted")
const samples = (result: Awaited<ReturnType<typeof previewFromCode>>) => result.fields.map(field => field.sample)

for (const language of ["html", "tsx"] as const) {
  it.each([
    ["the closed menu dialog of a hero", '<dialog id="menu"><div tabindex="0" class="fixed inset-0"><a href="#">Product</a></div></dialog>'],
    ["a closed el-dialog menu", '<el-dialog><dialog id="menu"><a href="#">Product</a></dialog></el-dialog>'],
    ["a part with the hidden attribute", "<div hidden><p>Product</p></div>"],
    ["a popover", '<div popover="auto"><p>Product</p></div>'],
  ])(`${language}: leaves out %s with no field`, async (_, markup) => {
    const result = await roundB(markup, language)
    expect(result.creatable, result.reason).toBe(true)
    expect(samples(result)).toEqual(["Welcome"])
    expect(result.rendererBody).not.toMatch(/Product|fixed/)
    expect(result.summaries.map(({ key }) => key)).toContain("code.summaryHidden")
  })

  it.each([
    ["an open dialog", "<dialog open><p>Product</p></dialog>"],
    ["a responsive hidden class", '<div class="hidden md:flex"><p>Product</p></div>'],
    ["aria-hidden decoration", '<div aria-hidden="true"><p>Product</p></div>'],
    ...language === "tsx" ? [["hidden={false}", "<div hidden={false}><p>Product</p></div>"]] : [],
  ])(`${language}: keeps %s`, async (_, markup) => {
    const result = await roundB(markup, language)
    expect(result.creatable, result.reason).toBe(true)
    expect(samples(result)).toEqual(["Welcome", "Product"])
    expect(result.summaries).toEqual([])
  })

  it.each([
    ["el-disclosure", '<el-disclosure id="faq-1" hidden><p>Answer</p></el-disclosure>'],
    ["details", "<details><summary>Question</summary><p>Answer</p></details>"],
  ])(`${language}: shows a closed %s accordion panel as open content`, async (_, markup) => {
    const result = await roundB(markup, language)
    expect(result.creatable, result.reason).toBe(true)
    expect(samples(result)).toContain("Answer")
    expect(result.summaries).toEqual([])
  })
}

it("leaves out the container a removed part empties", async () => {
  const result = await roundB('<div class="rounded-lg border p-8"><div popover><p>Product</p></div></div><p>Kept</p>', "html")
  expect(result.rendererBody).not.toContain("border p-8")
  expect(samples(result)).toEqual(["Welcome", "Kept"])
})

for (const language of ["html", "tsx"] as const) {
  // Round B, step 2: the Tailwind Plus Hero menu layer covered the whole page.
  it(`${language}: contains a fixed layer and a negative z-index frame inside the block root`, async () => {
    const result = await roundB('<div class="fixed inset-0"></div><div class="relative before:absolute before:-inset-px before:-z-1 before:bg-indigo-600"><p>Framed</p></div>', language)
    expect(result.creatable, result.reason).toBe(true)
    expect(result.rendererBody).toMatch(/^<section className="contain-paint">/)
    const kept = await previewFromCode(team, "tsx", "Team", "as-pasted")
    expect(kept.rendererBody).toMatch(/^<section className="text-gray-600 body-font dark:text-muted-foreground contain-paint">/)
  })

  it(`${language}: refuses a section whose outer element is out of the page flow`, async () => {
    const code = '<div class="fixed inset-x-0 bottom-0"><p>Cookie notice</p></div>'
    const result = await previewFromCode(language === "tsx" ? code.replace("class=", "className=") : code, language, "Round B", "as-pasted")
    expect(result.creatable).toBe(false)
    expect(result.reasonInfo).toEqual({ key: "code.outOfFlow" })
    for (const [locale, messages] of [["en", en], ["fr", fr]] as const)
      expect(createTranslator({ locale, messages, namespace: "blocks.create" })("code.outOfFlow")).toMatch(/fixed|fixe/)
  })
}

const linkFields = (result: Awaited<ReturnType<typeof previewFromCode>>) =>
  result.fields.filter(field => field.kind === "link").map(field => field.path)

for (const language of ["html", "tsx"] as const) {
  // Round B, step 3: the Tailwind Plus FAQ questions became links that asked for a destination.
  it.each([
    ["an accordion question", '<button type="button" command="--toggle" commandfor="faq-1" class="flex w-full"><span>Question</span></button>', "Question"],
    ["a menu toggle with a visible label", '<button aria-expanded="false">Menu</button>', "Menu"],
    ["a submit button", '<button type="submit">Send</button>', "Send"],
    ["a reset button", '<button type="reset">Clear</button>', "Clear"],
    ["a disabled button", "<button disabled>Sold out</button>", "Sold out"],
  ])(`${language}: never turns %s into a link`, async (_, markup, text) => {
    const result = await roundB(markup, language)
    expect(result.creatable, result.reason).toBe(true)
    expect(linkFields(result)).toEqual([])
    expect(samples(result)).toContain(text)
    expect(result.rendererBody).not.toMatch(/<a |<button/)
  })

  it(`${language}: keeps an ordinary button as a link with its destination field`, async () => {
    const result = await roundB('<button type="button">Get started</button>', language)
    expect(linkFields(result)).toEqual(["primary.link1"])
  })

  // The Tailwind Plus Hero hamburger opened the menu dialog that is now left out.
  it(`${language}: drops an icon-only menu button with its icon`, async () => {
    const result = await roundB('<button type="button" command="show-modal" commandfor="menu"><span class="sr-only">Open main menu</span><svg viewBox="0 0 24 24"><path d="M4 6h16" /></svg></button>', language)
    expect(result.creatable, result.reason).toBe(true)
    expect(samples(result)).toEqual(["Welcome"])
    expect(result.rendererBody).not.toMatch(/<svg|sr-only/)
    expect(result.summaries.map(({ key }) => key)).toContain("code.summaryHidden")
  })

  // The Tailwind Plus CTA "Learn more →" lost its white text and became black on the dark panel.
  it(`${language}: keeps a link whose only extra text is an aria-hidden arrow`, async () => {
    const result = await roundB('<div class="flex gap-x-6"><a href="#" class="text-sm/6 font-semibold text-white">Learn more <span aria-hidden="true">→</span></a></div>', language)
    expect(result.creatable, result.reason).toBe(true)
    expect(linkFields(result)).toEqual(["primary.link1"])
    expect(result.fields.find(field => field.path === "primary.link1Label")?.sample).toBe("Learn more")
    expect(result.rendererBody).toContain('<a className="text-sm/6 font-semibold text-white"')
    expect(result.rendererBody).toContain('<span aria-hidden="true" />')
    expect(result.rendererBody).not.toContain("→")
  })
}

for (const language of ["html", "tsx"] as const) {
  // Round B, step 4: the Preline Contact form fields became text and fake buttons.
  it(`${language}: leaves out a form beside the section content, with the panel it empties`, async () => {
    const result = await roundB('<div class="grid md:grid-cols-2"><div><p>Talk to our team about your project and we reply within a day.</p></div><div class="rounded-xl border p-6"><form><label for="name">Name</label><input id="name" type="text" /><button type="submit">Send</button></form></div></div>', language)
    expect(result.creatable, result.reason).toBe(true)
    expect(samples(result)).toEqual(["Welcome", "Talk to our team about your project and we reply within a day."])
    expect(result.rendererBody).not.toMatch(/rounded-xl|<form|<input|<label|Send/)
    expect(result.summaries.map(({ key }) => key)).toContain("code.summaryForm")
  })

  // The tailblocks Contact section is a form with a heading.
  it(`${language}: refuses a section that is mostly a form`, async () => {
    const result = await roundB('<p>Reach us.</p><form><label>Your name</label><input type="text" /><label>Your message</label><textarea></textarea><button type="submit">Send the message</button></form>', language)
    expect(result.creatable).toBe(false)
    expect(result.reasonInfo).toEqual({ key: "code.mostlyForm" })
  })

  // Fields without a form, such as the Tailwind Plus Pricing frequency radios.
  it(`${language}: refuses loose fields outside a form`, async () => {
    const result = await roundB('<div><label><input type="radio" name="frequency" value="monthly" checked /> Monthly</label><label><input type="radio" name="frequency" value="annually" /> Annually</label></div><p>$15 per month</p><p>$144 per year</p>', language)
    expect(result.creatable).toBe(false)
    // Round B repair 1, item 8: a few loose fields are not "mostly a form".
    expect(result.reasonInfo).toEqual({ key: "code.formField" })
    for (const [locale, messages] of [["en", en], ["fr", fr]] as const)
      expect(createTranslator({ locale, messages, namespace: "blocks.create" })("code.formField")).toMatch(/champ|field/)
    const one = await roundB('<p>Join the list.</p><input type="email" placeholder="Email" />', language)
    expect(one.reasonInfo).toEqual({ key: "code.formField" })
  })

  it(`${language}: keeps a hidden input out of the refusal`, async () => {
    const result = await roundB('<p>Plain text</p><input type="hidden" name="ref" value="x" />', language)
    expect(result.creatable, result.reason).toBe(true)
  })
}

for (const language of ["html", "tsx"] as const) {
  // Round B, step 5: the Tailwind Plus Stats grid lost its dl/dt/dd structure and became one line.
  it(`${language}: keeps a definition-list grid`, async () => {
    const result = await roundB('<dl class="grid grid-cols-1 gap-8 sm:grid-cols-3"><div class="flex flex-col"><dt class="text-gray-600">Transactions every 24 hours</dt><dd class="order-first text-3xl font-semibold">44 million</dd></div><div class="flex flex-col"><dt class="text-gray-600">Assets under holding</dt><dd class="order-first text-3xl font-semibold">$119 trillion</dd></div></dl>', language)
    expect(result.creatable, result.reason).toBe(true)
    expect(result.rendererBody).toContain('<dl className="grid grid-cols-1 gap-8 sm:grid-cols-3">')
    expect(result.rendererBody.match(/<dd className="order-first text-3xl font-semibold"/g)).toHaveLength(2)
    expect(result.rendererBody.match(/<dt className="text-gray-600/g)).toHaveLength(2)
    expect(samples(result)).toEqual(expect.arrayContaining(["44 million", "Assets under holding"]))
  })

  // The Tailwind Plus Testimonial and Blog sections lost their quote and date styling.
  it(`${language}: keeps a quote, its author block and a date`, async () => {
    const result = await roundB('<figure><blockquote class="text-xl font-semibold"><p>A remarkable tool.</p></blockquote><figcaption><address class="not-italic">Judith Black</address><time datetime="2020-03-16" class="text-gray-500">Mar 16, 2020</time> <small class="text-xs">CEO</small></figcaption></figure>', language)
    expect(result.creatable, result.reason).toBe(true)
    for (const host of ['<blockquote className="text-xl font-semibold">', '<address className="not-italic">', '<time className="text-gray-500', '<small className="text-xs">'])
      expect(result.rendererBody).toContain(host)
    expect(samples(result)).toEqual(expect.arrayContaining(["A remarkable tool.", "Mar 16, 2020", "CEO"]))
  })

  // The Tailwind Plus Blog cards were one big link around a title and a summary.
  it(`${language}: turns a card that was one big link into a plain card`, async () => {
    const result = await roundB('<a href="#" class="group block rounded-lg border p-4"><h3 class="font-semibold">Boost your rate</h3><p class="text-sm">Illo sint voluptas.</p></a>', language)
    expect(result.creatable, result.reason).toBe(true)
    expect(result.rendererBody).toContain('<div className="group block rounded-lg border p-4">')
    expect(result.rendererBody).not.toMatch(/<a |<button/)
    expect(linkFields(result)).toEqual([])
    expect(samples(result)).toEqual(["Welcome", "Boost your rate", "Illo sint voluptas."])
    expect(result.summaries.map(({ key }) => key)).toContain("code.summaryCard")
  })

  it(`${language}: keeps the open FAQ row layout of a toggle button as plain text`, async () => {
    const result = await roundB('<button type="button" aria-expanded="true" class="flex w-full items-start justify-between text-left"><span class="text-base font-semibold">What is it?</span><span class="ml-6 flex h-7 items-center"><svg viewBox="0 0 24 24"><path d="M6 12h12" /></svg></span></button><p>It is a block.</p>', language)
    expect(result.creatable, result.reason).toBe(true)
    expect(result.rendererBody).toContain('<div className="flex w-full items-start justify-between text-left">')
    expect(linkFields(result)).toEqual([])
    expect(result.summaries).toEqual([])
  })

  it(`${language}: flattens a styled control with only text instead of keeping a fake button`, async () => {
    const result = await roundB('<button disabled class="inline-flex rounded-md bg-indigo-600 px-3 py-2 text-white">Sold out</button>', language)
    expect(result.creatable, result.reason).toBe(true)
    expect(result.rendererBody).not.toContain("bg-indigo-600")
    expect(samples(result)).toContain("Sold out")
  })

  // A child element can hold the whole label, so it must not come back as a fake button.
  it(`${language}: flattens a styled control whose text sits in a child element`, async () => {
    const result = await roundB('<button disabled class="inline-flex rounded-md bg-indigo-600 px-3 py-2 text-white"><span>Sold out</span></button>', language)
    expect(result.creatable, result.reason).toBe(true)
    expect(result.rendererBody).not.toMatch(/bg-indigo-600|inline-flex/)
    expect(samples(result)).toContain("Sold out")
  })

  // An icon-only button, such as a carousel arrow, keeps its box and colour, not its hover look.
  it(`${language}: keeps the frame of an icon-only button without its hover and focus styles`, async () => {
    const result = await roundB('<div class="flex gap-x-2"><button type="button" class="inline-flex size-8 items-center justify-center rounded-full text-gray-500 cursor-pointer hover:text-gray-800 focus:outline-hidden"><svg class="size-4" viewBox="0 0 16 16" fill="currentColor"><path d="M4 8h8" /></svg></button></div>', language)
    expect(result.creatable, result.reason).toBe(true)
    expect(result.rendererBody).toContain('<div className="flex gap-x-2"><span className="inline-flex size-8 items-center justify-center rounded-full text-gray-500 dark:text-muted-foreground"><svg className="size-4" viewBox="0 0 16 16" fill="currentColor"><path d="M4 8h8" /></svg></span></div>')
    expect(result.rendererBody).not.toMatch(/<button|type=|cursor-pointer|hover:|focus:/)
    expect(linkFields(result)).toEqual([])
    expect(result.warnings.map(({ code }) => code)).toEqual(["unsupported-element"])
  })

  // Rule (Fix round 1, 2026-12-20): the kept frame reuses the class check, so a refused class warns once.
  it(`${language}: reports a refused class of an icon-only link once`, async () => {
    const result = await roundB('<a href="#" class="inline-flex size-9 items-center justify-center rounded-md text-gray-500 [&_svg]:size-4"><svg viewBox="0 0 16 16"><path d="M4 8h8" /></svg></a>', language)
    expect(result.creatable, result.reason).toBe(true)
    expect(result.rendererBody).toContain('<span className="inline-flex size-9 items-center justify-center rounded-md text-gray-500 dark:text-muted-foreground"><svg viewBox="0 0 16 16">')
    expect(result.warnings.map(({ code, className }) => [code, className]))
      .toEqual([["unsupported-element", undefined], ["unsupported-class", "[&_svg]:size-4"]])
  })
}

// Real case: the Preline team section, pasted unchanged. Its 24 icon links were left
// out with their frame, so each person's icons stacked in a column and lost their
// colour. The fixture is lines 26-42 of that file, copied unchanged.
it("html: keeps the frame of each icon-only link in the real Preline team row", async () => {
  const row = readFileSync(new URL("./fixtures/preline-team-social.html", import.meta.url), "utf8")
  const code = `<section><h2>Welcome</h2>${row}</section>`
  const result = await checkPaste(code, "html")
  const frame = '<span className="inline-flex justify-center items-center text-gray-500 dark:text-neutral-400 rounded-full">'
  const drawings = [...row.matchAll(/<path d="([^"]+)"/g)].map(([, d]) => d)
  expect(drawings).toHaveLength(3)
  for (const d of drawings)
    expect(result.rendererBody).toContain(`${frame} <svg className="shrink-0 size-3.5" xmlns="http://www.w3.org/2000/svg" width="16" height="16" fill="currentColor" viewBox="0 0 16 16"><path d="${d}" /></svg> </span>`)
  expect(result.rendererBody.split(frame)).toHaveLength(4)
  expect(result.rendererBody).not.toMatch(/<a[\s>]|<button|href|onClick|tabIndex|role=|hover:|focus:/)
  expect(result.fields.map(({ path }) => path)).toEqual(["primary.heading"])
  // The same warnings as before: one per icon link, on lines 27, 32 and 37 of the pasted file.
  expect(result.warnings.map(({ code, line }) => [code, line]))
    .toEqual([["unsupported-element", 2], ["unsupported-element", 7], ["unsupported-element", 12]])
  for (const { range } of result.warnings) {
    expect(code.slice(range.start, range.end)).toMatch(/^<a class="inline-flex [^"]*" href="#">/)
    expect(code.slice(range.start, range.end)).toMatch(/<\/a>$/)
  }
  expect(result.summaries).toEqual([])
})

for (const language of ["html", "tsx"] as const) {
  // Round B, case B4: the Tailwind Plus CTA glow circle drew as a black half-circle.
  it(`${language}: leaves out a shape painted by a gradient instead of drawing it black`, async () => {
    const result = await roundB('<svg viewBox="0 0 24 24"><path d="M4 6h16" /><circle r="12" cx="12" cy="12" fill="url(#glow)" fill-opacity="0.7" /><defs><radialGradient id="glow"><stop stop-color="#7775D6" /></radialGradient></defs></svg>', language)
    expect(result.creatable, result.reason).toBe(true)
    expect(result.rendererBody).toContain('<path d="M4 6h16"')
    expect(result.rendererBody).not.toMatch(/<circle|url\(|Gradient/)
  })

  it(`${language}: leaves out a drawing whose every shape is painted by a gradient`, async () => {
    const result = await roundB('<p>Glow below</p><svg viewBox="0 0 1024 1024" class="absolute"><circle r="512" cx="512" cy="512" fill="url(#g)" /></svg>', language)
    expect(result.creatable, result.reason).toBe(true)
    expect(result.rendererBody).not.toContain("<svg")
  })
}

for (const language of ["html", "tsx"] as const) {
  // Round B, step 7: the line warnings repeated each left-out part several times.
  it(`${language}: names each kind of left-out part once and drops its line warnings`, async () => {
    const result = await roundB('<dialog id="a"><p>One</p></dialog><div popover="auto"><p>Two</p></div><a href="#" class="block"><h3>Card</h3><p>Text</p></a><p>Talk to our team about your next project today, we reply fast.</p><form><input type="email" /></form>', language)
    expect(result.creatable, result.reason).toBe(true)
    expect(result.summaries.map(({ key }) => key)).toEqual(["code.summaryHidden", "code.summaryCard", "code.summaryForm"])
    expect(result.warnings).toEqual([])
    for (const [locale, messages] of [["en", en], ["fr", fr]] as const) {
      const t = createTranslator({ locale, messages, namespace: "blocks.create" })
      for (const { key, message } of result.summaries)
        if (locale === "en") expect(t(key)).toBe(message)
        else expect(t(key)).not.toBe(message)
    }
  })

  it(`${language}: keeps only the refusal when a section is mostly a form`, async () => {
    const result = await roundB('<form><label>Your name</label><input /><label>Your message</label><textarea></textarea></form>', language)
    expect(result.creatable).toBe(false)
    expect(result.summaries).toEqual([])
    expect(result.warnings.map(({ code }) => code)).not.toContain("form-mostly")
  })
}

for (const language of ["html", "tsx"] as const) {
  // Round B repair 1, finding 1: a breakpoint position or a box-less root escaped the containment.
  it.each(["md:fixed inset-0", "lg:hover:!absolute top-0"])(`${language}: refuses a root positioned out of flow at a breakpoint (%s)`, async (classes) => {
    const code = `<section class="${classes}"><p>Menu</p></section>`
    const result = await previewFromCode(language === "tsx" ? code.replace("class=", "className=") : code, language, "Round B", "as-pasted")
    expect(result.creatable).toBe(false)
    expect(result.reasonInfo).toEqual({ key: "code.outOfFlow" })
  })

  // Repair 2, finding 5: a breakpoint `contents` becomes a box at that breakpoint.
  it(`${language}: keeps a box on the root that carries the containment`, async () => {
    const code = '<section class="contents md:contents text-gray-600"><h2>Welcome</h2><p>Kept</p></section>'
    const result = await previewFromCode(language === "tsx" ? code.replace("class=", "className=") : code, language, "Round B", "as-pasted")
    expect(result.creatable, result.reason).toBe(true)
    expect(result.rendererBody).toMatch(/^<section className="md:block text-gray-600[^"]* contain-paint">/)
    expect(result.rendererBody).not.toMatch(/^<section className="[^"]*\bcontents\b/)
  })

  // Round B repair 2, finding 5: removing `md:contents` left `hidden md:contents` hidden at every size,
  // and a decoration placed with `before:absolute` refused its root.
  it.each([
    ["hidden md:contents", "<h2>Welcome</h2><p>Kept</p>", /^<section className="hidden md:block contain-paint">/],
    ["hidden md:!contents lg:contents!", "<h2>Welcome</h2>", /^<section className="hidden md:!block lg:block! contain-paint">/],
    ["relative before:absolute before:inset-0", "<h2>Welcome</h2>", /^<section className="relative before:absolute before:inset-0 contain-paint">/],
  ])(`${language}: keeps the root of %s visible where the paste shows it`, async (classes, inner, root) => {
    const code = `<section class="${classes}">${inner}</section>`
    const result = await previewFromCode(language === "tsx" ? code.replace("class=", "className=") : code, language, "Round B", "as-pasted")
    expect(result.creatable, result.reason).toBe(true)
    expect(result.rendererBody).toMatch(root)
  })
}

// Repair 3, finding 3 of the review of repair 2: a root that sets its own containment, or cannot
// hold paint containment, let a decoration placed with `before:absolute` escape the block.
const decor = "before:absolute before:-inset-20 before:bg-red-500"
const escape = (classes: string, language: "html" | "tsx", style = "") => {
  const styled = !style ? "" : language === "tsx" ? ` style={{ ${style.replace(/^([\w-]+):\s*(.+)$/, '$1: "$2"')} }}` : ` style="${style}"`
  return `<section ${language === "tsx" ? "className" : "class"}="${classes}"${styled}><h2>Welcome</h2></section>`
}
for (const language of ["html", "tsx"] as const) {
  it.each([
    ["the review example", escape(`relative contain-none! ${decor}`, language)],
    ["the important mark first", escape(`relative !contain-none ${decor}`, language)],
    ["a variant", escape(`relative md:contain-none ${decor}`, language)],
    ["a variant with the mark", escape(`relative md:!contain-none ${decor}`, language)],
    ["another containment", escape(`relative contain-layout ${decor}`, language)],
    ["an arbitrary containment", escape(`relative [contain:none]! ${decor}`, language)],
    ["an inline style", escape(`relative ${decor}`, language, "contain: none")],
    ["a root with containment and no decoration", escape("contain-none text-gray-600", language)],
    ["an inline root", escape(`inline relative ${decor}`, language)],
    ["a table row root at a width", escape(`relative md:table-row after:absolute after:inset-0`, language)],
  ])(`${language}: refuses a root whose decoration could escape the block: %s`, async (_name, code) => {
    const result = await previewFromCode(code, language, "Round B", "as-pasted")
    expect(result.creatable).toBe(false)
    // Week 1 (release 0.5.4): the sentence about a fixed or absolute outer element was false here.
    expect(result.reasonInfo).toEqual({ key: "code.cannotAdapt" })
    await expect(generateFromCode(code, language, "Round B", "as-pasted")).rejects.toThrow(result.reason!)
  })

  it.each([
    ["a plain decorated root", escape(`relative ${decor}`, language)],
    ["an inline-block decorated root", escape(`inline-block relative ${decor}`, language)],
    ["a decorated child with its own containment", `<section><div ${language === "tsx" ? "className" : "class"}="relative contain-none ${decor}"><p>Framed</p></div></section>`],
    // Week 1 (release 0.5.4): the section wrapper the emitter adds carries the containment.
    ["one of two roots", language === "tsx"
      ? `<><div className="relative contain-none ${decor}"><p>Framed</p></div><p>Kept</p></>`
      : `<div class="relative contain-none ${decor}"><p>Framed</p></div><p>Kept</p>`],
  ])(`${language}: keeps %s inside the block's containment`, async (_name, code) => {
    const result = await previewFromCode(code, language, "Round B", "as-pasted")
    expect(result.creatable, result.reason).toBe(true)
    expect(result.rendererBody).toMatch(/^<section className="[^"]*contain-paint">/)
  })
}

// Week 1 (release 0.5.4), finding 3 of the third review of round B: the block's paint containment sits on
// a lone pasted section, or on the section wrapper the emitter adds. A pasted section root is kept only
// when its emitted classes leave a box that holds paint containment, whatever the section holds.
const pasted = (code: string, language: "html" | "tsx") => language === "html" ? code
  : code.replaceAll("class=", "className=")
const card = (name: string) =>
  `<div class="relative rounded-xl p-6 before:absolute before:-inset-2 before:-z-10 before:bg-indigo-500/20"><h3>${name}</h3><p>For one site</p></div>`
for (const language of ["html", "tsx"] as const) {
  it.each([
    ["the review paste: an inline root with a decorated child", `<section class="inline"><span class="relative ${decor}">Welcome</span></section>`],
    ["an inline root with translated art", '<section class="inline"><h2>Welcome</h2><div class="-translate-x-40 -mt-20 bg-red-500 p-8"><p>Art</p></div></section>'],
    ["an inline root with text only", '<section class="inline"><h2>Welcome</h2><p>Text only</p></section>'],
    ["a root inline at a breakpoint", '<section class="md:inline"><h2>Welcome</h2></section>'],
    ["a table row root", '<section class="table-row"><h2>Welcome</h2></section>'],
    ["a containment override", '<section class="contain-none"><h2>Welcome</h2></section>'],
    ["an important containment override", '<section class="contain-none!"><h2>Welcome</h2></section>'],
    ["a containment override behind variants", '<section class="lg:hover:!contain-none"><h2>Welcome</h2></section>'],
  ])(`${language}: refuses a root that cannot hold the block's paint containment: %s`, async (_name, html) => {
    const code = pasted(html, language)
    const result = await previewFromCode(code, language, "Round B", "as-pasted")
    expect(result.creatable).toBe(false)
    expect(result.reasonInfo).toEqual({ key: "code.cannotAdapt" })
    await expect(generateFromCode(code, language, "Round B", "as-pasted")).rejects.toThrow(result.reason!)
  })

  it.each([
    ["a decoration that sets its own display", `<section class="relative before:inline ${decor}"><h2>Welcome</h2></section>`,
      `relative before:inline ${decor} contain-paint`, decor],
    ["a lone contain-paint root", '<section class="contain-paint"><h2>Welcome</h2></section>', "contain-paint contain-paint", ""],
    ["a contain-content root", '<section class="contain-content"><h2>Welcome</h2></section>', "contain-content contain-paint", ""],
    ["a contain-strict root", '<section class="contain-strict h-96"><h2>Welcome</h2></section>', "contain-strict h-96 contain-paint", ""],
    ["a root shown at a breakpoint", '<section class="hidden md:flex"><h2>Welcome</h2></section>', "hidden md:flex contain-paint", ""],
    ["a boxed hero with a background layer", '<section class="relative isolate overflow-hidden bg-white py-24"><div class="absolute inset-0 -z-10 bg-indigo-100"></div><h1>Build faster</h1><p>Ship the page today.</p></section>',
      "relative isolate overflow-hidden bg-white py-24 dark:bg-background contain-paint", "absolute inset-0 -z-10"],
    ["a grid of decorated cards", `<section class="py-16"><h2>Plans</h2><div class="grid gap-6 md:grid-cols-3">${card("Basic")}${card("Team")}</div></section>`,
      "py-16 contain-paint", "before:absolute before:-inset-2 before:-z-10"],
  ])(`${language}: creates %s with the containment on its root`, async (_name, html, root, decoration) => {
    const code = pasted(html, language)
    const preview = await previewFromCode(code, language, "Round B", "as-pasted")
    expect(preview.creatable, preview.reason).toBe(true)
    expect(preview.rendererBody.startsWith(`<section className="${root}">`)).toBe(true)
    expect(preview.rendererBody).toContain(decoration)
    expect((await generateFromCode(code, language, "Round B", "as-pasted")).rendererBody).toBe(preview.rendererBody)
  })

  // The class filter drops arbitrary properties, so none of them reaches the emitted root. A pasted
  // containment the block cannot keep is still refused, as before.
  it.each([
    ["[position:absolute]", true], ["[display:contents]", true], ["[contain:none]", false],
  ])(`${language}: leaves the arbitrary property %s off the root`, async (property, creatable) => {
    const result = await previewFromCode(pasted(`<section class="${property} py-8"><h2>Welcome</h2></section>`, language),
      language, "Round B", "as-pasted")
    expect(result.rendererBody.startsWith('<section className="py-8 contain-paint">')).toBe(true)
    expect(result.creatable, result.reason).toBe(creatable)
    if (!creatable) expect(result.reasonInfo).toEqual({ key: "code.cannotAdapt" })
  })
}

for (const language of ["html", "tsx"] as const) {
  // Round B repair 1, finding 2: hidden words were dropped and the link showed only its sr-only label.
  // Repair 2, finding 2: the visible label paired with its sr-only alternative stays one styled link.
  it(`${language}: keeps hidden words visible and drops only a hidden arrow`, async () => {
    const words = await roundB('<a href="/buy" class="rounded bg-indigo-600 px-3 py-2"><span aria-hidden="true">Buy</span><span class="sr-only">Buy now</span></a>', language)
    expect(words.creatable, words.reason).toBe(true)
    expect(linkFields(words)).toEqual(["primary.link1"])
    expect(words.fields).toEqual([
      { path: "primary.heading", kind: "richText", sample: "Welcome" },
      { path: "primary.link1Label", kind: "text", sample: "Buy" },
      { path: "primary.link1", kind: "link", sample: { type: "none" } },
    ])
    expect(words.rendererBody).toMatch(/<a className="rounded bg-indigo-600 px-3 py-2" href=\{blockLinkAttrs\(primary\.link1, ctx\)[^>]*><span><Text [^>]*fieldPath="primary\.link1Label"[^>]*\/><\/span><\/a>/)
    expect(words.rendererBody).not.toMatch(/aria-hidden|sr-only|Buy now|\/buy/)
    const arrow = await roundB('<a href="/more">Read more <span aria-hidden="true">&rarr;</span></a>', language)
    expect(samples(arrow)).toContain("Read more")
    expect(arrow.rendererBody).not.toContain("\u2192")
    expect(linkFields(arrow)).toEqual(["primary.link1"])
  })
}

// Repair 3, finding 1 of the review of repair 2: a responsive alternative or label lost its words at some width.
type Words = { text: string; classes: string[]; ariaHidden: boolean }
const hiddenAt = (classes: string[], md: boolean, base: string, shown: RegExp) => classes
  .map(token => token.replace(/^!|!$/g, "").replace(/:!/, ":"))
  .reduce((hidden, token) => token === base ? true
    : md && token === `md:${base}` ? true
    : md && shown.test(token) ? false : hidden, false)
const visibleAt = (words: Words[], md: boolean) => words.filter(word =>
  !hiddenAt(word.classes, md, "hidden", /^md:(?:inline|block|flex|inline-block)$/) &&
  !hiddenAt(word.classes, md, "sr-only", /^md:not-sr-only$/)).map(word => word.text)
const readAt = (words: Words[], md: boolean) => words.filter(word => !word.ariaHidden &&
  !hiddenAt(word.classes, md, "hidden", /^md:(?:inline|block|flex|inline-block)$/)).map(word => word.text)
const sourceWords = (markup: string): Words[] => [...markup.matchAll(/<span( aria-hidden="true")?(?: class="([^"]*)")?>([^<]*)<\/span>/g)]
  .map(([, hidden, classes, text]) => ({ text: text!, classes: (classes ?? "").split(/\s+/).filter(Boolean), ariaHidden: !!hidden }))
const emittedWords = (result: Awaited<ReturnType<typeof previewFromCode>>): Words[] =>
  [...result.rendererBody.matchAll(/(?:<span(?: className="([^"]*)")?>)?(<Text [^>]*\/>)/g)]
    .map(([, outer, tag]) => [outer, /fieldPath="([^"]+)"/.exec(tag!)?.[1], /className="([^"]*)"/.exec(tag!)?.[1]])
    .filter(([, path]) => path !== "primary.heading")
    .map(([outer, path, own]) => ({
      text: String(result.fields.find(field => field.path === path)?.sample ?? ""),
      classes: `${outer ?? ""} ${own ?? ""}`.split(/\s+/).filter(Boolean),
      ariaHidden: false,
    }))

for (const language of ["html", "tsx"] as const) {
  it.each([
    ["a plain pair", "", "sr-only", true],
    ["a responsive alternative", "", "sr-only md:not-sr-only", false],
    ["a responsive alternative, important after", "", "sr-only md:not-sr-only!", false],
    ["a responsive alternative, important before", "", "sr-only md:!not-sr-only", false],
    ["a responsive label", "md:hidden", "sr-only", false],
    ["a label hidden until a width", "hidden md:inline", "sr-only", false],
    ["a label made invisible at a width", "lg:invisible", "sr-only", false],
    ["both responsive", "md:hidden", "sr-only md:not-sr-only", false],
  ] as const)(`${language}: keeps a label at every width for %s`, async (_name, label, alternative, paired) => {
    const markup = `<span aria-hidden="true"${label ? ` class="${label}"` : ""}>Buy</span><span class="${alternative}">Buy now</span>`
    const result = await roundB(`<a href="/buy" class="rounded bg-indigo-600">${markup}</a>`, language)
    expect(result.creatable, result.reason).toBe(true)
    const words = emittedWords(result)
    for (const md of [false, true]) {
      expect(readAt(words, md).join(" ").trim(), `read at ${md ? "md" : "base"}`).not.toBe("")
      expect(visibleAt(words, md), `shown at ${md ? "md" : "base"}`).toEqual(visibleAt(sourceWords(markup), md))
    }
    if (paired) {
      expect(linkFields(result)).toEqual(["primary.link1"])
      expect(samples(result)).toEqual(["Welcome", "Buy", { type: "none" }])
    } else {
      // Not one label: as before repair 2, both keep their own words and classes.
      expect(samples(result)).toEqual(["Welcome", "Buy", "Buy now"])
      expect(result.rendererBody).toContain(`className="${alternative}"`)
      if (label) expect(result.rendererBody).toContain(`className="${label}"`)
    }
  })
}

// Round B repair 1, finding 3: a disclosure attribute counts by its presence, whatever its value.
it.each([
  ["tsx", '<button aria-expanded={false}>Menu</button>', "Menu"],
  ["tsx", '<button aria-haspopup="menu">Account</button>', "Account"],
  ["tsx", '<button aria-controls="panel-1">Details</button>', "Details"],
  ["html", '<button aria-haspopup="menu">Account</button>', "Account"],
  ["html", '<button aria-controls="panel-1">Details</button>', "Details"],
] as const)("%s: never turns %s into a link", async (language, markup, text) => {
  const result = await roundB(markup, language)
  expect(result.creatable, result.reason).toBe(true)
  expect(linkFields(result)).toEqual([])
  expect(samples(result)).toContain(text)
  expect(result.rendererBody).not.toMatch(/<a |<button/)
})

for (const language of ["html", "tsx"] as const) {
  // Round B repair 1, finding 6: a 600,000-character paragraph was created, and a page
  // holding its sample could never be published (512 KiB publication ceiling).
  it(`${language}: refuses a section whose sample alone cannot fit a publishable page`, async () => {
    const code = `<section><h2>Welcome</h2><p>${"word ".repeat(120_000)}</p></section>`
    const result = await previewFromCode(code, language, "Round B", "as-pasted")
    expect(result.creatable).toBe(false)
    expect(result.reasonInfo).toEqual({ key: "code.tooLargeToPublish" })
    await expect(generateFromCode(code, language, "Round B", "as-pasted")).rejects.toThrow()
    for (const [locale, messages] of [["en", en], ["fr", fr]] as const)
      expect(createTranslator({ locale, messages, namespace: "blocks.create" })("code.tooLargeToPublish")).not.toMatch(/tooLargeToPublish/)
    // The sample is measured, never shortened: a long section that fits is still created whole.
    const fits = await previewFromCode(`<section><h2>Welcome</h2><p>${"word ".repeat(20_000)}</p></section>`, language, "Round B", "as-pasted")
    expect(fits.creatable, fits.reason).toBe(true)
    expect(String(fits.fields.find(field => field.path !== "primary.heading")?.sample).length).toBeGreaterThanOrEqual(99_999)
  })
}

for (const language of ["html", "tsx"] as const) {
  // Round B repair 1, item 7: a linked image-and-title card lost its destination without a word.
  it(`${language}: names a linked image card that became a plain card`, async () => {
    const result = await roundB('<a href="/product" class="group block"><img src="/a.png" alt="Bag" class="rounded-lg" /><h3>Product</h3></a>', language)
    expect(result.creatable, result.reason).toBe(true)
    expect(linkFields(result)).toEqual([])
    expect(result.summaries.map(({ key }) => key)).toEqual(["code.summaryCard"])
    const image = await roundB('<a href="/product"><img src="/a.png" alt="Bag" /></a>', language)
    expect(image.summaries).toEqual([])
  })
}

for (const language of ["html", "tsx"] as const) {
  // Round B repair 2, finding 4: the measure left out the block id and the page around the
  // sample, so a 524,220-character paragraph passed and its page could never be published.
  it(`${language}: measures the stored sample inside the smallest publishable page`, { timeout: 120_000 }, async () => {
    const section = (length: number) => `<section><p>${"a".repeat(length)}</p></section>`
    const reviewer = await previewFromCode(section(524_220), language, "Round B", "as-pasted")
    expect(reviewer.creatable).toBe(false)
    expect(reviewer.reasonInfo).toEqual({ key: "code.tooLargeToPublish" })

    // Built here, apart from server.ts: a routable Home page holding only the stored sample.
    // Repair 3, finding 1: the smallest page the checklist lets publish has a one-character
    // heading and a one-character address (a saved draft needs an address).
    const envelope = (block: unknown, title = "H"): LocalePublicationCandidatePayload => ({
      page: { id: "k".repeat(32), pageType: "page" },
      locale: "en",
      localized: { slug: "h", content: { ...writePageHeading(pageContentType, { title }), blocks: [block] } },
      shared: { system: {}, descriptor: {} },
      route: { kind: "routable", canonicalPath: "/", ancestry: [] },
    })
    const blockers = (payload: LocalePublicationCandidatePayload) => buildPrePublishChecklist({
      _id: payload.page.id, _creationTime: 0, pageType: "page", slug: payload.localized.slug, status: "draft",
      createdAt: 0, updatedAt: 0, content: { en: payload.localized.content },
    } as unknown as Doc<"pages">, { defaultLocale: "en", enabledLocales: ["en"], homePageId: payload.page.id as Doc<"pages">["_id"] })
      .blockers.map(({ code }) => code)
    const stored = async (length: number) => {
      const { spec } = await generateFromCode(section(length), language, "Round B", "as-pasted")
      return { id: "00000000-0000-4000-8000-000000000000", type: spec.type, enabled: true,
        primary: spec.preview!.primary, items: spec.preview!.items }
    }
    const overhead = serializeLocalePublicationCandidate(envelope(await stored(1))).payloadBytes - 1
    const fits = MAX_LOCALE_PUBLICATION_CANDIDATE_BYTES - overhead
    const exact = await previewFromCode(section(fits), language, "Round B", "as-pasted")
    expect(exact.creatable, exact.reason).toBe(true)
    expect(exact.fields.map(field => String(field.sample).length)).toEqual([fits])
    const block = await stored(fits)
    expect(serializeLocalePublicationCandidate(envelope(block)).payloadBytes).toBe(MAX_LOCALE_PUBLICATION_CANDIDATE_BYTES)
    // The exact fit passes the real publication checklist; an empty or blank heading never could.
    expect(blockers(envelope(block))).toEqual([])
    for (const title of ["", " "]) expect(blockers(envelope(block, title))).toEqual(["missing_heading"])

    const over = await previewFromCode(section(fits + 1), language, "Round B", "as-pasted")
    expect(over.creatable).toBe(false)
    expect(over.reasonInfo).toEqual({ key: "code.tooLargeToPublish" })
    const longer = JSON.parse(JSON.stringify(block).replace("a".repeat(fits), "a".repeat(fits + 1)))
    expect(() => serializeLocalePublicationCandidate(envelope(longer))).toThrow()
  })
}

// Lists unit 1: a pasted ul or ol of same-shape items becomes one block list.
describe("pasted lists become block lists", () => {
  type Result = Awaited<ReturnType<typeof previewFromCode>>
  const item = (title: string, text: string) =>
    `<li class="flex gap-3"><h3 class="font-semibold">${title}</h3><p class="text-gray-600">${text}</p></li>`
  const section = (list: string, heading = '<h2 class="text-3xl">Features</h2>') =>
    `<section class="py-12">${heading}${list}</section>`
  const three = section('<ul class="mt-6 space-y-4">' +
    item("Fast", "Loads quickly.") + item("Safe", "Checks every paste.") + item("Simple", "One place to edit.") + "</ul>")
  const tsx = (html: string) => html.replaceAll("class=", "className=")
  const kinds = (result: Result) => Object.fromEntries(Object.entries(result.spec.primary.fields).map(([key, field]) => [key, field.kind]))
  const rows = (result: Result, name = "list1") => (result.spec.preview!.primary as Record<string, unknown>)[name]
  const mapsOver = (name: string) => `{Array.isArray(primary.${name}) && primary.${name}.map((item0, index0) => (<li key={`
  // Preview and Create agree: same settled spec, same canonical renderer, same selected stylesheet.
  async function check(code: string, language: "html" | "tsx", look: "as-pasted" | "site-styles" = "as-pasted") {
    const preview = await previewFromCode(code, language, "Feature list", look)
    expect(preview.creatable, preview.reason).toBe(true)
    const created = await generateFromCode(code, language, "Feature list", look)
    expect(created).toEqual({
      spec: parseBlockSpecJson(JSON.stringify(preview.spec)),
      rendererBody: preview.rendererBody, styleSource: preview.styleSource,
    })
    return preview
  }
  const translate = (key: "code.nestedList" | "code.mixedList" | "code.cannotAdapt" | "code.summaryListIcons" | "code.partNotCopied") => (["en", "fr"] as const).map(locale =>
    createTranslator({ locale, messages: locale === "en" ? en : fr, namespace: "blocks.create" })(key))

  // Case 1.
  it.each(["as-pasted", "site-styles"] as const)("a ul of three same-shape items is one list of three rows (%s)", async look => {
    const result = await check(three, "html", look)
    expect(result.spec.primary.fields).toEqual({
      heading: { kind: "richText", config: { contract: "title", heading: { role: "blockTitle" } } },
      list1: { kind: "list", config: { min: 1 }, item: { kind: "group", fields: {
        title: { kind: "richText", config: { contract: "title", heading: { role: "itemTitle", parent: "primary.heading" } } },
        text: { kind: "text" },
      } } },
    })
    expect(rows(result)).toEqual([
      { title: "Fast", text: "Loads quickly." },
      { title: "Safe", text: "Checks every paste." },
      { title: "Simple", text: "One place to edit." },
    ])
    expect(result.rendererBody).toContain(`<ul className="mt-6 space-y-4">${mapsOver("list1")}`)
    expect(result.rendererBody.match(/<li /g)).toHaveLength(1)
    expect(result.rendererBody).not.toMatch(/Fast|Safe|Simple/)
    expect(result.warnings).toEqual([])
  })

  // Case 2.
  it("the same list as literal TSX with keys gives the same block, without the pasted keys", async () => {
    const html = await check(three, "html")
    let n = 0
    const keyed = tsx(three).replace(/<li /g, () => `<li key="pasted-${++n}" `)
    const result = await check(keyed, "tsx")
    expect(result.spec.primary.fields).toEqual(html.spec.primary.fields)
    expect(rows(result)).toEqual(rows(html))
    expect(result.rendererBody).toBe(html.rendererBody)
    expect(result.rendererBody).not.toContain("pasted-")
  })

  // Case 3.
  it("a one-item ol is a list of one row", async () => {
    const result = await check(section('<ol class="list-decimal"><li>Only step</li></ol>'), "html")
    expect(rows(result)).toEqual([{ text: "Only step" }])
    expect(result.rendererBody).toContain(`<ol className="list-decimal">${mapsOver("list1")}`)
  })

  // Case 4.
  it("items with a picture keep each alt as row data and never the pasted address", async () => {
    const person = (name: string) => `<li class="flex"><img class="size-16" src="https://placehold.co/64x64?secret=1" alt="${name}"><p>${name}</p></li>`
    const result = await check(section(`<ul>${person("Ada")}${person("Grace")}</ul>`), "html")
    expect(kinds(result)).toEqual({ heading: "richText", list1: "list" })
    expect((rows(result) as { image1: { alt: string } }[]).map(row => row.image1.alt)).toEqual(["Ada", "Grace"])
    expect(JSON.stringify(result.spec) + result.rendererBody).not.toMatch(/placehold\.co|secret/)
  })

  // Case 5.
  it("plain bullets and identical checkmarks each become one text field per row", async () => {
    const check5 = '<svg class="size-5" viewBox="0 0 20 20" aria-hidden="true"><path d="M5 10l3 3 7-7" /></svg>'
    const bullets = await check(section("<ul><li>One</li><li>Two</li><li>Three</li></ul>"), "html")
    const checks = await check(section(`<ul>${["One", "Two", "Three"].map(t => `<li class="flex">${check5}<span>${t}</span></li>`).join("")}</ul>`), "html")
    for (const result of [bullets, checks]) {
      expect(kinds(result)).toEqual({ heading: "richText", list1: "list" })
      expect(rows(result)).toEqual([{ text: "One" }, { text: "Two" }, { text: "Three" }])
    }
    expect(checks.rendererBody.match(/<svg /g)).toHaveLength(1)
  })

  // Case 6.
  it("keeps forty rows whole, folds sibling lists one by one and refuses a paste with one list that does not fold", async () => {
    const forty = await check(section(`<ul>${Array.from({ length: 40 }, (_, i) => `<li>Item ${i + 1}</li>`).join("")}</ul>`), "html")
    expect((rows(forty) as { text: string }[]).map(row => row.text)).toEqual(Array.from({ length: 40 }, (_, i) => `Item ${i + 1}`))
    const five = await check(section(Array.from({ length: 5 }, (_, i) => `<ul><li>A${i}</li><li>B${i}</li></ul>`).join("")), "html")
    expect(kinds(five)).toEqual({ heading: "richText", list1: "list", list2: "list", list3: "list", list4: "list", list5: "list" })
    expect(rows(five, "list5")).toEqual([{ text: "A4" }, { text: "B4" }])
    // One good list and one bad list: the whole paste is refused, nothing is kept.
    const mixed = section("<ul><li>A</li><li>B</li></ul><ul><li>A</li><li><p>B</p></li></ul><ol><li>C</li></ol>")
    const refused = await previewFromCode(mixed, "html", "Feature list", "as-pasted")
    expect(refused.creatable).toBe(false)
    expect(refused.reasonInfo).toEqual({ key: "code.mixedList" })
    await expect(generateFromCode(mixed, "html", "Feature list", "as-pasted")).rejects.toThrow(refused.reason!)
  })

  // Case 7 (owner 2026-12-21): a list that does not fold refuses the whole paste, once, with the
  // text for its cause: nested lists first, then items that differ, then the generic refusal.
  const refusalTexts = {
    "code.nestedList": ["From code can't convert nested lists.", "« Depuis le code » ne convertit pas les listes imbriquées."],
    "code.mixedList": ["From code can't convert a list whose items have different structures. Split it into separate lists.",
      "« Depuis le code » ne convertit pas une liste dont les éléments ont des structures différentes. Séparez-la en plusieurs listes."],
    "code.cannotAdapt": [en.blocks.create.code.cannotAdapt, fr.blocks.create.code.cannotAdapt],
  } as const
  it.each([
    ["not-alike", "html", "<ul><li><p>A</p></li><li><p>A</p><p>B</p></li></ul>", "code.mixedList"],
    ["classes-differ", "html", '<ul><li class="p-2">A</li><li class="p-2 bg-indigo-600">B</li></ul>', "code.mixedList"],
    // List unit 2: a link inside a row's text would lose its own destination.
    ["link-or-button", "html", '<ul><li>Read <a href="/a">A</a></li><li>Read <a href="/b">B</a></li></ul>', "code.cannotAdapt"],
    ["link-or-button", "html", "<ul><li><button>A</button></li><li><button>B</button></li></ul>", "code.cannotAdapt"],
    ["list-inside", "html", "<ul><li>A<ul><li>A1</li></ul></li><li>B<ul><li>B1</li></ul></li></ul>", "code.nestedList"],
    // Nesting is named before the button that the fold meets first.
    ["link-or-button", "html", "<ul><li><button>A</button><ul><li>A1</li></ul></li><li>B</li></ul>", "code.nestedList"],
    ["separators", "html", '<ul><li class="inline">A</li> <li class="inline">B</li></ul>', "code.cannotAdapt"],
    ["non-li-child", "html", "<ul><li>A</li><p>Not an item</p></ul>", "code.cannotAdapt"],
    ["unsupported-expression", "tsx", "<ul><li>Kept</li>{extra}</ul>", "code.cannotAdapt"],
    ["decoration-only", "html", '<ul><li><svg viewBox="0 0 4 4"><path d="M0 0h4" /></svg></li><li><svg viewBox="0 0 4 4"><path d="M0 0h4" /></svg></li></ul>', "code.cannotAdapt"],
  ] as const)("refuses a paste with a %s list (%s), with %s", async (reason, language, list, key) => {
    const code = section(list)
    expect(analyseLists(language === "html" ? parseBlockHtml(code) : parseBlockTsx(code))!.lists
      .map(plan => plan.accepted ? plan.name : plan.reason)).toEqual([reason])
    const preview = await previewFromCode(code, language, "Feature list", "as-pasted")
    expect(preview.creatable).toBe(false)
    expect(preview.reasonInfo).toEqual({ key })
    expect(preview.reason).toBe(refusalTexts[key][0])
    expect(translate(key)).toEqual(refusalTexts[key])
    const refusals = preview.warnings.filter(warning => warning.reasonInfo)
    expect(refusals).toHaveLength(1)
    expect(code.slice(refusals[0]!.range.start, refusals[0]!.range.end)).toBe(list)
    expect(preview.warnings.map(({ code }) => code)).not.toContain("fixed-list")
    await expect(generateFromCode(code, language, "Feature list", "as-pasted")).rejects.toThrow(preview.reason!)
  })

  // The owner's library pricing shape (three tiers, 2026-12-21): one list whose plain items and
  // data-disabled items with a screen-reader note differ. As two separate lists, both fold.
  const plus = '<span class="inline-flex h-6 items-center"><svg viewBox="0 0 16 16" aria-hidden="true" class="size-4 fill-gray-400"><path d="M8 3v10M3 8h10" /></svg></span>'
  const plain = (text: string) => `<li class="group flex items-start gap-4 text-sm/6 text-gray-600 data-disabled:text-gray-400">${plus}${text}</li>`
  const disabled = (text: string) => `<li data-disabled class="group flex items-start gap-4 text-sm/6 text-gray-600 data-disabled:text-gray-400">${plus}<span class="sr-only">Not included:</span>${text}</li>`
  const included = ["Custom domains", "Edge content delivery", "Advanced analytics"]
  const excluded = ["Quarterly workshops", "Single sign-on", "Priority phone support"]
  const tier = (lists: string) => `<section class="py-12"><h3 class="text-sm/6 font-medium">Start selling with:</h3>${lists}</section>`
  it("refuses the pricing list whose items have different structures, and folds the same items as two lists", async () => {
    const one = tier(`<ul class="mt-3 space-y-3">${included.map(plain).join("")}${excluded.map(disabled).join("")}</ul>`)
    const refused = await previewFromCode(one, "html", "Pricing", "as-pasted")
    expect(refused.creatable).toBe(false)
    expect(refused.reasonInfo).toEqual({ key: "code.mixedList" })
    expect(refused.warnings.filter(warning => warning.reasonInfo)).toHaveLength(1)
    await expect(generateFromCode(one, "html", "Pricing", "as-pasted")).rejects.toThrow(refusalTexts["code.mixedList"][0])
    const two = await check(tier(`<ul class="mt-3 space-y-3">${included.map(plain).join("")}</ul>` +
      `<ul class="mt-3 space-y-3">${excluded.map(disabled).join("")}</ul>`), "html")
    expect(kinds(two)).toEqual({ heading: "richText", list1: "list", list2: "list" })
    expect(rows(two)).toEqual(included.map(text => ({ text })))
    expect(rows(two, "list2")).toEqual(excluded.map(text2 => ({ text: "Not included:", text2 })))
  })

  // Lists that reach the block outside the fold: an empty list, and a list inside a link with one label.
  it.each([
    ["an empty list", '<ul class="mt-6 space-y-4"></ul>'],
    ["a list inside a single-label link", '<a href="/docs" class="block"><ul><li>Read the docs</li></ul></a>'],
  ])("refuses a paste with %s, with the generic text", async (_, list) => {
    const code = section(list)
    const preview = await previewFromCode(code, "html", "Feature list", "as-pasted")
    expect(preview.creatable).toBe(false)
    expect(preview.reasonInfo).toEqual({ key: "code.cannotAdapt" })
    await expect(generateFromCode(code, "html", "Feature list", "as-pasted")).rejects.toThrow(en.blocks.create.code.cannotAdapt)
  })

  // List unit 4 (owner 2026-12-21, "ok strip for now"): items alike except for their icons.
  const icon = (d: string) => `<svg class="size-5" viewBox="0 0 20 20" aria-hidden="true"><path d="${d}" /></svg>`
  const iconList = (...drawings: string[]) => '<ul role="list" class="space-y-4">' +
    drawings.map((d, i) => `<li class="flex gap-x-3">${icon(d)}<span>Item ${i + 1}</span></li>`).join("") + "</ul>"
  it("a list whose items have different icons is one editable list, with one message per paste", async () => {
    const one = await check(section(iconList("M3 3h14", "M10 2l8 16", "M4 10h12")), "html")
    expect(kinds(one)).toEqual({ heading: "richText", list1: "list" })
    expect(rows(one)).toEqual([{ text: "Item 1" }, { text: "Item 2" }, { text: "Item 3" }])
    expect(one.rendererBody).toContain(mapsOver("list1"))
    expect(one.rendererBody).not.toContain("<svg")
    expect(one.summaries).toEqual([{ key: "code.summaryListIcons", message: "Copying icons in list items is not supported yet." }])
    expect(translate("code.summaryListIcons")).toEqual([
      "Copying icons in list items is not supported yet.",
      "La copie des icônes dans les éléments de liste n'est pas prise en charge pour le moment.",
    ])
    const two = await check(section(iconList("M3 3h14", "M10 2l8 16") + iconList("M4 10h12", "M2 2h4")), "html")
    expect(kinds(two)).toEqual({ heading: "richText", list1: "list", list2: "list" })
    expect(two.summaries.map(({ key }) => key)).toEqual(["code.summaryListIcons"])
    // The same icon in every item: unchanged, and no message.
    const same = await check(section(iconList("M3 3h14", "M3 3h14")), "html")
    expect(same.rendererBody.match(/<svg /g)).toHaveLength(1)
    expect(same.summaries).toEqual([])
  })

  // Fix round 1: a real library icon carries data-slot (and clip-rule), which is not copied.
  const slotIcon = (d: string) => '<svg viewBox="0 0 20 20" fill="currentColor" data-slot="icon" aria-hidden="true" ' +
    `class="size-5"><path d="${d}" clip-rule="evenodd" fill-rule="evenodd" /></svg>`
  const slotList = (...drawings: string[]) => '<ul role="list">' +
    drawings.map((d, i) => `<li class="flex gap-x-3">${slotIcon(d)}<span>Item ${i + 1}</span></li>`).join("") + "</ul>"
  it("covers what the left-out icons held with the one icon message", async () => {
    const one = await check(section(slotList("M3 3h14", "M10 2l8 16", "M4 10h12")), "html")
    expect(one.warnings).toEqual([])
    expect(one.summaries.flatMap(({ key }) => translate(key as "code.summaryListIcons"))).toEqual([
      "Copying icons in list items is not supported yet.",
      "La copie des icônes dans les éléments de liste n'est pas prise en charge pour le moment.",
    ])
    // Fix round 2: an icon every item shares stays; its slot name and clip rule change nothing.
    const same = await check(section(slotList("M3 3h14", "M3 3h14")), "html")
    expect(same.summaries).toEqual([])
    expect(same.warnings).toEqual([])
    expect(same.rendererBody.match(/<svg /g)).toHaveLength(1)
    // A kept class that reads the slot would lose its style: that message stays.
    const code = section(slotList("M3 3h14", "M3 3h14").replaceAll('class="size-5"', 'class="size-5 data-slot:text-indigo-600"'))
    const variant = await check(code, "html")
    expect(variant.warnings.map(({ range, messageKey }) => [code.slice(range.start, range.end), messageKey]))
      .toEqual([['data-slot="icon"', "code.partNotCopied"], ['data-slot="icon"', "code.partNotCopied"]])
  })

  // Fix round 2, the owner's library shape (content-sections/split_with_image): an outer div,
  // a role="list" list whose items hold different slot icons. Fix round 3: the icon message and
  // the wrapper message show, once each.
  it("shows the icon message and the wrapper message for an outer div holding a role=list list of differing slot icons", async () => {
    const outer = (inner: string) => `<div class="bg-white py-24"><div class="mx-auto max-w-7xl px-6">${inner}</div></div>`
    const list = slotList("M3 3h14", "M10 2l8 16", "M4 10h12")
    const real = await check(outer(`<h2 class="text-3xl">Features</h2>${list}`), "html")
    expect(real.warnings.map(({ code }) => code)).toEqual(["section-wrapper"])
    expect(real.warnings.flatMap(({ messageKey }) => translate(messageKey as "code.partNotCopied"))).toEqual([
      "This part of the section could not be copied.",
      "Cette partie de la section n'a pas pu être copiée.",
    ])
    expect(real.summaries.flatMap(({ key }) => translate(key as "code.summaryListIcons"))).toEqual([
      "Copying icons in list items is not supported yet.",
      "La copie des icônes dans les éléments de liste n'est pas prise en charge pour le moment.",
    ])
    expect(real.rendererBody).toContain(`<ul role="list">${mapsOver("list1")}`)
    // Real losses keep their messages: an image address, an inline style.
    const image = await check(outer(`<img src="https://example.org/team.jpg" alt="Team" />${list}`), "html")
    expect(image.warnings.map(({ messageKey }) => messageKey)).toEqual(["code.partNotCopied", "code.imageAddressNotCopied"])
    const styled = await check(outer(`<div style="color: red"><p>Hello</p></div>${list}`), "html")
    expect(styled.warnings.map(({ code }) => code)).toEqual(["section-wrapper", "unsupported-attribute"])
  })

  // Correction (c): a literal row beside React map rows is still refused once, at the map.
  it("still refuses a literal row beside mapped rows, with one message", async () => {
    const code = section("<ul><li>Kept</li>{items.map(item => <li>{item}</li>)}</ul>")
    const result = await previewFromCode(tsx(code), "tsx", "Feature list", "as-pasted")
    expect(result.creatable).toBe(false)
    expect(result.warnings.map(({ code }) => code)).toEqual(["cannot-adapt"])
    await expect(generateFromCode(tsx(code), "tsx", "Feature list", "as-pasted")).rejects.toThrow()
  })

  // Case 8.
  it("gives the block title only to the first heading outside every list", async () => {
    const title = { kind: "richText", config: { contract: "title", heading: { role: "itemTitle" } } }
    const untitled = await check(section(`<ul>${item("Fast", "Quick.")}${item("Safe", "Checked.")}</ul>`, ""), "html")
    expect(untitled.spec.primary.fields).toEqual({ list1: { kind: "list", config: { min: 1 },
      item: { kind: "group", fields: { title, text: { kind: "text" } } } } })
    const before = await check(`<section><ul>${item("Fast", "Quick.")}</ul><h2>Features</h2></section>`, "html")
    expect(Object.keys(before.spec.primary.fields)).toEqual(["list1", "heading"])
    expect(before.spec.primary.fields.heading).toEqual({ kind: "richText", config: { contract: "title", heading: { role: "blockTitle" } } })
  })

  // Case 9: hostile values in the rows stay inert; admitted classes and drawings stay.
  // No arbitrary url() class here: Tailwind scans test sources and would fail the CSS build.
  it.each(["html", "tsx"] as const)("keeps hostile row values out of the %s list renderer", async language => {
    const hostile = (text: string) => language === "html"
      ? `<li class="flex gap-3 &quot;bad" onclick="alert(1)" data-x="process.env.SECRET">` +
        `<svg viewBox="0 0 20 20" onload="alert(1)"><path d="M5 10&quot; onload=&quot;x" /></svg><span>${text}</span></li>`
      : `<li key={secretKey} className="flex gap-3" onClick={() => steal()} data-x={process.env.SECRET}>` +
        `<svg viewBox="0 0 20 20" onLoad={run}><path d="M5 10" /></svg><span>${text}</span></li>`
    const result = await check(section(`<ul>${hostile("One")}${hostile("Two")}</ul>`), language)
    expect(rows(result)).toEqual([{ text: "One" }, { text: "Two" }])
    expect(result.rendererBody).toContain('className="flex gap-3"')
    expect(result.rendererBody).toContain('<svg viewBox="0 0 20 20"')
    expect(result.rendererBody).not.toMatch(/javascript|alert|onclick|onload|process|secretKey|steal|run\b|bad/i)
  })

  // Case 10: the generated list requires one active row, like every other block list.
  it("needs one row before a page that holds the generated list can be published", async () => {
    const { spec } = await generateFromCode(three, "html", "Feature list", "as-pasted")
    const definition = { primary: specToPrimitive(spec.primary) }
    const block = (list1: unknown) => ({ id: "b1", type: spec.type, enabled: true,
      primary: { ...(spec.preview!.primary as object), list1 } })
    const gaps = (list1: unknown) => blockFieldGaps(definition, block(list1)).map(({ code, path }) => `${code} ${path}`)
    for (const empty of [[], undefined, [{ enabled: false, title: "Fast", text: "Quick." }]])
      expect(gaps(empty)).toEqual(["required_empty primary.list1"])
    expect(gaps((spec.preview!.primary as { list1: unknown[] }).list1.slice(0, 1))).toEqual([])
  })

  // List unit 2, case 11: a footer column of links is one list; each row keeps its link and label.
  const links = section('<ul class="space-y-2">' + ["Pricing", "Docs", "Blog"].map(label =>
    `<li><a href="https://example.org/${label}" class="text-sm">${label}</a></li>`).join("") + "</ul>", "")
  it("a list of links is one list whose rows each hold a destination and its label, the same in Preview and Create", async () => {
    const result = await check(links, "html")
    expect(result.spec.primary.fields).toEqual({ list1: { kind: "list", config: { min: 1 }, item: { kind: "group", fields: {
      link1Label: { kind: "text" }, link1: { kind: "link", config: { pairsWith: "link1Label" } },
    } } } })
    expect(rows(result)).toEqual(["Pricing", "Docs", "Blog"].map(link1Label => ({ link1Label, link1: { type: "none" } })))
    expect(result.spec.coverage).toEqual([expect.objectContaining({ path: "primary.list1[].link1", status: "structural" })])
    expect(result.rendererBody).toContain(mapsOver("list1"))
    // As for the block's own links, each pasted address is reported as not copied and never kept.
    expect(result.warnings.map(({ code, range }) => `${code} ${links.slice(range.start, range.end)}`)).toEqual(
      ["Pricing", "Docs", "Blog"].map(label => `unsupported-attribute href="https://example.org/${label}"`))
    expect(JSON.stringify(result.spec) + result.rendererBody).not.toContain("example.org")
    // The sample may leave a row's destination to the page editor, never its label or the pair's coverage.
    const sample = (list1: unknown[], coverage = result.spec.coverage) => () =>
      assertCompleteSample({ ...result.spec, coverage, preview: { primary: { list1 } } })
    expect(sample(rows(result) as unknown[])).not.toThrow()
    expect(sample([{ link1Label: "Docs", link1: { type: "none" } }, { link1Label: "", link1: { type: "none" } }]))
      .toThrow("preview.primary.list1.1.link1 needs content")
    expect(sample(rows(result) as unknown[], [])).toThrow("preview.primary.list1.0.link1 needs content")
  })

  // Case 12: a page with that list publishes only when every active row has both its destination and its label.
  it("refuses publication while a row's destination or label is empty, and accepts it once both are filled", async () => {
    const { spec } = await generateFromCode(links, "html", "Feature list", "as-pasted")
    const definition = { primary: specToPrimitive(spec.primary) }
    const page = { type: "internal", pageId: "pricing" }
    const gaps = (second: object) => blockFieldGaps(definition, { id: "b1", type: spec.type, enabled: true,
      primary: { list1: [{ link1Label: "Pricing", link1: page }, { link1Label: "Docs", link1: page, ...second }] } })
      .map(({ code, path, emptyPaths }) => `${code} ${path} ${emptyPaths}`)
    expect(gaps({ link1: { type: "none" } })).toEqual(["link_pair primary.list1.1.link1 primary.list1.1.link1"])
    expect(gaps({ link1Label: "" })).toEqual(["link_pair primary.list1.1.link1 primary.list1.1.link1Label"])
    expect(gaps({})).toEqual([])
    expect(gaps({ enabled: false, link1: { type: "none" }, link1Label: "" })).toEqual([])
  })

  // Correction (b): a page write gives every row an id, so the measure counts one per row.
  it.each(["html", "tsx"] as const)("%s: measures list rows with the ids a page write adds", { timeout: 120_000 }, async language => {
    const paste = (length: number) => `<section><ul><li>a</li><li>b</li></ul><ol><li>c</li><li>${"a".repeat(length)}</li></ol></section>`
    const envelope = (block: unknown): LocalePublicationCandidatePayload => ({
      page: { id: "k".repeat(32), pageType: "page" },
      locale: "en",
      localized: { slug: "h", content: { ...writePageHeading(pageContentType, { title: "H" }), blocks: [block] } },
      shared: { system: {}, descriptor: {} },
      route: { kind: "routable", canonicalPath: "/", ancestry: [] },
    })
    // Built here, apart from server.ts: each row gets a crypto.randomUUID()-length id.
    const stored = async (length: number, ids = true) => {
      const { spec } = await generateFromCode(paste(length), language, "Round B", "as-pasted")
      const primary = Object.fromEntries(Object.entries(spec.preview!.primary as Record<string, unknown[]>).map(([key, list]) =>
        [key, list.map(row => ids ? { ...(row as object), itemId: crypto.randomUUID() } : row)]))
      return { id: crypto.randomUUID(), type: spec.type, enabled: true, primary, items: spec.preview!.items }
    }
    const one = await stored(1)
    expect(Object.keys(one.primary)).toEqual(["list1", "list2"])
    const fits = MAX_LOCALE_PUBLICATION_CANDIDATE_BYTES - (serializeLocalePublicationCandidate(envelope(one)).payloadBytes - 1)
    const exact = await previewFromCode(paste(fits), language, "Round B", "as-pasted")
    expect(exact.creatable, exact.reason).toBe(true)
    const block = await stored(fits)
    expect(serializeLocalePublicationCandidate(envelope(block)).payloadBytes).toBe(MAX_LOCALE_PUBLICATION_CANDIDATE_BYTES)
    const over = await previewFromCode(paste(fits + 1), language, "Round B", "as-pasted")
    expect(over.creatable).toBe(false)
    expect(over.reasonInfo).toEqual({ key: "code.tooLargeToPublish" })
    // Without the row ids the same paste would look publishable; the sample itself has none.
    const plain = JSON.stringify(await stored(fits, false)).replace("a".repeat(fits), "a".repeat(fits + 1))
    expect(serializeLocalePublicationCandidate(envelope(JSON.parse(plain))).payloadBytes)
      .toBeLessThan(MAX_LOCALE_PUBLICATION_CANDIDATE_BYTES)
    expect(JSON.stringify(over.spec.preview)).not.toContain("itemId")
  })
})
