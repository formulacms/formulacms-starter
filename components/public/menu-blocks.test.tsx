import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import type { ComponentProps, ReactNode } from "react"
import { compile } from "tailwindcss"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import type { CanonicalResolvedNavItem } from "@/convex/lib/menu"
import type { StoredBlock } from "@/convex/lib/blocks/keptFields"
import { readBlockDefinition } from "@/convex/lib/blocks"
import { publicMenu } from "@/lib/menu/public-menu"
import { SiteHeader } from "@/lib/site/templates/header"
import { PresentationLocaleProvider } from "@/components/public/presentation-locale"
import { CONTACT_EDITABLE_DEFAULTS } from "@/lib/forms/contact"
import { ContactFormClient } from "@/lib/forms/contact-form-client"
import { getPublicMessages } from "@/lib/i18n/public-messages"
import { publicPathForSubmission } from "@/lib/pages/url"
import { MenuBlocksPlace } from "@/components/public/behaviour/menu-blocks-place"
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/lib/site/templates/ui/accordion"
import { readCss, type CssRoot } from "@/lib/blocks/authoring/code/css-tools"

const page = vi.hoisted(() => ({ pathname: "/" }))
vi.mock("next/navigation", () => ({ usePathname: () => page.pathname, useSearchParams: () => new URLSearchParams() }))
const submit = vi.hoisted(() => vi.fn<(state: unknown, form: FormData) => Promise<object>>())
vi.mock("@/app/(public)/[locale]/_actions/contact", () => ({ submitContactAction: submit }))
vi.mock("@/lib/site/templates/header/account-buttons", () => ({ HeaderAuthControls: () => null }))
vi.mock("@/lib/site/templates/header/language-switcher", () => ({ LocaleSwitcher: () => null }))

const block = { id: "b", type: "rich-text", enabled: true, ...readBlockDefinition("rich-text")?.preview } as StoredBlock
const item = (sections: boolean, blocks?: StoredBlock[]): CanonicalResolvedNavItem => ({
  id: "news",
  label: "News",
  panel: {
    columns: 2,
    sections: sections
      ? [{ id: "g", kind: "linkGroup", links: [{ id: "l", label: "All posts", target: { type: "internal", url: "/posts" } }] }]
      : [],
    ...(blocks ? { blocks } : {}),
  },
})
const siteHeader = (nav: CanonicalResolvedNavItem[], drawn: ReactNode = <p data-testid="drawn">Latest posts</p>) => (
  <SiteHeader
    homeHref="/"
    locale="en"
    defaultLocale="en"
    enabledLocales={["en"]}
    siteName="Site"
    menu={publicMenu(nav, {}, { news: drawn })}
    languageVersion={1}
    logoUrl={null}
  />
)
const header = (nav: CanonicalResolvedNavItem[]) => render(siteHeader(nav))

