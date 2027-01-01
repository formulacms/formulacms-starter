import { MENU_ICON_NAMES } from "@/convex/lib/menu"
import mainNavSource from "@/lib/site/templates/header/main-menu.tsx?raw"
import { pageCards } from "@/test-utils/menu-visibility"
import { decideMenu } from "@/lib/admin/menu/public-visibility"
import type { CanonicalResolvedNavItem as RawNavItem } from "@/convex/lib/menu"
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import type { ComponentPropsWithRef } from "react"
import { readFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { compile } from "tailwindcss"
import { beforeEach, describe, expect, test, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  pathname: "/fr/contact",
}))

vi.mock("next/navigation", () => ({
  usePathname: () => mocks.pathname,
}))

vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: ComponentPropsWithRef<"a">) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}))

import { MainNav as ClientMainNav } from "@/lib/site/templates/header/main-menu"
import { PresentationLocaleProvider } from "@/components/public/presentation-locale"

function withPolicy(Nav: typeof ClientMainNav) {
  return function AdmittedNav({ items, cardsBySource = {}, ...props }:
    Omit<Parameters<typeof Nav>[0], "items"> & { items: RawNavItem[] }) {
    return <Nav {...props} items={decideMenu(items, cardsBySource).items} cardsBySource={cardsBySource} />
  }
}
const MainNav = withPolicy(ClientMainNav)

const items: Parameters<typeof MainNav>[0]["items"] = [
  {
    id: "home",
    label: "Accueil",
    target: {
      type: "internal",
      url: "/fr",
    },
  },
  {
    id: "products",
    label: "Produits",
    target: {
      type: "internal",
      url: "/fr/produits",
    },
    panel: {
      columns: 3,
      sections: [
        {
          id: "discover",
          kind: "linkGroup",
          span: 2,
          heading: "Découvrir",
          links: [
            {
              id: "new-products",
              label: "Nouveautés", icon: "Mail", iconPlacement: "right", description: "Nos produits",
              target: {
                type: "internal",
                url: "/fr/produits/nouveautes",
              },
            },
          ],
        },
        {
          id: "spotlight",
          kind: "featured",
          image: { alt: "Spotlight" },
          heading: "Spotlight",
          description: "A featured destination",
          target: { type: "internal", url: "/fr/produits/spotlight" },
        },
      ],
      footer: {
        sections: [
          {
            id: "learn",
            kind: "linkGroup",
            heading: "Learn",
            links: [
              {
                id: "docs",
                label: "Documentation",
                target: { type: "internal", url: "/fr/docs" },
              },
            ],
          },
          {
            id: "recent",
            kind: "dynamicList",
            heading: "Recent posts",
            source: { pageType: "page", limit: 2 },
            seeAll: {
              label: "All posts",
              target: { type: "internal", url: "/fr/posts" },
            },
          },
        ],
      },
    },
  },
  {
    id: "contact",
    label: "Contact",
    target: {
      type: "internal",
      url: "/fr/contact",
    },
  },
]

function renderNav() {
  return render(
    <MainNav
      items={items}
      cardsBySource={pageCards({ pageId: "post-1", title: "Latest post", excerpt: "A recent story", href: "/fr/latest-post" })}
    />
  )
}

function openProductsPanel() {
  const trigger = screen.getByRole("button", { name: "Produits" })
  trigger.focus()
  fireEvent.click(trigger)
  return trigger
}

function getOpenPanel(trigger: HTMLElement) {
  const panelId = trigger.getAttribute("aria-controls")
  expect(panelId).toBeTruthy()
  const panel = document.getElementById(panelId!)
  expect(panel).not.toBeNull()
  return panel!
}

