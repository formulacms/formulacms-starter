import { describe, expect, it, vi } from "vitest"
import { cloneElement, isValidElement } from "react"
import { renderToStaticMarkup, renderToString } from "react-dom/server"
import { fireEvent, render, screen } from "@testing-library/react"
import { button } from "@/convex/lib/blocks/fields"
import {
  group,
  icon,
  image,
  list,
  PLACEHOLDER_IMAGE_URL,
  richText,
  text,
} from "@/convex/lib/blocks/primitives"
import type { BlockRenderContext } from "@/lib/blocks/links"
import { pastedIconValue } from "@/convex/lib/blocks/pastedIcon"
import { inputTexts } from "@/convex/lib/blocks/formInputs"
import { fixtureKindsDef } from "@/test-utils/fixture-blocks"
import { bindBlockFields, KitForm, KitIcon, KitImage, KitInput, RichText, Text } from "./index"
import { Accordion, type AccordionRow } from "./accordion"

describe("descriptor-bound block fields", () => {
  const descriptor = {
    primary: group({
      heading: richText({ profile: "inline" }),
      nested: group({ title: text().optional() }),
    }),
    items: list(group({ title: richText({ profile: "inline" }) })),
  }
  const block = {
    primary: { heading: '{"type":"doc","content":[]}', nested: {} },
    items: [{ title: '{"type":"doc","content":[{"type":"paragraph"}]}' }],
  }

  it("normalizes accepted bracket paths and resolves nested optional and list values", () => {
    const fields = bindBlockFields(descriptor, block)
    expect(fields.resolve("items[0].title")?.fieldPath).toBe("items.0.title")
    expect(fields.isEmpty("primary.nested.title")).toBe(true)
    expect(fields.isEmpty("items[0].title")).toBe(true)
  })

  it.each([
    "items[0",
    "items[0].title]",
    "items.0.title",
    "items[-1].title",
    "items[2].title",
    "primary.__proto__",
  ])("refuses malformed, partial, forbidden, or absent-row path %s", (path) => {
    const fields = bindBlockFields(descriptor, block)
    expect(fields.resolve(path as never)).toBeNull()
  })

  it("accepts a descriptor-bound button-list path without changing stored shape", () => {
    const buttonDescriptor = {
      primary: group({ heading: richText({ profile: "inline" }) }),
      items: list(button),
    }
    const fields = bindBlockFields(buttonDescriptor, {
      primary: { heading: "{}" },
      items: [],
    })
    expect(fields.isEmpty("items")).toBe(true)
    expect(list(button).kind).toBe("list")
  })

  it("stamps kit rich text once on its semantic host and leaves public HTML unmarked", () => {
    const headingDescriptor = {
      primary: group({ heading: richText({ profile: "inline" }) }),
    }
    const headingBlock = {
      primary: {
        heading:
          '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Heading"}]}]}',
      },
    }
    const fields = bindBlockFields(headingDescriptor, headingBlock)
    const previewRichText = vi.fn<
      NonNullable<BlockRenderContext["previewRichText"]>
    >(({ fieldPath, profile, rendered }) =>
      isValidElement<Record<string, unknown>>(rendered)
        ? cloneElement(rendered, {
            "data-preview-field": fieldPath,
            "data-preview-inline-contract": profile,
          })
        : rendered
    )
    const previewField = vi.fn<NonNullable<BlockRenderContext["previewField"]>>(
      ({ fieldPath, rendered }) =>
        isValidElement<Record<string, unknown>>(rendered)
          ? cloneElement(rendered, { "data-preview-field": fieldPath })
          : rendered
    )
    const previewContext: BlockRenderContext = {
      locale: "en",
      defaultLocale: "en",
      pagePaths: {},
      relationCards: {},
      previewRichText,
      previewField,
    }

    const previewHtml = renderToStaticMarkup(
      <RichText
        fields={fields}
        fieldPath="primary.heading"
        as="h2"
        ctx={previewContext}
      />
    )
    const previewDocument = document.implementation.createHTMLDocument()
    previewDocument.body.innerHTML = previewHtml
    const marked = previewDocument.querySelectorAll(
      '[data-preview-field="primary.heading"]'
    )
    expect(previewRichText).toHaveBeenCalledTimes(1)
    expect(previewField).not.toHaveBeenCalled()
    expect(marked).toHaveLength(1)
    expect(marked[0]?.tagName).toBe("H2")
    expect(marked[0]?.getAttribute("data-preview-inline-contract")).toBe(
      "inline"
    )
    expect(
      marked[0]?.firstElementChild?.hasAttribute("data-preview-field")
    ).toBe(false)

    const publicHtml = renderToStaticMarkup(
      <RichText fields={fields} fieldPath="primary.heading" as="h2" />
    )
    expect(publicHtml).not.toContain("data-preview-field")
    expect(publicHtml).not.toContain("data-preview-inline-contract")
  })
})