test("the block comes out below the links in the open panel", async () => {
  header([item(true, [block])])
  fireEvent.click(within(screen.getByRole("navigation", { name: /main/i })).getByRole("button", { name: /news/i }))
  const drawn = await screen.findByTestId("drawn")
  const link = screen.getAllByRole("link", { name: "All posts" }).at(-1)!
  await waitFor(() => expect(link.compareDocumentPosition(drawn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy())
})

/** The classes around a drawn block to which a plain `group-hover:` or `peer-hover:` inside it would react. */
function plainMarksAround(node: HTMLElement) {
  const marks: string[] = []
  for (let around = node.parentElement; around; around = around.parentElement)
    marks.push(...[...around.classList].filter((name) => name === "group" || name === "peer"))
  return marks
}

test("a card in a block reacts to the mouse on the card, not on the menu: computer and phone", async () => {
  header([item(true, [block])])
  fireEvent.click(within(screen.getByRole("navigation", { name: /main/i })).getByRole("button", { name: /news/i }))
  expect(plainMarksAround(await screen.findByTestId("drawn"))).toEqual([])
  fireEvent.click(screen.getByRole("button", { name: /open menu/i }))
  const phone = within(await screen.findByRole("dialog"))
  fireEvent.click(phone.getByRole("button", { name: "News" }))
  expect(plainMarksAround(await phone.findByTestId("drawn"))).toEqual([])
})

/** The selectors that Tailwind writes for a class, with `.around` for the class itself, as if the mouse and the focus were on each element. */
async function selectorsOf(name: string) {
  // What a rule reaches counts, not what it sets: so also the same rule with a style that always exists.
  const rules = [name, name.replace(/[^:\]]+$/, "underline")]
  const { build } = await compile("@theme { --spacing: 0.25rem } @tailwind utilities;")
  const read = (nodes: CssRoot["nodes"]): string[] =>
    nodes.flatMap((node) => (node.type === "rule" ? [node.selector] : node.type === "atrule" ? read(node.nodes ?? []) : []))
  return read(readCss(build(rules)).nodes)
    .map((selector) =>
      rules
        .reduce((text, rule) => text.replaceAll(`.${rule.replace(/[^\w-]/g, String.raw`\$&`)}`, ".around"), selector)
        .replace(/:(?:hover|active|focus-visible|focus-within|focus)\b/g, "")
    )
    .filter((selector) => selector.includes(".around"))
}

/** The classes of `from` and of everything around it whose rules reach the element. */
async function rulesThatReach(element: Element, from = element.parentElement) {
  const reaching: string[] = []
  for (let around = from; around; around = around.parentElement)
    for (const name of [...around.classList]) {
      const selectors = await selectorsOf(name)
      around.classList.add("around")
      if (selectors.some((selector) => element.matches(selector))) reaching.push(name)
      around.classList.remove("around")
    }
  return reaching
}

describe("the look of the menu and the look of a block", () => {
  const answer = (
    <Accordion type="single" defaultValue="q">
      <AccordionItem value="q">
        <AccordionTrigger>Question</AccordionTrigger>
        <AccordionContent><a href="#answer">Answer</a></AccordionContent>
      </AccordionItem>
    </Accordion>
  )
  const plain = (
    <MenuBlocksPlace>
      <section data-testid="plain">
        <h2>News</h2><p>First <a href="#a">link</a> <strong>bold</strong></p><p>Second</p><p>Third</p>
        <a href="#b"><span>Sign up</span><svg /></a><button type="button">Send<svg /></button>
        <ul><li>One</li><li>Two</li></ul><form><label>Name<input /></label></form><img alt="" /><div><div>Box</div></div>
      </section>
      {answer}
    </MenuBlocksPlace>
  )
  const open = async (device: string) => {
    render(siteHeader([item(true, [block])], plain))
    if (device === "computer") fireEvent.click(within(screen.getByRole("navigation", { name: /main/i })).getByRole("button", { name: /news/i }))
    else {
      fireEvent.click(screen.getByRole("button", { name: /open menu/i }))
      fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "News" }))
    }
    return await screen.findByTestId("plain")
  }

  test.each(["phone", "computer"])("no rule of the menu reaches into a block, %s", async (device) => {
    const section = await open(device)
    const reached: string[] = []
    for (const element of [section, ...section.querySelectorAll("*")])
      for (const rule of await rulesThatReach(element, section.parentElement!.parentElement)) reached.push(`${element.tagName.toLowerCase()}: ${rule}`)
    expect(reached).toEqual([])
  })

  test("an ordinary link of the phone menu keeps the look of the menu", async () => {
    await open("phone")
    const rules = await rulesThatReach(screen.getAllByRole("link", { name: "All posts" }).at(-1)!)
    expect(rules.map((rule) => rule.replace(/^\[.*\]:/, ""))).toEqual(["underline", "underline-offset-3", "hover:text-foreground"])
  })

  test.each(["in a page", "in a block of the phone menu"])("the links in the answers of an accordion keep their look %s", async (place) => {
    if (place === "in a page") render(answer)
    else await open("phone")
    expect(await rulesThatReach(screen.getByRole("link", { name: "Answer" }))).toEqual(["[&_a]:underline", "[&_a]:underline-offset-3", "[&_a]:hover:text-foreground"])
  })
})

