import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { createElement } from "react"
import { renderToString } from "react-dom/server"
import { describe, expect, test, vi } from "vitest"
import type { CanonicalResolvedNavItem } from "@/convex/lib/menu"
import { longestWordWidth } from "@/lib/site/templates/header"
import { SiteHeader } from "@/test-utils/public-chrome"

vi.mock("next/navigation", () => ({
  usePathname: () => "/fr/notre-histoire",
  useSearchParams: () => new URLSearchParams(),
}))
// next/image reads `document` on import; this test environment has none.
vi.mock("next/image", () => ({ default: () => null }))
vi.mock("@/lib/site/templates/header/account-buttons", () => ({
  HeaderAuthControls: () => null,
}))

const read = (name: string) =>
  readFileSync(resolve(process.cwd(), "lib/site/templates/header", name), "utf8")
const source = read("index.tsx")

describe("public site header", () => {
  test(
    "forwards the complete resolved tree without a component-local type mirror",
    () => {
      expect(source).toContain(
        "<MainNav {...menu} />"
      )
      expect(source).toContain(
        "<MobileNav {...menu} logoSlot={logoSlot} />"
      )
      expect(source).not.toContain("const navLinks")
      expect(source).not.toContain("as Parameters<typeof MainNav>")
    }
  )

  test(
    "reserves the configured logo dimensions before the image loads",
    () => {
      const imageClasses = source.match(
        /<Image[\s\S]*?className="([^"]+)"[\s\S]*?(?:priority|preload)/
      )?.[1]

      expect(imageClasses).toBeDefined()
      expect(imageClasses?.split(/\s+/)).toEqual(
        expect.arrayContaining([
          "h-8",
          "w-[120px]",
          "object-contain",
          "object-left",
        ])
      )
      expect(imageClasses?.split(/\s+/)).not.toContain("w-auto")
    }
  )

  // Walk D of release 0.5.4: at 820 px the French header had a logo of 0 px
  // and a language menu cut off by the screen edge.
  test(
    "B903: the header shows the phone menu button, not the full menu, on a tablet",
    () => {
      expect(source).toMatch(
        /<div className="hidden [^"]*lg:not-in-data-menu-button:flex [^"]*">\s*\{menu\.items/
      )
      expect(source).toMatch(
        /<div className="hidden lg:not-in-data-menu-button:block">\s*<HeaderAuthControls/
      )
      // The button does nothing without JavaScript.
      expect(source).toMatch(
        /<div className="lg:not-in-data-menu-button:hidden noscript:hidden">\s*<MobileNav/
      )
      expect(source).not.toContain("md:")
    }
  )

  test(
    "B903: the header keeps the width of an image logo and lets a text name wrap",
    () => {
      expect(source).toMatch(
        /<Link[^>]*className=\{\s*logoUrl\s*\? "shrink-0"\s*: "min-w-0 lg:max-w-max lg:min-w-min lg:grow-9999 lg:basis-\[min-content\]"\s*\}/
      )
      const name = source.match(
        /<span\s+className="([^"]* wrap-anywhere [^"]*)"/
      )
      // From 1024 px the full menu squeezed the name until a word broke. Beside
      // the full menu it now keeps its words; the menu button shows instead.
      expect(name?.[1]?.split(" ")).toEqual(
        expect.arrayContaining([
          "sm:text-heading",
          "lg:max-xl:not-in-data-menu-button:text-base/tight",
          "lg:not-in-data-menu-button:wrap-normal",
        ])
      )
      expect(name?.[1]).not.toContain("min-w-")
      // From 1280 px "Communautaire" broke beside seven French entries while the
      // side margin was empty: the row may grow into it, up to the window's edge.
      const row = source.match(
        /<div\s+className="([^"]*)"\s+data-header-fit="row"\s*>\s*\{\/\* Logo \*\/\}/
      )
      expect(row?.[1]?.split(" ")).toEqual(
        expect.arrayContaining([
          "xl:w-min",
          "xl:min-w-[calc(min(100%,var(--container-content))-1.5rem)]",
          "xl:max-w-[min(100%,50%+var(--container-content)/2)]",
        ])
      )
    }
  )

  // At 320 px with two languages "Communautaire" broke. The numbers are the
  // widths of the longest words in the site font, in units of the font size.
  test(
    "B903: the header takes the longest word of a text name a little wider than it is",
    () => {
      const measured = {
        "Boulangerie Communautaire": 7.76,
        "BOULANGERIE COMMUNAUTAIRE": 9.07,
        "DOWNTOWN Café": 6.41,
        "Santé  Québécoise   Ici": 5.78, // accents, several spaces
        "Saint-Jean-sur-Richelieu": 4.46, // a line may break after a hyphen
      }

      for (const [name, width] of Object.entries(measured)) {
        const taken = longestWordWidth(name)
        expect([name, taken >= width]).toEqual([name, true])
        expect([name, taken <= width * 1.2]).toEqual([name, true])
      }
      // The size is divided by this number.
      expect(longestWordWidth("")).toBe(1)
    }
  )

  // At 820 px without JavaScript no menu link was left on /fr/notre-histoire.
  test(
    "B903: the header lists the menu as plain links for a visitor without JavaScript",
    () => {
      const mainMenuItems: CanonicalResolvedNavItem[] = [
        {
          id: "story",
          label: "Notre histoire",
          target: { type: "internal", url: "/fr/notre-histoire" },
        },
        {
          id: "services",
          label: "Services",
          target: { type: "placeholder", url: "#" },
          panel: {
            columns: 1,
            sections: [
              {
                id: "group",
                kind: "linkGroup",
                links: [
                  {
                    id: "team",
                    label: "Équipe",
                    target: { type: "internal", url: "/fr/equipe" },
                  },
                ],
              },
            ],
          },
        },
        {
          id: "shop",
          label: "Boutique",
          target: { type: "external", url: "https://example.com/" },
          // B921: an entry with its own address also shows the links of its panel.
          panel: {
            columns: 1,
            sections: [
              {
                id: "offers",
                kind: "featured",
                heading: "Nouveau",
                target: { type: "internal", url: "/fr/nouveau" },
              },
            ],
          },
        },
      ]
      const render = (items: CanonicalResolvedNavItem[]) =>
        renderToString(
          createElement(SiteHeader, {
            logoUrl: null,
            siteName: "Site",
            mainMenuItems: items,
            locale: "fr",
            defaultLocale: "en",
            enabledLocales: ["fr"],
            languageVersion: 1,
          })
        )
      const plainMenu = (html: string) =>
        html.match(/<noscript>(<nav .*?<\/nav>)<\/noscript>/)?.[1] ?? ""
      const html = render(mainMenuItems)
      const row = plainMenu(html)

      expect(
        [...row.matchAll(/<a (?=[^>]*(?<=\s)href="([^"]+)")[^>]*>([^<]+)<\/a>/g)].map(
          ([, href, label]) => [label, href]
        )
      ).toEqual([
        ["Notre histoire", "/fr/notre-histoire"],
        ["Équipe", "/fr/equipe"],
        ["Boutique", "https://example.com/"],
        ["Nouveau", "/fr/nouveau"],
      ])
      // B921: a menu with submenus is the plain menu at every width, and the
      // full bar gives way. Without submenus the full bar works from 1024 px.
      const nav = (row: string) => row.match(/^<nav aria-label="Navigation principale" class="([^"]*)"/)?.[1]
      const simple = render([mainMenuItems[0]!])
      const bar = /<nav [^>]*data-slot="navigation-menu"[^>]*class="[^"]*noscript:hidden|<nav [^>]*class="[^"]*noscript:hidden[^>]*data-slot="navigation-menu"/
      expect(nav(row)).toMatch(/\bflex-wrap\b/)
      expect(nav(row)).not.toContain("lg:hidden")
      expect(html).toMatch(bar)
      expect(nav(plainMenu(simple))).toContain("lg:hidden")
      expect(simple).not.toMatch(bar)
      // Last on screen in the header: the page order is the order on screen.
      expect(html).toMatch(/<\/noscript><script[^]*<\/script><\/header>$/)
    }
  )

  test(
    "B223: the header lets the language links shrink and wrap only without JavaScript",
    () => {
      expect(source).toMatch(
        /<div\s+className="[^"]* shrink-0 [^"]* noscript:shrink[ "]/
      )
    }
  )

  // At 1024 px a long admin name made the signed-in French header too wide. It
  // gives way before the site name; the buttons beside it keep their size.
  test(
    "B903: the signed-in name beside the menu is cut first when the row is full",
    () => {
      expect(source).toMatch(
        /<div\s+className="[^"]* lg:shrink-9999 [^"]*lg:\[&>button\]:shrink-0[ "]/
      )
      const controls = read("account-buttons.tsx")
      expect(controls).toMatch(
        /<Button[^>]*className="max-w-32 shrink xl:max-w-44 px-2"/
      )
      expect(controls).toMatch(
        /<span className="line-clamp-1 break-all whitespace-normal">\{displayName\}/
      )
    }
  )
})


test("ED3 logo preserves preloading through the documented preload prop", () => {
  const image = source.match(/<Image[\s\S]*?\/>/)?.[0]
  expect(image).toMatch(/\s+preload(?:\s|\/>)/)
  expect(image).not.toMatch(/\s+priority(?:\s|\/>)/)
})