describe("kit accordion keeps closed answers in the HTML", () => {
  const rows: AccordionRow[] = ["one", "two", "three"].map((key) => ({
    key,
    title: `Question ${key}?`,
    answer: `Answer ${key}.`,
    headingLevel: 3,
  }))

  function panelOf(text: string) {
    return screen.getByText(text).closest('[data-slot="accordion-content"]')
  }

  // jsdom loads no Tailwind: these assert the class contract, not the
  // rendered height, visibility or the grid-row transition itself.
  it("renders every answer and hides the closed ones with CSS", () => {
    render(<Accordion rows={rows} label="FAQ" />)

    expect(panelOf("Answer one.")?.getAttribute("data-state")).toBe("open")
    for (const text of ["Answer two.", "Answer three."]) {
      const panel = panelOf(text)
      expect(panel?.getAttribute("data-state")).toBe("closed")
      expect(panel?.className).toContain("group/accordion-content")
      const row = panel?.firstElementChild?.className.split(" ")
      expect(row).toContain("grid-rows-[0fr]")
      expect(row).toContain("group-data-[state=open]/accordion-content:grid-rows-[1fr]")
      expect(row).toContain("group-data-[state=closed]/accordion-content:invisible")
    }

    fireEvent.click(screen.getByRole("button", { name: "Question two?" }))
    expect(panelOf("Answer two.")?.getAttribute("data-state")).toBe("open")
  })

  it("puts a closed answer in the server HTML", () => {
    const html = renderToString(<Accordion rows={rows} label="FAQ" />)
    expect(html).toContain("Answer three.")
  })
})

describe("KitImage keeps a required image's grey box on the public page", () => {
  const descriptor = {
    primary: group({
      photo: image(),
      extra: image().optional(),
      card: group({ picture: image() }).optional(),
    }),
  }
  const publicCtx: BlockRenderContext = {
    locale: "en",
    defaultLocale: "en",
    pagePaths: {},
  }
  const html = (primary: Record<string, unknown>, path: "primary.photo" | "primary.extra" | "primary.card.picture") =>
    renderToStaticMarkup(
      <KitImage
        fields={bindBlockFields(descriptor, { primary })}
        fieldPath={path}
        altFallback=""
        ctx={publicCtx}
      />
    )

  it.each([
    ["the grey box URL", { url: PLACEHOLDER_IMAGE_URL }],
    ["an old empty image", {}],
  ])("a required image that is still %s shows the grey box", (_name, photo) => {
    const out = html({ photo }, "primary.photo")
    expect(out).toContain('data-placeholder-image="true"')
    expect(out).toMatch(/(?:\/|%2F)block-placeholders(?:\/|%2F)placeholder\.png/)
  })

  it("a picture that the owner removed shows nothing to visitors, and its grey place in the page editor and the Block editor", () => {
    expect(html({ photo: { url: "" } }, "primary.photo")).toBe("")
    for (const admin of [{ isPreview: true }, { previewKitBlock: (rendered: React.ReactNode) => rendered, previewLinklessButtons: true }] as Partial<BlockRenderContext>[])
      expect(renderToStaticMarkup(
        <KitImage fields={bindBlockFields(descriptor, { primary: { photo: { url: "" } } })} fieldPath="primary.photo" altFallback="" ctx={{ ...publicCtx, ...admin }} />
      )).toContain('data-placeholder-image="true"')
  })

  it("an optional placeholder image still shows nothing publicly", () => {
    expect(html({ photo: { url: "/real.png" }, extra: {} }, "primary.extra")).toBe("")
    // A page from before the block got the field.
    expect(html({ photo: { url: "/real.png" } }, "primary.extra")).toBe("")
  })

  it("the Block editor draws the grey picture that the sample gives an optional image, as the saved background picture", () => {
    const inEditor = (extra: object) => renderToStaticMarkup(
      <KitImage fields={bindBlockFields(descriptor, { primary: { extra } })} fieldPath="primary.extra" altFallback=""
        className="absolute inset-0 -z-10 opacity-75" ctx={{ ...publicCtx, previewKitBlock: (rendered) => rendered, previewLinklessButtons: true }} />)
    expect(inEditor({ url: PLACEHOLDER_IMAGE_URL })).toMatch(/data-placeholder-image="true"[^>]*opacity-75/)
    expect(inEditor({})).toBe("")
  })

  it("a required image inside an unused optional part shows nothing", () => {
    expect(html({ photo: { url: "/real.png" } }, "primary.card.picture")).toBe("")
  })

  it("a real image is unchanged", () => {
    const out = html({ photo: { url: "/real.png", alt: "Real" } }, "primary.photo")
    expect(out).toContain('alt="Real"')
    expect(out).not.toContain("data-placeholder-image")
  })
})