describe("what a block draws outside its box, in the phone menu", () => {
  beforeEach(() => {
    const sheet = document.head.appendChild(document.createElement("style"))
    sheet.textContent = ".overflow-hidden { overflow: hidden } .overflow-y-auto { overflow: hidden auto }"
    // The menu is 300 wide; the panel has a space of 24 at the left and 12 at the right.
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      return this.matches("[role=dialog]") ? new DOMRect(0, 0, 300, 800) : new DOMRect(24, 0, 264, 100)
    })
    vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(300)
    return () => { sheet.remove(); vi.restoreAllMocks() }
  })
  const open = async (nav: CanonicalResolvedNavItem[], drawn?: ReactNode) => {
    render(siteHeader(nav, drawn))
    fireEvent.click(screen.getByRole("button", { name: /open menu/i }))
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "News" }))
    return screen.getByRole("region", { name: "News" })
  }
  const own = ({ style }: HTMLElement) => [style.marginLeft, style.marginRight, style.paddingLeft, style.paddingRight].join(" ").trim()
  /** What a part gets as the height that Radix measured at the opening. */
  const measured = ({ style }: HTMLElement) => style.getPropertyValue("--radix-accordion-content-height")
  const accordion = (className: string) => (
    <Accordion type="single" defaultValue="q">
      <AccordionItem value="q">
        <AccordionTrigger>Question</AccordionTrigger>
        <AccordionContent><div className={className}><MenuBlocksPlace><p data-testid="drawn">Latest posts</p></MenuBlocksPlace></div></AccordionContent>
      </AccordionItem>
    </Accordion>
  )

  test("the panel cuts at the edge of the menu, and its height follows a form that grows", async () => {
    const panel = await open([item(true, [block])], <MenuBlocksPlace><p>Latest posts</p></MenuBlocksPlace>)
    expect(own(panel)).toBe("-24px -12px 24px 12px")
    expect(measured(panel.firstElementChild as HTMLElement)).toBe("auto")
  })

  test("a part that scrolls, in the file of a site, stays as it is, and the panel around it grows with a form", () => {
    render(accordion("max-h-60 overflow-y-auto"))
    const scrolling = screen.getByTestId("drawn").closest<HTMLElement>(".overflow-y-auto")!
    const panel = scrolling.closest<HTMLElement>("[data-slot=accordion-content]")!
    expect([own(scrolling), own(panel)]).toEqual(["", ""])
    expect([scrolling.style.height, measured(panel.firstElementChild as HTMLElement)]).toEqual(["", "auto"])
  })

  test("the sides that a site writes on its own panel stay, and come back as written", () => {
    const draw = () => {
      const { unmount } = render(
        <div role="dialog" className="overflow-hidden">
          <Accordion type="single" defaultValue="q">
            <AccordionItem value="q">
              <AccordionTrigger>Question</AccordionTrigger>
              <AccordionContent style={{ paddingLeft: 20, marginRight: 4 }}><MenuBlocksPlace><p>Latest posts</p></MenuBlocksPlace></AccordionContent>
            </AccordionItem>
          </Accordion>
        </div>
      )
      return { unmount, panel: document.querySelector<HTMLElement>("[data-slot=accordion-content]")! }
    }
    const asWritten = ({ style }: HTMLElement) => [style.marginLeft, style.marginRight, style.paddingLeft, style.paddingRight]
    const { panel, unmount } = draw()
    expect(own(panel)).toBe("-24px -8px 44px 12px")
    const inner = panel.firstElementChild as HTMLElement
    unmount()
    expect([...asWritten(panel), measured(inner)]).toEqual(["", "4px", "20px", "", ""])
    // A panel with a fixed width: the blocks would become narrower, so nothing is widened.
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValueOnce(264).mockReturnValue(228)
    expect(asWritten(draw().panel)).toEqual(["", "4px", "20px", ""])
  })

  test("a panel without blocks, and an accordion inside a block, stay as they are", async () => {
    expect(own(await open([item(true)]))).toBe("")
    cleanup()
    await open([item(true, [block])], <MenuBlocksPlace><Accordion type="single" defaultValue="q"><AccordionItem value="q"><AccordionTrigger>Question</AccordionTrigger><AccordionContent>Answer</AccordionContent></AccordionItem></Accordion></MenuBlocksPlace>)
    expect(own(document.querySelector<HTMLElement>("[data-menu-blocks] [data-slot=accordion-content]")!)).toBe("")
    // Without this, Radix measures the answer in the height of the phone panel, and cuts a longer one.
    expect(document.querySelector<HTMLElement>("[data-menu-blocks]")!.style.getPropertyValue("--radix-collapsible-content-height")).toBe("initial")
  })
})

