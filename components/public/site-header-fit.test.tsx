import { act, fireEvent, render, screen } from "@testing-library/react"
import { StrictMode } from "react"
import { renderToString } from "react-dom/server"
import { afterEach, expect, test, vi } from "vitest"
import { HeaderAuthControls } from "@/lib/site/templates/header/account-buttons"
import { PresentationLocaleProvider } from "./presentation-locale"
import { SiteHeader } from "@/test-utils/public-chrome"

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ refresh: () => {} }),
}))
vi.mock("@/lib/site/templates/header/language-switcher", () => ({
  LocaleSwitcher: () => null,
}))

// Left and right edges in Chromium with a 15 px scroll bar: image logo, four
// menu words of 12 to 16 letters or longer entries ("p"), four languages.
type Edges = [left: number, right: number]
type Measured = {
  row: Edges
  name: Edges
  controls: Edges
  startPadding?: number
  endPadding: number
}
const name: Edges = [24, 144]
const WORDS: Record<number, Measured> = {
  // The page slid by 47 px here: 1184 - 1137.
  1152: { row: [0, 1137], name, controls: [1013, 1184], endPadding: 24 },
  1920: {
    row: [376.5, 1560.5],
    name: [400.5, 520.5],
    controls: [1389.5, 1560.5],
    endPadding: 0,
  },
}
// The same window, 1440 px, with the text at 100% and at 200%.
const TEXT_100: Measured = {
  row: [136.5, 1320.5],
  name: [160.5, 280.5],
  controls: [1149.5, 1320.5],
  endPadding: 0,
}
const TEXT_200: Measured = {
  row: [0, 1425],
  name: [48, 168],
  // The page slid by 768 px here: 2193 - 1425.
  controls: [1854, 2193],
  startPadding: 48,
  endPadding: 0,
}
const P_SIGNED_OUT: Measured = {
  row: [0, 1025],
  name,
  controls: [851, 1001],
  endPadding: 24,
}
const P_SIGNED_IN: Measured = { ...P_SIGNED_OUT, controls: [841, 1012] }

/** Gives the header row the boxes that a browser measured. */
function layout(measured: () => Measured) {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    function (this: Element) {
      const row = document.querySelector("header > div")
      const { row: whole, name, controls } = measured()
      const [left, right] =
        this === row ? whole : this === row?.firstElementChild ? name : controls
      return new DOMRect(left, 0, right - left, 32)
    }
  )
  const real = window.getComputedStyle
  vi.spyOn(window, "getComputedStyle").mockImplementation((element) =>
    element === document.querySelector("header > div")
      ? ({
          borderLeftWidth: "0px",
          borderRightWidth: "0px",
          paddingLeft: `${measured().startPadding ?? 24}px`,
          paddingRight: `${measured().endPadding}px`,
        } as CSSStyleDeclaration)
      : real(element)
  )
}

function resizeTo(width: number) {
  vi.stubGlobal("innerWidth", width)
  window.dispatchEvent(new Event("resize"))
}

const siteHeader = (
  <SiteHeader
    logoUrl="/logo.svg"
    siteName="Site"
    mainMenuItems={[
      { id: "a", label: "Home", target: { type: "internal", url: "/" } },
    ]}
    locale="en"
    defaultLocale="en"
    enabledLocales={["en"]}
    languageVersion={1}
  />
)

/** Keeps the callback of each observed box: call it as the browser would. */
function observeSizes() {
  const observed = new Map<Element, () => void>()
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private report: () => void) {}
      observe(box: Element) {
        observed.set(box, this.report)
      }
      unobserve() {}
      disconnect() {}
    }
  )
  return observed
}

/** The page as the server sends it, before any script. */
function serverHeader() {
  const container = document.body.appendChild(document.createElement("div"))
  container.innerHTML = renderToString(siteHeader)
  return { container, header: container.querySelector("header")! }
}

/** Only the script's own text and browser globals: an import would fail here. */
function runInlineScript(header: Element) {
  const currentScript = header.querySelector("script")!
  new Function("document", currentScript.textContent)({
    currentScript,
    fonts: { ready: Promise.resolve() },
  })
}