describe("an empty required field keeps its host in the editor preview", () => {
  const empty = '{"type":"doc","content":[{"type":"paragraph"}]}'
  const descriptor = {
    primary: group({
      copy: richText({ profile: "inline" }),
      note: text(),
      extra: text().optional(),
      title: richText({ contract: "title", heading: { role: "blockTitle" } }),
    }),
  }
  const block = { primary: { copy: empty, note: " ", extra: "", title: '{"type":"doc","content":[]}' } }
  const calls: { fieldPath: string; emptyRequired?: boolean }[] = []
  const record = (field: { fieldPath: string; emptyRequired?: boolean; rendered: React.ReactNode }) => {
    calls.push({ fieldPath: field.fieldPath, emptyRequired: field.emptyRequired })
    return field.rendered
  }
  const preview: BlockRenderContext = {
    locale: "en",
    defaultLocale: "en",
    pagePaths: {},
    previewKitBlock: (rendered) => rendered,
    previewField: record,
    previewRichText: record,
  }
  const out = (ctx: BlockRenderContext | undefined) => {
    calls.length = 0
    const fields = bindBlockFields(descriptor, block)
    return renderToStaticMarkup(
      <>
        <RichText fields={fields} fieldPath="primary.copy" as="p" className="lead" ctx={ctx} />
        <Text fields={fields} fieldPath="primary.note" ctx={ctx} />
        <Text fields={fields} fieldPath="primary.extra" ctx={ctx} />
        <RichText fields={fields} fieldPath="primary.title" ctx={ctx} />
      </>
    )
  }

  it("keeps required text and rich text hosts, empty, and flags them for the editor", () => {
    expect(out(preview)).toBe('<p class="lead"></p><span></span>')
    expect(calls).toEqual([
      { fieldPath: "primary.copy", emptyRequired: true },
      { fieldPath: "primary.note", emptyRequired: true },
    ])
  })

  it("never keeps an optional field or a title, and never makes a heading", () => {
    const fields = bindBlockFields(descriptor, block)
    const html = renderToStaticMarkup(
      <RichText fields={fields} fieldPath="primary.copy" headingLevel={2} ctx={preview} />
    )
    expect(html).toBe("<div></div>")
    expect(out(preview)).not.toMatch(/<h[1-6]/)
  })

  it.each([
    ["the public page", { locale: "en", defaultLocale: "en", pagePaths: {} }],
    ["a public render with stamps (coverage)", { locale: "en", defaultLocale: "en", pagePaths: {}, previewField: record, previewRichText: record }],
    ["a draft preview without the editor", { locale: "en", defaultLocale: "en", pagePaths: {}, isPreview: true }],
  ] as const)("%s hides empty fields as before", (_name, ctx) => {
    expect(out(ctx as BlockRenderContext)).toBe("")
  })
})