test.each([
  ["has the mark on its list: the block is free of it", "", []],
  ["uses the mark for its own look: that look stays", "group-hover:opacity-50", ["group"]],
])("a site whose own menu file %s", (_, own, marks) => {
  render(
    <ul data-slot="navigation-menu-list" className="group flex">
      <li className={own}>About</li>
      <li className="group-data-[viewport=false]/navigation-menu:top-full">
        <MenuBlocksPlace><p data-testid="drawn" className="group-hover:underline">Latest posts</p></MenuBlocksPlace>
      </li>
    </ul>
  )
  expect(plainMarksAround(screen.getByTestId("drawn"))).toEqual(marks)
})

test("a panel with only a block is shown, and the stored block stays on the server", () => {
  const menu = publicMenu([item(false, [block])], {}, { news: "drawn" })
  expect(menu.items[0]?.panel).toEqual({ columns: 2, sections: [], blocks: "drawn" })
  // Nothing drawn: no stored settings reach the browser.
  expect(JSON.stringify(publicMenu([item(true, [block])]))).not.toContain("primary")
})

test("a panel without links and without blocks is not shown", () => {
  expect(publicMenu([item(false)]).items).toEqual([])
})

test("a panel whose blocks belong to a module that is off: a link when the item has an address, nothing when not, on a computer and a phone", async () => {
  header([item(false, []), { ...item(false, []), id: "contact", label: "Contact", target: { type: "internal", url: "/contact" } }])
  const isLinkOnly = (place: ReturnType<typeof within>) => {
    expect(place.getByRole("link", { name: "Contact" })).toHaveAttribute("href", "/contact")
    expect(place.queryByRole("button", { name: /contact|news/i })).toBeNull()
    expect(place.queryByText("News")).toBeNull()
  }
  isLinkOnly(within(screen.getByRole("navigation", { name: /main/i })))
  fireEvent.click(screen.getByRole("button", { name: /open menu/i }))
  isLinkOnly(within(await screen.findByRole("dialog")))
})

// A visitor presses something in a block of the open menu.
describe.each(["phone", "computer"])("a link in a block, %s", (device) => {
  /** `next/link` stops the click and changes the page itself. */
  const onClick = (event: { preventDefault: () => void }) => event.preventDefault()
  const links: (ComponentProps<"a"> & { name: string })[] = [
    { name: "To the form", href: "#contact" },
    { name: "To the form by its full address", href: "/contact#form", onClick },
    { name: "Prices", href: "/prices", onClick },
    { name: "Prices in a new tab", href: "/prices", target: "_blank", onClick },
    { name: "Price list", href: "/prices.pdf", download: true, onClick },
    { name: "More", href: "#", onClick },
    { name: "Second tab", href: "#second" },
  ]
  const drawn = (
    <MenuBlocksPlace>
      {links.map(({ name, ...link }) => <a key={name} {...link}>{name}</a>)}
      <p id="second">The second tab of the block</p>
      <button type="button">Next photo</button>
    </MenuBlocksPlace>
  )
  const show = () => siteHeader([item(false, [block])], drawn)
  const opener = () =>
    device === "phone"
      ? screen.getByRole("button", { name: /open menu/i, hidden: true })
      : within(screen.getByRole("navigation", { name: /main/i })).getByRole("button", { name: "News" })
  const isOpen = () => opener().getAttribute("aria-expanded") === "true"
  const open = async () => {
    const view = render(show())
    fireEvent.click(opener())
    if (device === "phone") fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "News" }))
    expect(isOpen()).toBe(true)
    return view
  }
  const press = (name: string, role: "link" | "button" = "link", keys = {}) => {
    const entry = screen.getByRole(role, { name })
    entry.focus()
    fireEvent.click(entry, keys)
  }
  const goTo = (view: ReturnType<typeof render>, pathname: string) => {
    page.pathname = pathname
    view.rerender(show())
  }
  beforeEach(() => { page.pathname = "/contact" })
  afterEach(() => {
    page.pathname = "/"
    window.location.hash = ""
    vi.restoreAllMocks()
  })

  test.each(["To the form", "To the form by its full address"])("%s: the menu closes, and the focus goes to its button without a scroll back", async (name) => {
    await open()
    const focus = vi.spyOn(opener(), "focus")
    press(name)
    expect(isOpen()).toBe(false)
    await waitFor(() => expect(opener()).toHaveFocus())
    expect(focus.mock.calls).toEqual([[{ preventScroll: true }]])
  })

  test("after a link to another page the menu is closed, also when the visitor goes back", async () => {
    const view = await open()
    press("Prices")
    expect(isOpen()).toBe(false)
    goTo(view, "/prices")
    goTo(view, "/contact")
    expect(isOpen()).toBe(false)
  })

  test("a block that changes the page without a link does not leave the menu open for the way back", async () => {
    const view = await open()
    goTo(view, "/prices")
    expect(isOpen()).toBe(false)
    goTo(view, "/contact")
    expect(isOpen()).toBe(false)
  })

  test("the menu stays open when the visitor stays", async () => {
    await open()
    press("Prices in a new tab")
    press("Prices", "link", { ctrlKey: true })
    press("Prices", "link", { metaKey: true })
    press("Price list")
    press("More")
    press("Second tab")
    press("Next photo", "button")
    expect(isOpen()).toBe(true)
  })
})