describe("MainNav", () => {
  beforeEach(() => {
    mocks.pathname = "/fr/contact"
  })

  test("renders the Radix navigation path with named list semantics and current-page state", () => {
    renderNav()

    const nav = screen.getByRole("navigation", { name: /main navigation/i })
    expect(nav).toHaveAttribute("data-slot", "navigation-menu")

    const topLevelList = within(nav).getByRole("list")
    expect(topLevelList).toHaveAttribute("data-slot", "navigation-menu-list")
    expect(within(topLevelList).getAllByRole("listitem")).toHaveLength(3)
    expect(screen.getByRole("link", { name: "Contact" })).toHaveAttribute(
      "aria-current",
      "page"
    )
  })

  test("uses the panel trigger only to open and puts the parent's localized link first", () => {
    mocks.pathname = "/fr/produits"
    renderNav()

    expect(screen.queryByRole("link", { name: "Produits" })).toBeNull()

    const trigger = openProductsPanel()
    expect(trigger).toHaveAttribute("data-state", "open")
    expect(trigger).toHaveAttribute("aria-expanded", "true")
    expect(trigger).not.toHaveAttribute("href")

    const panel = getOpenPanel(trigger)
    const panelLinks = within(panel).getAllByRole("link")
    expect(panelLinks[0]).toHaveAccessibleName("Produits")
    expect(panelLinks[0]).toHaveAttribute("href", "/fr/produits")
    expect(panelLinks[0]).toHaveAttribute("aria-current", "page")
    expect(
      within(panel).getByRole("group", { name: "Découvrir" })
    ).toBeInTheDocument()
  })

  test("closes an open panel with Escape and restores focus to its trigger", async () => {
    renderNav()
    const trigger = openProductsPanel()
    const panel = getOpenPanel(trigger)
    const panelLink = within(panel).getByRole("link", { name: "Nouveautés Nos produits" })

    panelLink.focus()
    expect(panelLink).toHaveFocus()
    fireEvent.keyDown(document, { key: "Escape" })

    await waitFor(() => {
      expect(trigger).toHaveAttribute("data-state", "closed")
      expect(trigger).toHaveAttribute("aria-expanded", "false")
      expect(trigger).toHaveFocus()
    })
    expect(screen.queryByRole("link", { name: "Produits" })).toBeNull()
  })

  test("keeps the panel bounded, end-aligned, and above later page content", () => {
    renderNav()
    const panel = getOpenPanel(openProductsPanel())

    expect(panel).toHaveClass("max-w-content", "end-0", "start-auto", "z-50")
  })

  test("renders three-column span, featured, and footer compositions", () => {
    renderNav()
    const panel = getOpenPanel(openProductsPanel())
    expect(within(panel).getByRole("group", { name: "Découvrir" })).toHaveClass(
      "col-span-2"
    )
    expect(
      within(panel).getByRole("link", { name: /Spotlight/ })
    ).toHaveAttribute("href", "/fr/produits/spotlight")
    expect(within(panel).getByRole("group", { name: "Learn" })).toBeVisible()
    expect(
      within(panel).getByRole("link", { name: "Documentation" })
    ).toHaveAttribute("href", "/fr/docs")
    expect(
      within(panel).getByRole("link", { name: /Latest post/ })
    ).toHaveAttribute("href", "/fr/latest-post")
    expect(
      within(panel).getByRole("link", { name: "All posts" })
    ).toHaveAttribute("href", "/fr/posts")
  })
})

test("frame canonical path controls active navigation and null suppresses draft-only state", () => {
  mocks.pathname = "/admin/pages/page/live-frame/fr"
  const item = [
    {
      id: "home",
      label: "Home",
      target: { type: "internal" as const, url: "/" },
    },
    {
      id: "contact",
      label: "Contact",
      target: { type: "internal" as const, url: "/fr/contact" },
    },
  ]
  const view = render(
    <PresentationLocaleProvider
      value={{ locale: "fr", defaultLocale: "en", publicPath: "/fr/contact" }}
    >
      <MainNav items={item} />
    </PresentationLocaleProvider>
  )
  expect(screen.getByRole("link", { name: "Contact" })).toHaveAttribute(
    "aria-current",
    "page"
  )
  view.rerender(
    <PresentationLocaleProvider
      value={{ locale: "fr", defaultLocale: "en", publicPath: null }}
    >
      <MainNav items={item} />
    </PresentationLocaleProvider>
  )
  expect(screen.getByRole("link", { name: "Contact" })).not.toHaveAttribute(
    "aria-current"
  )
})

