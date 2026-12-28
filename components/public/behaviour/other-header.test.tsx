import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { Dialog, DropdownMenu, NavigationMenu } from "radix-ui"
import { Suspense, type ComponentProps, type ReactNode } from "react"
import { renderToString } from "react-dom/server"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import type { CanonicalResolvedNavItem } from "@/convex/lib/menu"
import { panelSections } from "@/convex/lib/menu"
import { decideMenu } from "@/lib/admin/menu/public-visibility"
import type { PublicMenuItem } from "@/lib/menu/public-contract"
import { menuAddress, MenuLink } from "./menu-link"
import { SiteHeaderFit } from "./site-header-fit"
import { useLanguages } from "./use-languages"
import { useMenuPathname } from "./use-menu-pathname"
import { usePhoneMenu } from "./use-phone-menu"

// A developer of a site writes a header of its own: two rows, the menu in the
// middle, the controls first in the code and other tags. Only the behaviour
// comes from FormulaCMS, together with Radix as it is.

const mocks = vi.hoisted(() => ({
  alternates: undefined as { locale: string; url: string }[] | undefined,
}))

vi.mock("next/navigation", () => ({
  usePathname: () => "/plans",
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock("next/link", () => ({
  default: ({ children, ...props }: ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
}))
vi.mock("convex/react", async () =>
  (
    await import("@/test-utils/convex-query-experimental")
  ).withQueryExperimental({
    useQuery: (
      reference: Parameters<typeof getFunctionName>[0],
      args: unknown
    ) =>
      args === "skip"
        ? undefined
        : getFunctionName(reference).endsWith("resolveLocalizedPathQuery")
          ? "page-1"
          : mocks.alternates,
  })
)

const nav: CanonicalResolvedNavItem[] = [
  {
    id: "offer",
    label: "Offer",
    panel: {
      layout: "columns",
      columns: [
        {
          id: "column",
          sections: [
            {
              id: "group",
              kind: "linkGroup",
              links: [
                {
                  id: "unsafe",
                  label: "Pasted",
                  target: { type: "external", url: "javascript:void(0)" },
                },
                {
                  id: "plans",
                  label: "Plans",
                  target: { type: "internal", url: "/plans" },
                },
                {
                  id: "off",
                  label: "Old offer",
                  isDisabled: true,
                  target: { type: "internal", url: "/old" },
                },
              ],
            },
          ],
        },
      ],
    },
  },
  {
    id: "partner",
    label: "Partner",
    target: { type: "external", url: "https://partner.example" },
  },
]

function subLinks(item: PublicMenuItem) {
  return panelSections(item.panel).flatMap(({ section }) =>
    section.kind === "linkGroup" ? section.links : []
  )
}

function BarLink(props: ComponentProps<typeof MenuLink>) {
  const { href, current } = menuAddress(props.target, props.pathname)
  return href === null ? (
    <MenuLink {...props} />
  ) : (
    <NavigationMenu.Link asChild active={current}>
      <MenuLink {...props} />
    </NavigationMenu.Link>
  )
}

function Bar({ items }: { items: PublicMenuItem[] }) {
  const pathname = useMenuPathname()
  return (
    <NavigationMenu.Root aria-label="Bar">
      <NavigationMenu.List>
        {items.map((item) => (
          <NavigationMenu.Item key={item.id}>
            {item.panel ? (
              <>
                <NavigationMenu.Trigger>{item.label}</NavigationMenu.Trigger>
                <NavigationMenu.Content>
                  {subLinks(item).map((link) => (
                    <BarLink
                      key={link.id}
                      target={link.target}
                      pathname={pathname}
                    >
                      {link.label}
                    </BarLink>
                  ))}
                </NavigationMenu.Content>
              </>
            ) : (
              <BarLink target={item.target} pathname={pathname}>
                {item.label}
              </BarLink>
            )}
          </NavigationMenu.Item>
        ))}
      </NavigationMenu.List>
    </NavigationMenu.Root>
  )
}

function Phone({ items }: { items: PublicMenuItem[] }) {
  const { open, setOpen, close } = usePhoneMenu()
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger>All pages</Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Content aria-describedby={undefined}>
          <Dialog.Title>Pages</Dialog.Title>
          {items
            .flatMap((item) => [item, ...subLinks(item)])
            .map(
              ({ id, label, target }) =>
                target && (
                  <MenuLink key={id} target={target} onNavigate={close}>
                    {label}
                  </MenuLink>
                )
            )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function Languages() {
  const { choices, checking, onOpenChange } = useLanguages({
    locale: "en",
    defaultLocale: "en",
    enabledLocales: ["en", "fr", "es"],
    languageVersion: 1,
  })
  return (
    <DropdownMenu.Root onOpenChange={onOpenChange}>
      <DropdownMenu.Trigger>Language</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content aria-busy={checking}>
          {choices.map(({ locale, href, current }) => (
            <DropdownMenu.Item key={locale} disabled={!href} asChild>
              {href ? (
                <a href={href} aria-current={current || undefined}>
                  {locale}
                </a>
              ) : (
                <i>{locale}</i>
              )}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

function OtherHeader({ children }: { children?: ReactNode }) {
  const { items } = decideMenu(nav, {})
  return (
    <SiteHeaderFit>
      {children ?? (
        <>
          <p>Open every day</p>
          <section data-header-fit="row">
            <aside data-header-fit="controls">
              <Suspense>
                <Languages />
              </Suspense>
              <Phone items={items} />
            </aside>
            <Bar items={items} />
            <strong data-header-fit="name">Other site</strong>
          </section>
        </>
      )}
    </SiteHeaderFit>
  )
}

/**
 * Boxes as a browser gives them, by tag: the row has 1000 px; the name is at
 * the left, the menu in the middle and the controls at the right.
 */
function boxes(edges: Record<string, [left: number, right: number]>) {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    function (this: Element) {
      const [left, right] = edges[this.tagName] ?? [0, 0]
      return new DOMRect(left, 0, right - left, 32)
    }
  )
}
const FITS = {
  HEADER: [0, 1000],
  SECTION: [0, 1000],
  STRONG: [0, 200],
  NAV: [220, 700],
  ASIDE: [800, 1000],
} satisfies Parameters<typeof boxes>[0]
const TOO_WIDE = {
  ...FITS,
  NAV: [220, 900],
  ASIDE: [920, 1120],
} satisfies Parameters<typeof boxes>[0]

const showsButton = (container: Element) =>
  container.querySelector("header")!.hasAttribute("data-menu-button")

/** The header as the server sends it, after its inline script and before React. */
function inlineScript(header: ReactNode) {
  const container = document.body.appendChild(document.createElement("div"))
  container.innerHTML = renderToString(header)
  const currentScript = container.querySelector("header > script")!
  new Function("document", currentScript.textContent)({
    currentScript,
    fonts: { ready: Promise.resolve() },
  })
  return container
}

const ways: [string, (header: ReactNode) => Element][] = [
  ["the inline script", inlineScript],
  ["React", (header) => render(header).container],
]

beforeEach(() => {
  mocks.alternates = undefined
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

test.each(ways)(
  "%s measures a row with another order of its parts",
  (_, show) => {
    boxes(TOO_WIDE)
    expect(showsButton(show(<OtherHeader />))).toBe(true)
    boxes(FITS)
    expect(showsButton(show(<OtherHeader />))).toBe(false)
  }
)

test.each(ways)(
  "%s counts a menu that is the last part on the screen",
  (_, show) => {
    boxes({ ...FITS, ASIDE: [220, 420], NAV: [440, 1100] })
    expect(showsButton(show(<OtherHeader />))).toBe(true)
  }
)

test.each(ways)(
  "%s counts the gap beside a site name that is empty",
  (_, show) => {
    boxes({ ...FITS, STRONG: [0, 0], NAV: [24, 700], ASIDE: [800, 1010] })
    expect(showsButton(show(<OtherHeader />))).toBe(true)
  }
)

test.each(ways)("%s leaves the border of the row out", (_, show) => {
  const button = (left: number, right: number) => {
    boxes({ ...FITS, STRONG: [left, 200], ASIDE: [800, right] })
    return showsButton(
      show(
        <OtherHeader>
          <section
            data-header-fit="row"
            style={{ borderWidth: "0 10px", borderStyle: "solid" }}
          >
            <aside data-header-fit="controls">Controls</aside>
            <strong data-header-fit="name">Other site</strong>
          </section>
        </OtherHeader>
      )
    )
  }
  expect({
    onTheLeftBorder: button(5, 990),
    onTheRightBorder: button(10, 995),
    between: button(10, 990),
  }).toEqual({ onTheLeftBorder: true, onTheRightBorder: true, between: false })
})

test.each(ways)("%s measures only the names in the row", (_, show) => {
  boxes({ ...FITS, EM: [0, 1100] })
  const container = show(
    <OtherHeader>
      <em data-header-fit="name">Our other site has a long name</em>
      <section data-header-fit="row">
        <aside data-header-fit="controls">Controls</aside>
        <strong data-header-fit="name">Other site</strong>
      </section>
    </OtherHeader>
  )
  expect(showsButton(container)).toBe(false)
})

test.each(ways)(
  "%s takes the menu button away when a name is gone",
  (_, show) => {
    const reports: (() => void)[] = []
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(report: () => void) {
          reports.push(report)
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    )
    boxes(TOO_WIDE)
    const container = show(<OtherHeader />)
    expect(showsButton(container)).toBe(true)
    container
      .querySelector('[data-header-fit="controls"]')!
      .removeAttribute("data-header-fit")
    reports.forEach((report) => report())
    expect(showsButton(container)).toBe(false)
  }
)

test.each(ways)("%s leaves a header without the names alone", (_, show) => {
  boxes(TOO_WIDE)
  const container = show(
    <OtherHeader>
      <section>
        <aside>Controls</aside>
        <strong>Other site</strong>
      </section>
    </OtherHeader>
  )
  expect(showsButton(container)).toBe(false)
  // Nothing waits for a measurement that never comes.
  expect(container.querySelector("[data-menu-undecided]")).toBeNull()
})

test("a menu link keeps its checked address beside the props of an owner", () => {
  const props = { href: "javascript:void(0)" }
  render(
    <>
      <MenuLink target={{ type: "internal", url: "/plans" }} {...props}>
        Plans
      </MenuLink>
      <MenuLink
        target={{ type: "external", url: "https://partner.example" }}
        {...props}
      >
        Partner
      </MenuLink>
    </>
  )
  expect(
    screen.getAllByRole("link").map((link) => link.getAttribute("href"))
  ).toEqual(["/plans", "https://partner.example"])
})

test("the submenu opens with the keyboard; Escape closes it and gives the focus back", async () => {
  render(<OtherHeader />)
  const trigger = screen.getByRole("button", { name: "Offer" })
  trigger.focus()
  fireEvent.click(trigger) // Enter and Space on a button.

  const plans = await screen.findByRole("link", { name: "Plans" })
  expect(plans).toHaveAttribute("aria-current", "page")
  fireEvent.keyDown(trigger, { key: "ArrowDown" })
  await waitFor(() => expect(plans).toHaveFocus())

  // Visibility and safe links are those of every other menu.
  expect(screen.getByText("Pasted").tagName).toBe("SPAN")
  expect(screen.queryByText("Old offer")).toBeNull()
  expect(screen.getByRole("link", { name: "Partner" })).toHaveAttribute(
    "rel",
    "noopener noreferrer"
  )

  fireEvent.keyDown(plans, { key: "Escape" })
  await waitFor(() => expect(trigger).toHaveFocus())
  expect(screen.queryByRole("link", { name: "Plans" })).toBeNull()
})

test("the phone menu closes with Escape and with a link, not with plain text", async () => {
  render(<OtherHeader />)
  const button = screen.getByRole("button", { name: "All pages" })
  button.focus()
  fireEvent.click(button)
  fireEvent.keyDown(await screen.findByRole("dialog", { name: "Pages" }), {
    key: "Escape",
  })
  await waitFor(() => expect(button).toHaveFocus())
  expect(screen.queryByRole("dialog")).toBeNull()

  fireEvent.click(button)
  fireEvent.click(await screen.findByText("Pasted"))
  expect(screen.getByRole("dialog")).toBeInTheDocument()
  const plans = screen.getByRole("link", { name: "Plans" })
  plans.addEventListener("click", (event) => event.preventDefault())
  fireEvent.click(plans)
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
})

test("the language list checks on its first open, then links what exists", async () => {
  const { rerender } = render(<OtherHeader />)
  const button = screen.getByRole("button", { name: "Language" })
  button.focus()
  fireEvent.keyDown(button, { key: "Enter" })

  expect(await screen.findByRole("menu")).toHaveAttribute("aria-busy", "true")
  expect(screen.getByRole("menuitem", { name: "fr" })).not.toHaveAttribute(
    "href"
  )

  mocks.alternates = [
    { locale: "en", url: "/plans" },
    { locale: "fr", url: "/fr/offres" },
  ]
  await act(async () => rerender(<OtherHeader />))
  expect(screen.getByRole("menu")).toHaveAttribute("aria-busy", "false")
  const fr = screen.getByRole("menuitem", { name: "fr" })
  expect(fr).toHaveAttribute("href", "/fr/offres")
  expect(screen.getByRole("menuitem", { name: "es" })).toHaveAttribute(
    "aria-disabled",
    "true"
  )
  fireEvent.keyDown(fr, { key: "Escape" })
  await waitFor(() => expect(button).toHaveFocus())
})