// Case 6: the kit host for the icon field. Only our seam is tested: the
// icon drawing itself is BlockIcon (render-helpers.test.tsx).
describe("the form of a block", () => {
  const inputs = { email: { kind: "email", required: true, autocomplete: "email" }, message: { kind: "longText", minLength: 5 } } as const
  const descriptor = { formId: "form-a1b2c3d4e5f6", inputs, primary: group(inputTexts(inputs)) }
  const drawn = (texts: Record<string, string>, ctx: BlockRenderContext) => {
    const fields = bindBlockFields(descriptor, { id: "b1", primary: { emailLabel: "Mail", messageLabel: "Message", ...texts } })
    return renderToStaticMarkup(<KitForm fields={fields} ctx={ctx} className="p-4"><KitInput fields={fields} ctx={ctx} name="email" className="border" /><KitInput fields={fields} ctx={ctx} name="message" rows="4" /></KitForm>)
  }
  const ctx = { locale: "en" } as unknown as BlockRenderContext

  it("draws each input with the kind and the rules of its definition, and names its help", () => {
    const html = drawn({ emailPlaceholder: "you@example.com", emailHelp: "We answer there." }, ctx)
    const page = new DOMParser().parseFromString(html, "text/html"), [email, message] = [page.querySelector("input")!, page.querySelector("textarea")!]
    expect([email.type, email.id, email.name, email.required, email.maxLength, email.autocomplete, email.placeholder, email.className, email.getAttribute("aria-describedby")])
      .toEqual(["email", "b1-email", "email", true, 254, "email", "you@example.com", "border", "b1-email-help"])
    expect([message.id, message.rows, message.minLength, message.maxLength, message.required, message.hasAttribute("placeholder"), message.hasAttribute("aria-describedby")])
      .toEqual(["b1-message", 4, 5, 5000, false, false, false])
    // Outside a public page it never sends, and has no address.
    expect([page.querySelector("form")!.method, page.querySelector("form")!.hasAttribute("action")]).toEqual(["dialog", false])
  })

  it("draws a phone, a number and a date with their rules, a choice as a list, and as buttons round which it stands", () => {
    const fields = bindBlockFields(fixtureKindsDef, { id: "b1", primary: { phoneLabel: "Phone", phonePlaceholder: "514", guestsLabel: "Guests", dayLabel: "Day", ticketLabel: "Ticket", ticketPlaceholder: "Please choose", ticketOptionStandard: "Standard", ticketOptionVip: "VIP", dietLabel: "Diet", dietOptionNone: "No preference", sendText: "Send" } })
    const at = { fields, ctx }
    const page = new DOMParser().parseFromString(renderToStaticMarkup(<KitForm {...at}>
      <KitInput {...at} name="phone" /><KitInput {...at} name="guests" /><KitInput {...at} name="day" /><KitInput {...at} name="ticket" className="w-full" data-tweak-loc="1:1" />
      <KitInput {...at} name="diet" className="flex"><KitInput {...at} name="diet" option="none" className="size-4" /><KitInput {...at} name="diet" option="vegan" /></KitInput></KitForm>), "text/html")
    const [phone, guests, day, none, vegan] = page.querySelectorAll("input"), list = page.querySelector("select")!
    expect([phone!.type, phone!.maxLength, phone!.placeholder]).toEqual(["tel", 40, "514"])
    expect([guests!.type, guests!.min, guests!.max, guests!.step, guests!.required]).toEqual(["number", "1", "20", "", true])
    // "today" is the day on the clock of the site, which the browser cannot know.
    expect([day!.type, day!.min, day!.hasAttribute("placeholder")]).toEqual(["date", "", false])
    expect([list.dataset.tweakLoc, list.id, list.required, list.className, ...[...list.options].map(({ value, text }) => `${value}=${text}`)]).toEqual(["1:1", "b1-ticket", true, "w-full", "=Please choose", "standard=Standard", "vip=VIP"])
    // An option without words in this language is not offered.
    expect([none!.type, none!.id, none!.name, none!.value, none!.className, vegan]).toEqual(["radio", "b1-diet-option-none", "diet", "none", "size-4", undefined])
    expect([none!.parentElement!.getAttribute("role"), none!.parentElement!.getAttribute("aria-label"), none!.parentElement!.className]).toEqual(["radiogroup", "Diet", "flex"])
  })

  it("lets a browser take every whole number from a lowest one that is not whole", () => {
    const fields = bindBlockFields({ ...fixtureKindsDef, inputs: { ...fixtureKindsDef.inputs, guests: { kind: "number", whole: true, min: 0.5 } } } as unknown as typeof fixtureKindsDef, { id: "b1", primary: { guestsLabel: "Guests" } })
    expect(renderToStaticMarkup(<KitInput fields={fields} ctx={ctx} name="guests" />)).toContain('min="1"')
  })

  it("hands an input without a placeholder to the preview, so that a press finds it", () => {
    const paths: string[] = []
    drawn({}, { ...ctx, previewField: ({ fieldPath, rendered }) => { paths.push(fieldPath); return rendered } })
    expect(paths).toEqual(["primary.emailPlaceholder", "primary.messagePlaceholder"])
  })

  it("keeps an input without a label in this language from the visitors", () => {
    expect(drawn({ emailLabel: "" }, ctx)).not.toContain("<input")
  })
})