test("in the phone menu another item leaves the typed words, and the title of the panel takes them away", async () => {
  render(siteHeader([item(true, [block]), { ...item(true), id: "shop", label: "Shop" }], <MenuBlocksPlace><input aria-label="Name" /></MenuBlocksPlace>))
  fireEvent.click(screen.getByRole("button", { name: /open menu/i }))
  const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }))
  press("News")
  fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Ada" } })
  press("Shop")
  expect(screen.getByRole("button", { name: "Shop" })).toHaveAttribute("aria-expanded", "true")
  expect(screen.getByLabelText("Name")).toHaveValue("Ada")
  press("News")
  await waitFor(() => expect(screen.queryByLabelText("Name")).toBeNull())
  press("News")
  expect(await screen.findByLabelText("Name")).toHaveValue("")
})

describe("a visitor types in the form of a block in the panel", () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())
  const mouse = { pointerType: "mouse" }
  const form = <form><input aria-label="Name" /><select aria-label="Subject" /><textarea aria-label="Message" /><button type="button">Send</button><a href="https://example.com/contact">Contact</a></form>
  const open = () => {
    render(siteHeader([item(true, [block]), { ...item(true), id: "shop", label: "Shop" }], <MenuBlocksPlace>{form}</MenuBlocksPlace>))
    const menu = within(screen.getByRole("navigation", { name: /main/i }))
    const opener = (name = "News") => menu.getByRole("button", { name })
    fireEvent.click(opener())
    return { opener, isOpen: (name?: string) => opener(name).getAttribute("aria-expanded") === "true" }
  }
  /** The mouse goes from one place to another, as a browser tells it, and rests there. */
  const move = (from: Element, to: Element) => {
    fireEvent.pointerOut(from, { ...mouse, relatedTarget: to })
    fireEvent.pointerOver(to, { ...mouse, relatedTarget: from })
    fireEvent.pointerMove(to, mouse)
    act(() => void vi.advanceTimersByTime(1000))
  }

  test.each(["Name", "Subject", "Message"])("the panel stays when the mouse leaves it or its item while the focus is in %s", (name) => {
    const { opener, isOpen } = open()
    const field = screen.getByLabelText(name)
    act(() => field.focus())
    move(field, document.body)
    expect(isOpen()).toBe(true)
    move(document.body, field)
    move(field, opener())
    move(opener(), document.body)
    expect(isOpen()).toBe(true)
    expect(screen.getByLabelText(name)).toBe(field)
  })

  const closings: [string, (opener: HTMLElement) => void][] = [
    ["Escape", () => fireEvent.keyDown(document.activeElement!, { key: "Escape" })],
    ["a click outside", () => fireEvent.pointerDown(document.body, mouse)],
    ["another item of the menu", (shop) => move(document.body, shop)],
    ["a link", () => fireEvent.click(screen.getByRole("link", { name: "Contact" }))],
  ]
  test.each(closings)("%s still closes the panel", (_, close) => {
    const { opener, isOpen } = open()
    const field = screen.getByLabelText("Name")
    act(() => field.focus())
    move(field, document.body)
    act(() => void vi.advanceTimersByTime(1000))
    expect(isOpen()).toBe(true)
    close(opener("Shop"))
    act(() => void vi.advanceTimersByTime(1000))
    expect(isOpen()).toBe(false)
  })

  // After Send the focus is on a message or nowhere, not in a field. The form of a site owner sends in its own way.
  const sent = (isStopped: boolean) => {
    const menu = open()
    const send = screen.getByRole("button", { name: "Send" })
    const place = send.closest("form")!
    place.addEventListener("submit", (event) => { event.preventDefault(); if (isStopped) event.stopPropagation() })
    act(() => send.focus())
    fireEvent.submit(place)
    act(() => send.blur())
    return { ...menu, place }
  }

  test.each([false, true])("after Send the panel stays when the mouse leaves it, more than once (the form stops the event: %s)", (isStopped) => {
    const { isOpen, place } = sent(isStopped)
    move(place, document.body)
    expect(isOpen()).toBe(true)
    move(document.body, place)
    move(place, document.body)
    expect(isOpen()).toBe(true)
  })

  test.each(closings)("after Send %s closes the panel, and a new look at it closes as before", (_, close) => {
    const { opener, isOpen, place } = sent(false)
    move(place, document.body)
    close(opener("Shop"))
    act(() => void vi.advanceTimersByTime(1000))
    expect(isOpen()).toBe(false)
    fireEvent.click(opener())
    expect(isOpen()).toBe(true)
    move(screen.getByRole("button", { name: "Send" }), document.body)
    expect(isOpen()).toBe(false)
  })

  test("the panel closes as before when the mouse leaves and the visitor types nowhere", () => {
    const { isOpen } = open()
    const send = screen.getByRole("button", { name: "Send" })
    act(() => send.focus())
    move(send, document.body)
    expect(isOpen()).toBe(false)
  })
})

