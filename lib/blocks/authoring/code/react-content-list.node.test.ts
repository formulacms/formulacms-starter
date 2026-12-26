import { existsSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import type { ContentList, ContentListResult } from "./check-types"
import { readContentList } from "./content-list"
import { depthLimit, lettersLimit, readReactContentList } from "./react-content-list"

function listOf(result: ContentListResult): ContentList {
  if (!result.ok) throw new Error(JSON.stringify(result.refused))
  return result.list
}
const read = (code: string) => listOf(readReactContentList(code))
/** The list without the places, which differ between the two languages. */
const facts = (list: ContentList) => JSON.parse(JSON.stringify(list, (key, value) => key === "place" ? undefined : value)) as ContentList
const words = (code: string) => read(code).items.filter(({ kind }) => kind === "text").map(({ value }) => value)
/** The refused form and the text at its place. */
function refusal(code: string) {
  const result = readReactContentList(code)
  if (result.ok) throw new Error("not refused")
  const { place } = result.refused
  return { ...result.refused, place: place?.line, at: place && code.slice(place.start, place.end) }
}

it("reads a part that opens and closes, with its open state and its group, as in HTML", () => {
  const parts = (list: ContentList) => list.elements.flatMap(({ part }) => part ?? [])
  const one = (more: string) => `<details${more}><summary>When?</summary><p>At nine.</p></details>`
  const [open, closed] = [{ open: true, group: "asked" }, { open: false, group: "asked" }]
  expect(parts(read(`<div>${[" open", " open={true}", " open={false}", ""].map(more => one(`${more} name="asked"`)).join("")}</div>`))).toEqual([open, open, closed, closed])
  expect(parts(listOf(readContentList(`<div>${one(' open name="asked"')}${one(' open="false"')}${one("")}</div>`)))).toEqual([open, { open: true }, { open: false }])
})

const heroReact = `import Image from "next/image"
import Link from "next/link"

export default function Hero() {
  return (
    <section className="bg-white py-24" style={{ clipPath: "polygon(0 0, 100% 0, 50% 100%)", marginTop: -8 }}>
      {/* The words */}
      <div className="mx-auto max-w-2xl" data-part="words">
        <h1 className="text-5xl font-semibold">
          Bread that is baked
          while you sleep
        </h1>
        <p className="mt-6 text-lg">Order before ten &amp; we ring at seven.{" "}
          <strong>Free&nbsp;delivery</strong> in town.</p>
        <div className="mt-10 flex gap-x-6">
          <Link href="/order" className="rounded bg-amber-700 px-4">Order bread</Link>
          <a href="/bakers" className="font-semibold" onClick={() => track("bakers")}>
            Meet the bakers <span aria-hidden>→</span>
          </a>
        </div>
      </div>
      <Image src="https://placehold.co/800x600" alt="A warm loaf" width={640} height={480} className="rounded-xl" priority />
    </section>
  )
}
`
const heroHtml = `<section class="bg-white py-24" style="clip-path: polygon(0 0, 100% 0, 50% 100%); margin-top: -8px">
  <div class="mx-auto max-w-2xl" data-part="words">
    <h1 class="text-5xl font-semibold">Bread that is baked while you sleep</h1>
    <p class="mt-6 text-lg">Order before ten &amp; we ring at seven. <strong>Free&nbsp;delivery</strong> in town.</p>
    <div class="mt-10 flex gap-x-6">
      <a href="/order" class="rounded bg-amber-700 px-4">Order bread</a>
      <a href="/bakers" class="font-semibold">Meet the bakers <span aria-hidden="true">→</span></a>
    </div>
  </div>
  <img src="https://placehold.co/800x600" alt="A warm loaf" width="640" height="480" class="rounded-xl">
</section>`

const wash = [["Drop off", "Bring your bag before noon.", "M4 4h16v16"], ["We wash", "Cold water and mild soap.", "M2 12q5 5 10 0"], ["Pick up", "Folded on the next day.", "M5 13l4 4L19 7"]] as const
const cardsReact = `const Steps = () => (
  <>
    <h2 className="text-3xl">How it works</h2>
    <div className="grid grid-cols-3 gap-8">${wash.map(([title, text, d]) => `
      <article className="rounded-lg p-6">
        <svg className="size-8 text-teal-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} aria-hidden="true">
          <path strokeLinecap="round" d="${d}" />
        </svg>
        <h3 className="mt-4 font-medium">${title}</h3>
        <p className="text-gray-600">{"${text}"}</p>
      </article>`).join("")}
    </div>
    <dialog className="p-4"><p>Closed</p></dialog>
  </>
)
export { Steps }`
const cardsHtml = `<h2 class="text-3xl">How it works</h2>
<div class="grid grid-cols-3 gap-8">${wash.map(([title, text, d]) => `
  <article class="rounded-lg p-6">
    <svg class="size-8 text-teal-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path stroke-linecap="round" d="${d}"/></svg>
    <h3 class="mt-4 font-medium">${title}</h3>
    <p class="text-gray-600">${text}</p>
  </article>`).join("")}
</div>
<dialog class="p-4"><p>Closed</p></dialog>`

const plans = [["Walker", "$9", ["One map", "Two routes"]], ["Climber", "$19", ["Ten maps", "All routes", "Weather"]]] as const
const pricesReact = `"use client"
import { CheckIcon as Tick } from "@heroicons/react/20/solid"
import { MapPin } from "lucide-react"

export function Prices() {
  return <section className="relative">
    <MapPin className="absolute -top-4 size-40 blur-sm" aria-hidden="true" />
    <div className="grid gap-4">${plans.map(([name, price, lines]) => `
      <div className="rounded-2xl p-8">
        <h3>${name}</h3>
        <p><span className="text-4xl">${price}</span>{" "}<span className="text-sm">/month</span></p>
        <ul className="mt-8">${lines.map(line => `
          <li className="flex gap-3"><Tick className="h-6 w-5" aria-hidden="true" />${line}</li>`).join("")}
        </ul>
      </div>`).join("")}
    </div>
  </section>
}`
const pricesHtml = `<section class="relative">
  <svg class="size-40" aria-hidden="true" viewBox="0 0 9 9"><path d="M1 1h4"/></svg>
  <div class="grid gap-4">${plans.map(([name, price, lines]) => `
    <div class="rounded-2xl p-8">
      <h3>${name}</h3>
      <p><span class="text-4xl">${price}</span> <span class="text-sm">/month</span></p>
      <ul class="mt-8">${lines.map(line => `
        <li class="flex gap-3"><svg class="h-6 w-5" aria-hidden="true" viewBox="0 0 9 9"><path d="M1 1h4"/></svg>${line}</li>`).join("")}
      </ul>
    </div>`).join("")}
  </div>
</section>`

const footerReact = `<footer className="border-t py-12">
  <nav aria-label="Footer" className="columns-2">
    <a href="/tours" className="block">Tours</a>
    <a href="/huts" className="block">Huts</a>
    <a href="/safety" className="block">Safety</a>
  </nav>
  <p className="mt-8 text-xs">
    &copy; 2026 High Paths. Read our{" "}
    <a href="/privacy" className="underline">privacy notes</a>
    , they are short.
  </p>
</footer>`
const footerHtml = `<footer class="border-t py-12">
  <nav aria-label="Footer" class="columns-2">
    <a href="/tours" class="block">Tours</a>
    <a href="/huts" class="block">Huts</a>
    <a href="/safety" class="block">Safety</a>
  </nav>
  <p class="mt-8 text-xs">&copy; 2026 High Paths. Read our <a href="/privacy" class="underline">privacy notes</a>, they are short.</p>
</footer>`

// Data in the paste: rows in rows, a row that looks different, a closed menu, icons from data.
const columnsReact = `const footer = {
  brand: "High Paths",
  columns: [
    { title: "Walk", links: [{ name: "Tours", href: "/tours" }, { name: "Huts", href: "/huts" }] },
    { title: "Help", links: [{ name: "Safety", href: "/safety" }, { name: "Weather", href: "/weather" }, { name: "Write us", href: "/write" }] },
  ],
  social: [
    { name: "Trail talk", icon: (props) => (
      <svg fill="currentColor" viewBox="0 0 24 24" {...props}>
        <path d="M3 5h18v12H8l-5 4z" />
      </svg>
    ) },
  ],
}

export default function Footer() {
  return (
    <footer className="border-t py-12">
      <p className="font-semibold">&copy; {2026} {footer.brand}</p>
      <div className="grid grid-cols-2">
        {footer.columns.map(({ title, links }) => (
          <div key={title}>
            <h3 className="text-sm">{title}</h3>
            <ul role="list" className="mt-6">
              {links.map((link) => {
                return <li key={link.name}><a href={link.href} aria-label={\`\${title}: \${link.name}\`} className="block">{link.name}</a></li>
              })}
            </ul>
          </div>
        ))}
      </div>
      {footer.social.map((item) => (
        <a key={item.name} href="#"><span className="sr-only">{item.name}</span><item.icon aria-hidden="true" className="size-6" /></a>
      ))}
    </footer>
  )
}`
const columns = [["Walk", ["Tours", "Huts"]], ["Help", ["Safety", "Weather", "Write us"]]] as const
const columnsHtml = `<footer class="border-t py-12">
  <p class="font-semibold">&copy; 2026 High Paths</p>
  <div class="grid grid-cols-2">${columns.map(([title, links]) => `
    <div><h3 class="text-sm">${title}</h3>
      <ul role="list" class="mt-6">${links.map(name => `<li><a href="/x" aria-label="${title}: ${name}" class="block">${name}</a></li>`).join("")}</ul></div>`).join("")}
  </div>
  <a href="#"><span class="sr-only">Trail talk</span><svg fill="currentColor" viewBox="0 0 24 24" aria-hidden="true" class="size-6"><path d="M3 5h18v12H8l-5 4z"/></svg></a>
</footer>`

const tiersReact = `import { CheckIcon } from '@heroicons/react/20/solid'

const tiers = [
  { name: 'Walker', price: '$9', lines: ['One map', 'Two routes'], featured: false },
  { name: 'Climber', price: '$19', unit: '/month', lines: ['Ten maps', 'All routes', 'Weather'], featured: true },
] as const

const join = (...classes: string[]) => classes
  .filter(Boolean)
  .join(' ')

export default function Prices() {
  return (
    <div className="grid gap-4">
      {tiers.map((tier, tierIdx) => (
        <div key={tier.name} className={join(tier.featured ? 'bg-gray-900' : 'bg-white', !tier.featured && tierIdx === 0 ? 'rounded-t-3xl' : '', 'p-8')}>
          <h3 className={tier.featured ? 'text-white' : 'text-gray-900'}>{tier.name}</h3>
          <p><span className="text-4xl">{tier.price}</span>{tier.unit ? <span className="text-sm">{tier.unit}</span> : null}</p>
          <ul>
            {tier.lines.map((line) => (
              <li key={line} className="flex"><CheckIcon className={join(tier.featured && 'text-white', 'size-5')} />{line}</li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  )
}`
const tick = (classes: string) => `<svg class="${classes}" viewBox="0 0 9 9"><path d="M1 1h4"/></svg>`
const tiersHtml = `<div class="grid gap-4">
  <div class="bg-white rounded-t-3xl p-8"><h3 class="text-gray-900">Walker</h3><p><span class="text-4xl">$9</span></p>
    <ul>${["One map", "Two routes"].map(line => `<li class="flex">${tick("size-5")}${line}</li>`).join("")}</ul></div>
  <div class="bg-gray-900 p-8"><h3 class="text-white">Climber</h3><p><span class="text-4xl">$19</span><span class="text-sm">/month</span></p>
    <ul>${["Ten maps", "All routes", "Weather"].map(line => `<li class="flex">${tick("text-white size-5")}${line}</li>`).join("")}</ul></div>
</div>`

const menuReact = `import { useState } from "react"
const pages = [{ name: "Tours", href: "/tours" }, { name: "Huts", href: "/huts" }]
export default function Header() {
  const [open, setOpen] = useState(false)
  return (
    <header className="flex">
      <nav className="flex gap-4">{pages.map(page => <a key={page.name} href={page.href}>{page.name}</a>)}</nav>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}><span className="sr-only">Menu</span><svg viewBox="0 0 9 9"><path d="M1 1h7" /></svg></button>
      <div hidden={!open} className="fixed">{pages.map(page => <a key={page.name} href={page.href}>{page.name}</a>)}</div>
      {open && <dialog open className="p-4">{pages.map(page => <a key={page.name} href={page.href}>{page.name}</a>)}</dialog>}
      <p>{0 && <b>New</b>} {open ? "Close" : "Open"} days</p>
    </header>
  )
}`
const menuHtml = `<header class="flex">
  <nav class="flex gap-4"><a href="/tours">Tours</a><a href="/huts">Huts</a></nav>
  <button type="button" aria-expanded="false"><span class="sr-only">Menu</span><svg viewBox="0 0 9 9"><path d="M1 1h7"/></svg></button>
  <div hidden class="fixed"><a href="/tours">Tours</a><a href="/huts">Huts</a></div>
  <p>0 Open days</p>
</header>`

const numbersReact = `import { MapIcon, HomeIcon as Hut } from "@heroicons/react/24/outline"
const numbers = [
  { icon: MapIcon, value: 48, label: "tours" },
  { icon: Hut, value: 12, label: "huts" },
  { icon: MapIcon, value: 7.5, label: <>guides &amp; <em>helpers</em></> },
]
export default () => <dl className="grid grid-cols-3">{numbers.map(one => <div key={one.value} className="p-6">
  <one.icon className="absolute size-6" aria-hidden="true" />
  <dt className="text-sm">{one.label}</dt>
  <dd className="text-4xl">{one.value}</dd>
</div>)}</dl>`
const numbersHtml = `<dl class="grid grid-cols-3">${[["tours", 48], ["huts", 12], ["guides &amp; <em>helpers</em>", 7.5]].map(([label, value]) => `<div class="p-6">
  <svg class="size-6" aria-hidden="true" viewBox="0 0 9 9"><path d="M1 1h4"/></svg>
  <dt class="text-sm">${label}</dt>
  <dd class="text-4xl">${value}</dd>
</div>`).join("")}</dl>`

describe("a React section and its HTML twin give the same list", () => {
  it.each([
    ["a hero with two buttons and a picture", heroReact, heroHtml, 7],
    ["three cards with an svg icon in each, and a closed dialog", cardsReact, cardsHtml, 11],
    ["a footer with links and a link inside a sentence", footerReact, footerHtml, 8],
  ])("%s", (_case, react, html, count) => {
    const list = read(react)
    expect(list.items).toHaveLength(count)
    expect(facts(list)).toEqual(facts(listOf(readContentList(html))))
  })

  it("price cards with ticks from an icon package, whose shapes are not in the paste", () => {
    const list = read(pricesReact)
    const twin = facts(listOf(readContentList(pricesHtml)))
    twin.elements[1]!.classes = ["absolute", "-top-4", "size-40", "blur-sm"]
    for (const item of twin.items) delete item.look
    expect(facts(list)).toEqual(twin)
    expect(list.groups.map(({ rows }) => rows.length)).toEqual([2, 2, 3])
    // Blurred and lifted, a pasted svg would be a background drawing.
    expect(list.items.filter(({ kind }) => kind !== "text").map(({ kind, unsure }) => [kind, unsure])).toEqual(Array(6).fill(["icon", undefined]))
  })

  it("a footer with columns in a list and links in each, and an svg component in the data", () => {
    const list = read(columnsReact)
    expect(facts(list)).toEqual(facts(listOf(readContentList(columnsHtml))))
    expect(list.groups.map(({ rows }) => rows.length)).toEqual([2, 2, 3])
    expect(list.elements.filter(({ tag }) => tag === "a").slice(0, 5).map(({ attrs }) => attrs[0]!.value)).toEqual(["Walk: Tours", "Walk: Huts", "Help: Safety", "Help: Weather", "Help: Write us"])
    // The words point at the data, words between other words at the JSX.
    const at = (value: string) => list.items.find(item => item.kind === "text" && item.value === value)!.place
    expect([at("Weather").line, columnsReact.slice(at("Weather").start, at("Weather").end)]).toEqual([5, "Weather"])
    expect(columnsReact.slice(at("© 2026 High Paths").start, at("© 2026 High Paths").end)).toBe("&copy; {2026} {footer.brand}")
    const [sentence] = read('const one = { text: "For one." }\nexport default () => <p>\n{one.text} See <b>{one.text}</b></p>').items
    expect(sentence).toMatchObject({ value: "For one. See For one.", place: { line: 3 } })
    expect(sentence!.place.end).toBeGreaterThan(sentence!.place.start)
  })

  it("price plans of which one looks different, and a header with a closed menu", () => {
    const [plansOf, twin] = [facts(read(tiersReact)), facts(listOf(readContentList(tiersHtml)))]
    for (const item of twin.items) delete item.look
    // The unit shows in one plan, so it is not left out.
    expect(plansOf).toEqual(twin)

    const menu = read(menuReact)
    const twinMenu = facts(listOf(readContentList(menuHtml)))
    expect({ ...facts(menu), leftOut: [] }).toEqual({ ...twinMenu, leftOut: [] })
    expect(twinMenu.leftOut.map(({ detail }) => detail)).toEqual(["button"])
    // The branches that do not show are named.
    expect(menu.leftOut.map(({ code, detail, place }) => `${place.line} ${code} ${detail}`).sort()).toEqual(
      ["10 hidden-part dialog", '11 hidden-part "Close"', "11 hidden-part b", "8 hidden-part button"])
  })

  it("three numbers with icons from the data", () => {
    const [list, twin] = [facts(read(numbersReact)), facts(listOf(readContentList(numbersHtml)))]
    for (const item of twin.items) delete item.look
    for (const { tag, classes } of twin.elements) if (tag === "svg") classes.unshift("absolute")
    expect(list).toEqual(twin)
  })

  it("points at the real tag and the real words", () => {
    const { items } = read(heroReact)
    const at = (id: string) => heroReact.slice(...(({ start, end }) => [start, end] as const)(items.find(item => item.id === id)!.place))
    expect(at("text-1")).toBe("Bread that is baked\n          while you sleep")
    expect(at("text-2")).toMatch(/^Order before ten &amp;.* in town\.$/s)
    expect(at("link-1")).toMatch(/^<Link href="\/order".*<\/Link>$/)
    expect(items.find(({ kind }) => kind === "image")!.place.line).toBe(22)
  })
})

describe("the words as React draws them", () => {
  it("draws a space for {\" \"}, and none for a line break between two tags", () => {
    const second = (between: string) => read(`<p className="a"><b className="text-xl">$20</b>${between}<span>/month</span></p>`).items[1]!.spaceBefore ?? false
    expect([second('{" "}\n  '), second("\n  "), second(" ")]).toEqual([true, false, true])
  })
  it("closes a card where React hides it: 0 is not hidden, 1 is", () => {
    const list = read(`const offers = [{ name: "Island day", hidden: 0 }, { name: "Night sail", hidden: 1 }, { name: "Old boat", hidden: "" }]
export default () => <div>{offers.map(offer => <article key={offer.name} hidden={offer.hidden}><h3>{offer.name}</h3></article>)}<p hidden>Sold out</p><dialog open={0}>Closed</dialog></div>`)
    expect(list.items.map(({ value, element }) => `${value} ${list.elements.filter(({ id, holds, classes }) => holds.includes(list.items.find(item => item.element === element)!.id) && classes.includes("hidden") && id).map(({ tag }) => tag)}`))
      .toEqual(["Island day ", "Night sail article", "Old boat ", "Sold out p", "Closed div"])
    expect(list.leftOut).toEqual([])
  })

  it("keeps the cart button of a product that is not sold out, where the data holds 0", () => {
    const list = read(`import { ShoppingCart } from "lucide-react"
const products = [{ name: "Life vest", soldOut: 0 }, { name: "Rope", soldOut: 1 }]
export default () => <div>{products.map(product => <article key={product.name}><h3>{product.name}</h3><button aria-label="Add to cart" disabled={product.soldOut}><ShoppingCart /></button></article>)}</div>`)
    expect(list.items.map(({ kind, name, value }) => [kind, name ?? value])).toEqual([["text", "Life vest"], ["button", "Add to cart"], ["icon", ""], ["text", "Rope"]])
    expect(list.leftOut).toMatchObject([{ code: "hidden-part", detail: "button" }])
  })

  it("decodes the names that JSX knows, never inside braces, and refuses another name", () => {
    expect(words('<p>Tea &amp; caf&eacute; &#8211; &#x32;4h {"&copy; you"}</p>')).toEqual(["Tea & café – 24h &copy; you"])
    expect(refusal("<div>\n  <p>Tours\n    Huts&ZeroWidthSpace;Safety</p>\n</div>")).toEqual({ code: "unread", name: "&ZeroWidthSpace;", place: 3, at: "&ZeroWidthSpace;" })
  })
})

describe("what cannot be read is refused by name", () => {
  const component = (body: string, before = "") => `${before}export default function Part() {\n  return (\n    <div className="p-4">\n      ${body}\n    </div>\n  )\n}`
  it.each([
    ["rows from a server", component("{posts.map(post => <p key={post.id}>{post.title}</p>)}", 'const posts = await fetch("/api/posts")\n'), "fetch", 1],
    ["rows that code changes", component("{rows.map(row => <p key={row}>{row}</p>)}", 'const rows = ["a"]\nrows.push("b")\n'), ".push", 2],
    ["rows that code sorts for another name", component("{rows.map(row => <p key={row}>{row}</p>)}", 'const rows = ["b", "a"]\nconst sorted = rows.sort()\n'), ".sort", 2],
    ["rows of an unknown value in a known row", component("{rows.map(row => <p key={row.id}>{row.price}</p>)}", 'const rows = [\n  { id: 1, price: euro(5) },\n]\n'), "euro", 2],
    ["a condition that cannot be read", component("{open && <p>Hello</p>}"), "open", 4],
    ["a component of the paste", component("<Card />", "function Card() { return <p>Hello</p> }\n"), "Card", 5],
    ["a package", component("<Dialog><p>Hello</p></Dialog>", 'import { Dialog } from "@headlessui/react"\n'), "@headlessui/react", 5],
    ["a spread", component("<p {...props}>Hello</p>"), "{...props}", 4],
    ["a hook that runs later", 'import { useEffect } from "react"\nexport default function Part() {\n  useEffect(() => load(), [])\n  return <p>Hello</p>\n}', "useEffect", 3],
    ["a class that is worked out", component("<p className={classNames(a, b)}>Hello</p>"), "classNames", 4],
    ["a part that may be closed", component("<div hidden={!open}><p>Hello</p></div>"), "open", 4],
    ["a component with props", "export default function Part({ title }) {\n  return <p>Hello</p>\n}", "{ title }", 1],
    ["two exported components", "export const One = () => <p>One</p>\nexport const Two = () => <p>Two</p>", "Two", 2],
  ])("%s", (_case, code, name, line) => {
    expect(refusal(code)).toMatchObject({ code: "unread", name, place: line })
  })

  it("reads five stars in an <i> with classes, and refuses an icon class around them", () => {
    const stars = (classes: string) => `import { Star } from "lucide-react"\nexport default () => <figure><i className="${classes}">{[1, 2, 3, 4, 5].map(n => <Star key={n} className="size-5" />)}</i><p>The best tour.</p></figure>`
    const list = read(stars("flex text-yellow-500"))
    expect(list.items.map(({ kind }) => kind)).toEqual([...Array(5).fill("icon"), "text"])
    expect(list.elements.find(({ tag }) => tag === "i")).toMatchObject({ classes: ["flex", "text-yellow-500"] })
    expect(refusal(stars("icon-row"))).toMatchObject({ code: "unread", name: "icon-row", place: 2 })
  })

  it("refuses an icon class where the list would lose words, and keeps an empty icon", () => {
    expect(refusal('<footer>\n<a className="icon-link" href="/help">Help</a></footer>')).toMatchObject({ code: "unread", name: "icon-link", place: 2 })
    expect(refusal('<div className="icon-box"><h3>Fast</h3></div>')).toMatchObject({ code: "unread", name: "icon-box" })
    expect(read('<p><i className="icon-boat" /> <span>Sail</span></p>').items.map(({ kind }) => kind)).toEqual(["icon", "text"])
  })

  it("never gives a list with a hole", () => {
    expect(refusal("<section><h2>Offer</h2>\n<dialog {...{ open: true }}>Free delivery</dialog></section>")).toMatchObject({ code: "unread", name: "{...{ open: true }}", place: 2 })
    expect(refusal('import { Mail, Phone } from "lucide-react"\nexport default () => <footer><h2>Call us</h2>\n<div className="icon-row"><Mail /><Phone /></div></footer>'))
      .toMatchObject({ code: "unread", name: "icon-row", place: 3 })
    expect(refusal('<div><h2>Done</h2><svg viewBox="0 0 9 9"><title>Ring</title><circle r="4" />\n<text x="2">75%</text></svg></div>')).toMatchObject({ code: "unread", name: "text", place: 2, at: "75%" })
    expect(refusal("<div>\r\n<p>One</p>\r\n<Card /></div>")).toMatchObject({ code: "unread", name: "Card", place: 3 })
  })

  it("gives the refusals and the form sign that HTML gives", () => {
    expect(refusal("<div>\n<table><tbody>{rows.map(draw)}</tbody></table></div>")).toMatchObject({ code: "table", place: 2 })
    expect(refusal("<form><table></table></form>")).toMatchObject({ code: "table" })
    expect(refusal('export default function Part() {\n  return (\n    <section className="p-4">\n      <h2>Half a section</h2>')).toMatchObject({ code: "syntax" })
    expect(readReactContentList("export default () => <div> </div>")).toEqual({ ok: false, refused: { code: "empty" } })
    const list = read("<section><h2>Write us</h2><form onSubmit={send}>{fields.map(draw)}</form><video src={film} /></section>")
    expect(list).toMatchObject({ hasForm: true, leftOut: [{ code: "form", detail: "form" }, { code: "unresolved", detail: "video" }] })
  })
})

describe("a paste that could harm", () => {
  it("runs nothing of it", () => {
    const file = join(tmpdir(), `formulacms-paste-${process.pid}`)
    const harm = `(() => { require("node:fs").writeFileSync(${JSON.stringify(file)}, "x"); throw new Error("ran") })()`
    expect(words(`import "node:fs"\nconst harm = ${harm}\nexport default () => <p onClick={${harm}}>Hello</p>`)).toEqual(["Hello"])
    expect(refusal(`${harm}\nexport default () => <p>Hello</p>`)).toMatchObject({ code: "unread", place: 1 })
    expect(refusal(`export default () => <p>{${harm}}</p>`)).toMatchObject({ code: "unread", place: 1 })
    expect(existsSync(file)).toBe(false)
  })

  it("stops at its limits before the memory is full, and reads the next paste", () => {
    const nested = (levels: number) => "<div>".repeat(levels - 1) + "<p>Deep</p>" + "</div>".repeat(levels - 1)
    expect(words(nested(depthLimit))).toEqual(["Deep"])
    expect(refusal(nested(depthLimit + 1))).toMatchObject({ code: "unread", name: "#depth" })
    expect(refusal(nested(50_000))).toMatchObject({ code: "unread", name: "#depth" })
    // A generated catalogue: each row has a class of its own.
    const catalogue = (rows: number) => `<ul>${Array.from({ length: rows }, (_, i) => `<li className="item-${i}"><h3>Item</h3><p>Text</p></li>`).join("")}</ul>`
    expect(read(catalogue(300)).groups[0]!.rows).toHaveLength(300)
    expect(refusal(catalogue(3_000))).toMatchObject({ code: "unread", name: "#rows", place: 1 })
    // Few lines that would draw a million texts, or words that double forty times.
    const hundred = `const all = [${Array.from({ length: 100 }, (_, i) => i).join()}]\n`
    expect(refusal(`${hundred}export default () => <p>\n{all.map(a => all.map(b => all.map(c => "x")))}</p>`)).toMatchObject({ code: "unread", name: "#tags", place: 3 })
    const doubled = Array.from({ length: 40 }, (_, i) => `const w${i + 1} = \`\${w${i}}\${w${i}}\``).join("\n")
    expect(2 ** 40).toBeGreaterThan(lettersLimit)
    expect(refusal(`const w0 = "word"\n${doubled}\nexport default () => <p>{w40}</p>`)).toMatchObject({ code: "unread", name: "#tags" })
  })
})