describe("KitIcon draws a system icon field", () => {
  const descriptor = {
    primary: group({
      badge: icon(),
      mark: icon().optional(),
      cards: list(group({ glyph: icon() })),
    }),
  }
  const publicCtx: BlockRenderContext = {
    locale: "en",
    defaultLocale: "en",
    pagePaths: {},
  }
  const draw = (
    primary: Record<string, unknown>,
    ctx?: BlockRenderContext,
    place: "left" | "right" | "tile" = "left",
    className?: string
  ) =>
    renderToStaticMarkup(
      <KitIcon
        fields={bindBlockFields(descriptor, { primary })}
        fieldPath="primary.badge"
        place={place}
        className={className}
        ctx={ctx}
      />
    )

  it("draws uploaded icons with their own colours and preserves preview targets", () => {
    const value = { storageId: "storage-1", url: "/flower.png", width: 48, height: 24 }
    const html = draw({ badge: value }, publicCtx, "tile")
    expect(html).toContain('<img alt="" src="/flower.png"')
    expect(html).toContain('width="24" height="24"')
    expect(html).not.toContain("currentColor")
    for (const place of ["left", "right", "tile"] as const) {
      for (const ctx of [publicCtx, { ...publicCtx, previewField: (field: { rendered: React.ReactNode }) => field.rendered }]) {
        expect(draw({ badge: value }, ctx, place)).toMatch(/<img[^>]*class="[^"]*object-contain/)
      }
    }
    const paths: string[] = []
    draw({ badge: value }, { ...publicCtx, previewKitBlock: (r) => r, previewField: (field) => { paths.push(field.fieldPath); return field.rendered } })
    expect(paths).toEqual(["primary.badge"])
    expect(draw({ badge: { storageId: "storage-1" } }, publicCtx)).toBe("")
  })

  it("a pasted icon that had the colour of its text has it in the sample and on the page, and one with own colours is an image", () => {
    const file = (paint: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" ${paint}><path d="M12 2 3 9l9 7z"/></svg>`
    const cap = pastedIconValue(file('fill="currentColor"'))!
    for (const value of [cap, { ...cap, storageId: "s", url: "https://cms.example.com/api/storage/2f-1" }]) {
      const html = step(value)
      expect(html).toContain("bg-current")
      expect(html).toContain(`mask-image:url(&quot;${value.url}&quot;)`)
      // Paper gets no backgrounds, so it gets the file.
      expect(html).toMatch(/<img alt="" src="[^"]+" width="24" height="24" class="hidden [^"]*print:block"\/>/)
    }
    expect(step(pastedIconValue(file('fill="#0af"')))).toMatch(/><img alt="" src="data:image\/svg\+xml;base64,[^"]+" width="24" height="24" class="object-contain size-full"\/><\/span>$/)
  })

  it("draws nothing of an address that is no checked drawing", () => {
    const run = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><script>alert(1)</script><path d="M0 0h9v9z"/></svg>`
    for (const url of [`data:image/svg+xml;base64,${btoa(run)}`, `data:image/svg+xml,${encodeURIComponent(run)}`, "javascript:alert(1)", "https://other.example/x.svg"])
      expect(step({ url, width: 24, height: 24, textColour: true }), url).not.toMatch(/<img|mask/)
  })

  // Empty icons (0.5.5, step 4.1): the D3 circle, w-5 h-5 in a coloured disc.
  const steps = {
    primary: group({
      steps: list(group({ icon: icon({ showsPlaceholder: true }) })),
      extra: icon({ showsPlaceholder: true }).optional(),
    }),
  }
  const step = (
    value: unknown,
    ctx: BlockRenderContext = publicCtx,
    place: "tile" | "pasted" = "pasted",
    path: "primary.steps[0].icon" | "primary.extra" = "primary.steps[0].icon"
  ) =>
    renderToStaticMarkup(
      <KitIcon
        fields={bindBlockFields(steps, { primary: { steps: [{ icon: value }], extra: value } })}
        fieldPath={path}
        place={place}
        className="h-5 w-5"
        placeholderClassName="rounded-full bg-neutral-200"
        ctx={ctx}
      />
    )

  it("keeps the place of an empty icon on the public page, in the host that a chosen icon gets", () => {
    const host = (html: string) => /<span[^>]*>/.exec(html)![0]
    for (const place of ["pasted", "tile"] as const) {
      const empty = step("", publicCtx, place)
      expect(empty).toMatch(/<span aria-hidden="true" data-icon-placeholder="" class="[^"]*"><\/span><\/span>$/)
      expect(empty).toContain("rounded-full bg-neutral-200")
      expect(empty).not.toContain("#a3a3a3")
      expect(host(empty)).toMatch(/h-5 w-5/)
      expect(host(step("Mail", publicCtx, place))).toBe(host(empty))
      expect(host(step({ storageId: "s", url: "/i.png", width: 10, height: 10 }, publicCtx, place))).toBe(host(empty))
    }
  })

  it("keeps the display class of the block, empty and with an icon, so the stylesheet can size it", () => {
    const host = (value: string, classes?: string) => / data-icon-place="pasted" class="([^"]*)"/.exec(renderToStaticMarkup(
      <KitIcon fields={bindBlockFields(steps, { primary: { steps: [{ icon: value }] } })} fieldPath="primary.steps[0].icon" place="pasted" className={classes} ctx={publicCtx} />))![1]
    for (const [classes, drawn] of [["inline size-4", "inline size-4"], ["md:inline size-4", "block md:inline size-4"], ["block w-5 h-5", "block w-5 h-5"], [undefined, "block"]] as const) {
      expect(host("", classes)).toBe(drawn)
      expect(host("Mail", classes)).toBe(drawn)
    }
  })

  it("gives each row of a list the ratio of its own drawing only where the block says so", () => {
    const host = (value: unknown, ratio?: "own") => /<span data-icon-place="pasted"[^>]*>/.exec(renderToStaticMarkup(
      <KitIcon fields={bindBlockFields(steps, { primary: { steps: [{ icon: value }] } })} fieldPath="primary.steps[0].icon" place="pasted" className="h-8 aspect-[285/40]" ratio={ratio} ctx={{ ...publicCtx, isPreview: true }} />))![0]
    const wide = { storageId: "s", url: "/i.svg", width: 120, height: 40 }
    expect(host(wide, "own")).toContain('style="aspect-ratio:120 / 40"')
    expect(host("Mail", "own")).toContain('style="aspect-ratio:1 / 1"')
    // An empty place has the box of the class, and a block that exists has no style.
    for (const html of [host("", "own"), host(wide), host("Mail")]) expect(html).not.toContain("style=")
  })

  it("draws the grey of the empty picture when the block names no other grey", () => {
    const html = renderToStaticMarkup(
      <KitIcon fields={bindBlockFields(steps, { primary: { steps: [{ icon: "" }] } })} fieldPath="primary.steps[0].icon" place="tile" ctx={publicCtx} />
    )
    expect(html).toContain('class="block bg-[#a3a3a3] size-6 rounded-md"')
  })

  it("an icon that the owner removed shows nothing to visitors, and its grey place in the page editor and the Block editor", () => {
    expect(step("none")).toBe("")
    expect(step("none", { ...publicCtx, isPreview: true })).toContain("data-icon-placeholder")
    expect(step("none", { ...publicCtx, previewKitBlock: (rendered) => rendered, previewLinklessButtons: true })).toContain("data-icon-placeholder")
    expect(step("none", { ...publicCtx, isPreview: true, publicLinksOnly: true })).toBe("")
  })

  it("an empty optional icon shows its placeholder in the editor only, and an unknown name none", () => {
    expect(step("", publicCtx, "pasted", "primary.extra")).toBe("")
    expect(step("", { ...publicCtx, isPreview: true }, "pasted", "primary.extra")).toContain("data-icon-placeholder")
    // A block of the menu in the page preview is what visitors get.
    expect(step("", { ...publicCtx, isPreview: true, publicLinksOnly: true }, "pasted", "primary.extra")).toBe("")
    expect(step(undefined, { ...publicCtx, isPreview: true }, "pasted", "primary.extra")).toBe("")
    expect(step("OldIconName")).toBe("")
  })

  it("draws the picked system icon on the public render", () => {
    const html = draw({ badge: "Mail" }, publicCtx)
    expect(html).toMatch(/^<span data-icon-place="left"[^>]*><svg/)
    expect(html).toContain("lucide-mail")
  })

  // Cases 1-3 (icon place): each place on the public render.
  it("left and right: a 1em square that follows the text, no box", () => {
    for (const place of ["left", "right"] as const) {
      const html = draw({ badge: "Mail" }, publicCtx, place)
      expect(html).toContain(`data-icon-place="${place}"`)
      expect(html).toContain("size-[1em]")
      expect(html).toContain("shrink-0")
      expect(html).not.toContain("bg-brand")
      expect(html).not.toContain("rounded-xl")
      expect(html).toMatch(/<svg[^>]*class="[^"]*size-full/)
    }
  })

  it("tile: a 48 px brand square with a 24 px icon inside, 12 px corners", () => {
    const html = draw({ badge: "Mail" }, publicCtx, "tile")
    expect(html).toContain('data-icon-place="tile"')
    for (const cls of ["size-12", "rounded-xl", "bg-brand", "text-brand-foreground"])
      expect(html).toContain(cls)
    expect(html).toMatch(/<svg[^>]*class="[^"]*size-6/)
  })

  it("tile: the block's own colour class replaces the brand default, nothing is forced", () => {
    const html = draw({ badge: "Mail" }, publicCtx, "tile", "bg-(--card-tile)")
    expect(html).toContain("bg-(--card-tile)")
    expect(html).not.toContain("bg-brand")
    expect(html).not.toContain("!")
    expect(html).toContain("size-12")
  })

  it("left: the block's own size replaces the 1em default", () => {
    const html = draw({ badge: "Mail" }, publicCtx, "left", "size-5 text-brand")
    expect(html).toContain("size-5")
    expect(html).not.toContain("size-[1em]")
  })

  it("draws a brand icon too", () => {
    expect(draw({ badge: "BrandGithub" }, publicCtx)).toContain("<svg")
  })

  it.each(["", "   ", "cloud-upload", "MadeUpIcon", "constructor"])(
    "draws nothing on the public page for %j",
    (name) => {
      expect(draw({ badge: name }, publicCtx)).toBe("")
    }
  )

  // Sol final review finding 2: an icon field holds only a system name. A
  // stored "Music" (one of BlockIcon's six historical menu names, not on the
  // system list) draws nothing in every place, while "Clock" draws.
  it.each(["left", "right", "tile"] as const)(
    "place=%s: a name outside the system list draws no icon, a system name does",
    (place) => {
      expect(draw({ badge: "Music" }, publicCtx, place)).toBe("")
      const clock = draw({ badge: "Clock" }, publicCtx, place)
      expect(clock).toContain(`data-icon-place="${place}"`)
      expect(clock).toContain("lucide-clock")
      expect(clock.match(/<svg/g)).toHaveLength(1)
    }
  )

  it.each(["Music", "HelpCircle", "AlertCircle", "CheckCircle", "Home", "Unlock"])(
    "the old menu name %s draws no icon on a KitIcon field in any place",
    (name) => {
      for (const place of ["left", "right", "tile"] as const)
        expect(draw({ badge: name }, publicCtx, place), place).not.toContain("<svg")
    }
  )

  it("the kit keeps the empty host of a required icon holding a name outside the system list, as for an empty one", () => {
    const calls: { emptyRequired?: boolean }[] = []
    const previewField: NonNullable<BlockRenderContext["previewField"]> = (
      field
    ) => {
      calls.push({ emptyRequired: field.emptyRequired })
      return field.rendered
    }
    const editor: BlockRenderContext = { ...publicCtx, previewKitBlock: (r) => r, previewField }
    // Required: the empty host stays, so the owner can still click it.
    const html = draw({ badge: "Music" }, editor, "tile")
    expect(html).toMatch(/^<span data-icon-place="tile"[^>]*><\/span>$/)
    expect(calls).toEqual([{ emptyRequired: true }])
    // Optional: nothing, as for an empty optional icon.
    const optional = renderToStaticMarkup(
      <KitIcon
        fields={bindBlockFields(descriptor, { primary: { badge: "Star", mark: "Music" } })}
        fieldPath="primary.mark"
        place="tile"
        ctx={editor}
      />
    )
    expect(optional).toBe("")
  })

  it("binds each list row by its own index", () => {
    const fields = bindBlockFields(descriptor, {
      primary: { badge: "Star", cards: [{ glyph: "Mail" }, { glyph: "Star" }] },
    })
    const html = renderToStaticMarkup(
      <>
        {[0, 1].map((index) => (
          <KitIcon
            key={index}
            fields={fields}
            fieldPath={`primary.cards[${index}].glyph`}
            place="tile"
            ctx={publicCtx}
          />
        ))}
      </>
    )
    expect(html).toContain("lucide-mail")
    expect(html).toContain("lucide-star")
  })

  it("goes through previewField so a click selects the field", () => {
    const previewField = vi.fn<NonNullable<BlockRenderContext["previewField"]>>(
      ({ rendered }) => rendered
    )
    draw({ badge: "Mail" }, { ...publicCtx, previewField })
    expect(previewField).toHaveBeenCalledTimes(1)
    expect(previewField.mock.calls[0][0]).toMatchObject({
      fieldPath: "primary.badge",
      kind: "icon",
    })
    expect(previewField.mock.calls[0][0].emptyRequired).toBeUndefined()
  })

  // Case 6: the admin preview and the public page draw the same icon.
  it.each(["left", "right", "tile"] as const)(
    "draws place=%s the same in the editor preview and on the public page",
    (place) => {
      const preview = draw(
        { badge: "Mail" },
        {
          ...publicCtx,
          previewKitBlock: (r) => r,
          previewField: ({ rendered }) => rendered,
        },
        place
      )
      expect(preview).toBe(draw({ badge: "Mail" }, publicCtx, place))
    }
  )

  it("keeps an empty required icon as a marked slot in the editor preview only", () => {
    const calls: { fieldPath: string; emptyRequired?: boolean }[] = []
    const previewField: NonNullable<BlockRenderContext["previewField"]> = (
      field
    ) => {
      calls.push({ fieldPath: field.fieldPath, emptyRequired: field.emptyRequired })
      return field.rendered
    }
    const html = draw(
      { badge: "" },
      { ...publicCtx, previewKitBlock: (r) => r, previewField }
    )
    expect(html).toMatch(/^<span data-icon-place="left" class="[^"]*"><\/span>$/)
    expect(calls).toEqual([{ fieldPath: "primary.badge", emptyRequired: true }])
    // The public page, the Block editor (it draws the sample as it is), and an
    // optional empty icon in the editor, draw nothing.
    expect(draw({ badge: "" }, publicCtx)).toBe("")
    expect(draw({ badge: "" }, { ...publicCtx, previewKitBlock: (r) => r, previewField, previewLinklessButtons: true })).toBe("")
    const optional = renderToStaticMarkup(
      <KitIcon
        fields={bindBlockFields(descriptor, { primary: { badge: "Star", mark: "" } })}
        fieldPath="primary.mark"
        place="left"
        ctx={{ ...publicCtx, previewKitBlock: (r) => r, previewField }}
      />
    )
    expect(optional).toBe("")
  })

  it("carries the stamp props on a brand icon that forwards no props", () => {
    const html = renderToStaticMarkup(
      <KitIcon
        fields={bindBlockFields(descriptor, { primary: { badge: "BrandGithub" } })}
        fieldPath="primary.badge"
        place="tile"
        data-tweak-loc="x:1"
      />
    )
    expect(html).toContain('data-tweak-loc="x:1"')
  })
})