describe("a visitor sends the form of a block in the panel", () => {
  const language = { locale: "en", defaultLocale: "en" }
  const copy = { ...getPublicMessages("en").contactForm, ...CONTACT_EDITABLE_DEFAULTS.en }
  const form = (locale: string) => <ContactFormClient locale={locale} copy={copy} publicPath={`/${locale}`} blockKey="contact" thankYouMessage="Thank you" />
  const show = (presentation: typeof language) => (
    <PresentationLocaleProvider value={presentation}>
      {siteHeader([item(true, [block])], <MenuBlocksPlace>{form(presentation.locale)}</MenuBlocksPlace>)}
    </PresentationLocaleProvider>
  )
  const send = async () => {
    submit.mockClear()
    for (const [name, value] of Object.entries({ name: "Ada", email: "ada@example.com", message: "Please call me back." }))
      fireEvent.change(document.querySelector(`[name=${name}]`)!, { target: { value } })
    fireEvent.submit(screen.getByRole("form"))
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1))
    const sent = submit.mock.calls[0]![1]
    return publicPathForSubmission(sent.get("sourcePath") as string, sent.get("sourceLocale") as string, "en")
  }
  beforeEach(() => void submit.mockResolvedValue({ status: "error", kind: "network", message: "", values: {} }))
  afterEach(() => { page.pathname = "/" })

  test.each([
    ["en", "/products", "/products"],
    // The address that the server gives for the same page (vercel/next.js#52700).
    ["en", "/en/products", "/products"],
    ["en", "/", "/"],
    ["fr", "/fr/produits", "/fr/produits"],
    ["fr", "/fr", "/fr"],
  ])("%s, the page at %s: the Inbox names %s, on a computer and a phone", async (locale, pathname, expected) => {
    page.pathname = pathname
    const view = render(show({ ...language, locale }))
    fireEvent.click(screen.getByRole("button", { name: "News" }))
    expect(await send()).toBe(expected)
    view.unmount()
    render(show({ ...language, locale }))
    fireEvent.click(screen.getByRole("button", { name: /open menu|ouvrir le menu/i }))
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "News" }))
    expect(await send()).toBe(expected)
  })

  test("after a change of the page without a reload the form names the new page, and a form of a page keeps its own address", async () => {
    const shown = () => (
      <PresentationLocaleProvider value={language}><MenuBlocksPlace>{form("en")}</MenuBlocksPlace></PresentationLocaleProvider>
    )
    page.pathname = "/products"
    const view = render(shown())
    expect(await send()).toBe("/products")
    page.pathname = "/prices"
    view.rerender(shown())
    expect(await send()).toBe("/prices")
    view.unmount()
    render(<ContactFormClient locale="en" copy={copy} publicPath="/en/contact" blockKey="contact" thankYouMessage="Thank you" />)
    expect(await send()).toBe("/contact")
  })
})