for (const withLink of [true, false]) {
  test(`hides empty lists in both regions and renders all-hidden panel as ${withLink ? "link" : "absent"}`, () => {
    const empty = {
      id: "empty",
      kind: "dynamicList" as const,
      heading: "Hidden heading",
      source: { pageType: "page" as const, limit: 3 },
      seeAll: {
        label: "Hidden all",
        target: { type: "internal" as const, url: "/posts" },
      },
    }
    render(
      <MainNav
        items={[
          {
            id: "item",
            label: "Empty panel",
            target: withLink
              ? { type: "internal", url: "/fallback" }
              : undefined,
            panel: {
              columns: 2,
              sections: [empty],
              footer: { sections: [{ ...empty, id: "bottom" }] },
            },
          },
        ]}
      />
    )
    expect(screen.queryByRole("button", { name: "Empty panel" })).toBeNull()
    expect(screen.queryByText("Hidden heading")).toBeNull()
    expect(screen.queryByText("Hidden all")).toBeNull()
    if (withLink)
      expect(screen.getByRole("link", { name: "Empty panel" })).toHaveAttribute(
        "href",
        "/fallback"
      )
    else {
      expect(screen.queryByRole("link", { name: "Empty panel" })).toBeNull()
      expect(screen.queryByText("Empty panel")).toBeNull()
    }
  })
}

test.each([1, 2, 3, 4] as const)(
  "panel width grows with %i columns and retains its caps",
  (columns) => {
    const original = items[1]!
    render(
      <MainNav
        items={[{ ...original, panel: { ...(original.panel! as Extract<NonNullable<(typeof items)[number]["panel"]>, { columns: number }>), columns } }]}
      />
    )
    const panel = getOpenPanel(openProductsPanel())
    expect(panel).toHaveClass(
      { 1: "w-64", 2: "w-128", 3: "w-192", 4: "w-256" }[columns]
    )
    expect(panel).toHaveClass("max-w-content", { 1: "md:w-64", 2: "md:w-128", 3: "md:w-192", 4: "md:w-256" }[columns])
    expect(panel.style.maxWidth).toBe("min(var(--container-content), calc(100vw - 3rem))")
  }
)

test.each([MainNav])("R1a column panels render stacked sections and a featured Link (%#)", Nav => {
  render(<Nav items={[{ id: "products", label: "Produits", panel: { layout: "columns", columns: [
    { id: "left", sections: [{ id: "feature", kind: "featured", heading: "Card heading", link: { label: "Read feature", target: { type: "placeholder", url: "#" } } }] },
    { id: "right", sections: [{ id: "links", kind: "linkGroup", links: [{ id: "child", label: "Child", target: { type: "placeholder", url: "#" } }] }] },
  ] } }]} />)
  const panel = getOpenPanel(openProductsPanel())
  expect(screen.getByRole("link", { name: "Read feature" })).toHaveAttribute("href", "#")
  expect(screen.getByRole("link", { name: "Child" })).toHaveAttribute("href", "#")
  expect(screen.queryByRole("link", { name: "Card heading" })).toBeNull()
  expect(panel.style.length).toBe(1)
  expect(panel.style.maxWidth).toBe("min(var(--container-content), calc(100vw - 3rem))")
  expect(panel.querySelectorAll("[style]")).toHaveLength(0)
})


test("a linked picture card has its picture above the text at the full width", async () => {
  const card = { id: "podium", kind: "featured", heading: "Our first podium", image: { url: "/podium.jpg", alt: "" },
    target: { type: "internal", url: "/podium" } } as const
  render(<MainNav items={[{ id: "products", label: "Produits", panel: { columns: 2, sections: [card] } }]} />)
  openProductsPanel()
  const link = screen.getByRole("link", { name: "Our first podium" })
  // The real styles: which class wins is decided by their order in the CSS.
  const { build } = await compile("@theme { --spacing: 0.25rem } @tailwind utilities;")
  const style = document.head.appendChild(document.createElement("style"))
  style.textContent = build([...link.classList].filter((name) => !name.includes("[") && !name.includes(":")))
  expect(getComputedStyle(link).display).toBe("block")
  expect(getComputedStyle(link).padding).toBe("0px")
  style.remove()
})