function renderHeader(account: { name: string } | null = null) {
  const requests: (() => void)[] = []
  vi.stubGlobal(
    "fetch",
    () =>
      new Promise((resolve) => {
        requests.push(() => resolve(Response.json(account)))
      })
  )
  const { container } = render(siteHeader)
  const header = container.querySelector("header")!
  return {
    header,
    showsButton: () => header.hasAttribute("data-menu-button"),
    /** Answers a request: the header asks first, then the phone menu. */
    answer: (request: number) => act(async () => requests[request]!()),
    signInLink: () => header.querySelector('a[href="/sign-in"]'),
    accountLink: () => header.querySelector('a[href="/admin"]'),
  }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

test("B903: the menu button shows only while the full row does not fit", () => {
  vi.stubGlobal("innerWidth", 1152)
  layout(() => WORDS[window.innerWidth]!)
  const { showsButton } = renderHeader()

  expect(showsButton()).toBe(true)
  resizeTo(1920)
  expect(showsButton()).toBe(false)
  resizeTo(1152)
  expect(showsButton()).toBe(true)
})

test("B903: a new text size in an open page is measured without a resize", () => {
  const observed = observeSizes()
  let text = TEXT_100
  layout(() => text)
  const { header, showsButton } = renderHeader()

  expect(showsButton()).toBe(false)
  text = TEXT_200
  observed.get(header)?.()
  expect(showsButton()).toBe(true)
  text = TEXT_100
  observed.get(header)?.()
  expect(showsButton()).toBe(false)
})

test("B903: an account name that arrives later is measured too", async () => {
  layout(() =>
    document.querySelector('header a[href="/admin"]')
      ? P_SIGNED_IN
      : P_SIGNED_OUT
  )
  const { showsButton, answer } = renderHeader({
    name: "Marguerite-Anne Delacourtier",
  })

  expect(showsButton()).toBe(false)
  await answer(0)
  expect(showsButton()).toBe(true)
})

test("B955: Log out in the phone menu also signs out the full menu", async () => {
  layout(() =>
    document.querySelector('header a[href="/admin"]')
      ? P_SIGNED_IN
      : P_SIGNED_OUT
  )
  const { showsButton, answer, accountLink, signInLink } = renderHeader({
    name: "Marguerite-Anne Delacourtier",
  })
  await answer(0)
  expect(accountLink()).not.toBeNull()
  expect(showsButton()).toBe(true)

  fireEvent.click(screen.getByRole("button", { name: "Open menu" }))
  await answer(1)
  fireEvent.click(screen.getByRole("button", { name: "Log out" }))
  await answer(2)

  expect(accountLink()).toBeNull()
  expect(signInLink()).not.toBeNull()
  // The row with "Sign in" is measured again: it fits.
  expect(showsButton()).toBe(false)
})

test("B955: an account name that arrives after Log out stays away", async () => {
  const { answer, accountLink, signInLink } = renderHeader({
    name: "Marguerite-Anne Delacourtier",
  })
  fireEvent.click(screen.getByRole("button", { name: "Open menu" }))
  await answer(1)
  fireEvent.click(screen.getByRole("button", { name: "Log out" }))
  await answer(2)
  await answer(0)

  expect(accountLink()).toBeNull()
  expect(signInLink()).not.toBeNull()
})

// On a slow processor the browser painted the full menu, sliding, before it
// reached the script.
test("B903: the server sends the header undecided, and the inline script alone decides", () => {
  vi.stubGlobal("innerWidth", 1152)
  layout(() => WORDS[window.innerWidth]!)
  const { header } = serverHeader()

  expect(header.hasAttribute("data-menu-undecided")).toBe(true)
  const [, menu, controls] = header.firstElementChild!.children
  for (const part of [menu!, controls!])
    expect(part.classList).toContain(
      "lg:not-noscript:in-data-menu-undecided:invisible"
    )

  runInlineScript(header)
  expect(header.hasAttribute("data-menu-undecided")).toBe(false)
  expect(header.hasAttribute("data-menu-button")).toBe(true)
})

test("B903: React alone decides too, and the undecided state does not come back", () => {
  vi.stubGlobal("innerWidth", 1152)
  vi.stubGlobal("fetch", () => new Promise(() => {}))
  layout(() => WORDS[window.innerWidth]!)
  const { container, header } = serverHeader()

  expect(header.hasAttribute("data-menu-undecided")).toBe(true)
  const { rerender } = render(siteHeader, {
    container,
    hydrate: true,
    wrapper: StrictMode,
  })
  expect(container.querySelector("header")).toBe(header)
  expect(header.hasAttribute("data-menu-undecided")).toBe(false)
  expect(header.hasAttribute("data-menu-button")).toBe(true)

  rerender({ ...siteHeader, props: { ...siteHeader.props, locale: "fr" } })
  expect(header.hasAttribute("data-menu-undecided")).toBe(false)
})

// The site font came after the inline script: the full menu fitted in the
// other font, and one painted picture showed it, too wide, in the site font.
test("B903: a late site font is measured before React starts", () => {
  const observed = observeSizes()
  let measured = WORDS[1920]!
  layout(() => measured)
  const { header } = serverHeader()

  runInlineScript(header)
  expect(header.hasAttribute("data-menu-button")).toBe(false)
  measured = WORDS[1152]!
  observed.get(header.firstElementChild!.children[1]!)?.()
  expect(header.hasAttribute("data-menu-button")).toBe(true)
})

test("B903: a header in a part that is not shown yet stays undecided", () => {
  const zero: Edges = [0, 0]
  layout(() => ({ row: zero, name: zero, controls: zero, endPadding: 24 }))
  const { header } = serverHeader()

  runInlineScript(header)
  expect(header.hasAttribute("data-menu-undecided")).toBe(true)
  expect(header.hasAttribute("data-menu-button")).toBe(false)
})

// "Se connecter" was wider than the grey box: the full menu gave way to the
// menu button when the session answer came.
test("B903: the box that waits for the session has the size of the sign-in button", async () => {
  vi.stubGlobal("fetch", async () => Response.json(null))
  const { container } = render(
    <PresentationLocaleProvider value={{ locale: "fr", defaultLocale: "en" }}>
      <HeaderAuthControls />
    </PresentationLocaleProvider>
  )
  const size = (box: Element) => [
    box.textContent,
    box.className.split(" ").filter((name) => name !== "invisible"),
  ]
  const waiting = size(container.querySelector("output > *")!)

  expect(waiting[0]).toBe("Se connecter")
  expect(size(await screen.findByRole("link"))).toEqual(waiting)
})