test.each([["from-end", "enter"], ["from-start", "enter"], ["to-end", "exit"], ["to-start", "exit"]])(
  "a panel that goes %s slides less than the 24 px that it keeps to the side of the window", async (motion, way) => {
    renderNav()
    const panel = getOpenPanel(openProductsPanel())
    // Radix sets both when the visitor goes from item to item: the old panel is closed.
    panel.dataset.motion = motion
    panel.dataset.state = way === "enter" ? "open" : "closed"
    // The real styles, with the slide of the animation package.
    const { build } = await compile('@import "tw-animate-css"; @tailwind utilities;', {
      loadStylesheet: async (name) => {
        const path = createRequire(import.meta.url).resolve(name)
        return { path, base: "", content: await readFile(path, "utf8") }
      },
    })
    const style = document.head.appendChild(document.createElement("style"))
    style.textContent = build([...panel.classList].filter((name) => name.includes("slide-")))
    const slide = getComputedStyle(panel).getPropertyValue(`--tw-${way}-translate-x`)
    style.remove()
    const steps = Number(/^calc\((\d+)\*var\(--spacing\)/.exec(slide)?.[1]) // One step is 4 px.
    expect(steps * 4).toBeLessThan(24)
  }
)

test("ED3 menu panel uses equivalent logical end/start placement", () => {
  expect(mainNavSource).toContain("end-0 start-auto z-50")
  expect(mainNavSource).not.toContain("right-0 left-auto z-50")
})

test.each(["javascript:void(0)", "javascript:alert(1)", "data:text/html,code", "//evil.example", String.raw`/\evil.example`,
  "/..//evil.com", "/.//evil.com", "/%2e%2e//evil.com", "/a/..//evil.com",
  "https:evil.com/x", "https:/..//evil.com", "http:/x"])(
  "renders an unsafe desktop menu href as plain text: %s", (url) => {
    const { container } = render(<MainNav items={[
      { id: "unsafe", label: "Unsafe destination", target: { type: "external", url } },
    ]} />)
    expect(screen.getByText("Unsafe destination")).toBeVisible()
    expect(screen.getByText("Unsafe destination").tagName).toBe("SPAN")
    expect(screen.getByText("Unsafe destination")).not.toHaveAttribute("href")
    expect(container.querySelector("a")).toBeNull()
  }
)

test("D2 all 45 stored names default left and leave accessible names intact", () => {
  expect(MENU_ICON_NAMES).toHaveLength(45)
  render(<MainNav items={MENU_ICON_NAMES.map(icon => ({
    id: icon, label: icon, icon, target: { type: "internal", url: "/" + icon },
  }))} />)
  const links = screen.getAllByRole("link")
  expect(links).toHaveLength(45)
  links.forEach((link, index) => {
    expect(link).toHaveAccessibleName(MENU_ICON_NAMES[index])
    expect(link.querySelectorAll("svg")).toHaveLength(1)
    expect(link.querySelector('svg[aria-hidden="true"]:first-child')?.nextElementSibling).toHaveTextContent(MENU_ICON_NAMES[index])
  })
})

test("D2 adapts only proven monochrome, preserving the destination and missing-art text", () => {
  const url = "https://test.convex.cloud/api/storage/live"
  const target = { type: "internal" as const, url: "/fr/contact" }
  render(<MainNav items={[
    { id: "one", label: "Écrire", target, icon: { url, iconColour: { one: true, light: "#dddddd" } }, iconPlacement: "right" },
    { id: "many", label: "Couleurs", target, icon: { url, iconColour: { one: false } } },
    { id: "none", label: "Absent", target, icon: {} },
    { id: "hidden", label: "Invisible", target: { type: "internal" }, icon: "Mail" },
  ]} />)
  const link = screen.getByRole("link", { name: "Écrire" })
  expect(link).toHaveAttribute("href", target.url)
  expect(link.querySelector('img[alt=""]')?.parentElement?.previousElementSibling).toHaveTextContent("Écrire")
  expect(link.querySelector("[style*='mask']")?.classList).toContain("dark:block")
  expect(link.querySelector("img")?.classList).toContain("dark:hidden")
  const many = screen.getByRole("link", { name: "Couleurs" })
  expect(many.querySelector("img")).toHaveAttribute("src", url)
  expect(many.querySelector("[style*='mask']")).toBeNull()
  expect(screen.getByRole("link", { name: "Absent" }).querySelector("img,svg,.inline-flex")).toBeNull()
  expect(screen.queryByText("Invisible")).toBeNull()
})
