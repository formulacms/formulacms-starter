import { readFileSync } from "node:fs"
import { describe, expect, test } from "vitest"
import { backgroundPlaces, defineBackground, drawBackground, eraseBackground } from "./background-picture"
import { isPlainArbitraryClass } from "../authoring/plain-class"
import { enumerateTweakLocations } from "./tweak-loc-core.cjs"
import { tweakTargetsForSource } from "@/app/(sim)/block-sim/[type]/tweak-target"

const file = "site/blocks/lake-banner/renderer.tsx"
// A free marketing banner, as From code writes it.
const banner = (tag: string, inside = "") => `import type { LakeBannerBlock } from "./block"
import { lakeBannerDef } from "./block"
import type { BlockRenderContext } from "@/lib/blocks/links"
import { bindBlockFields, Buttons, RichText } from "@/components/block-kit"

/* The words of the site owner stay. */
export function LakeBanner({ block, ctx }: { block: LakeBannerBlock; ctx: BlockRenderContext }) {
  const fields = bindBlockFields(lakeBannerDef, block)
  return (
    ${tag}
      <div className="mx-auto w-screen max-w-7xl px-4 py-16 sm:px-6 sm:py-24 lg:px-8 lg:py-32">${inside}
        <RichText fields={fields} fieldPath="primary.heading" className="text-4xl font-bold" ctx={ctx} />
        <Buttons fields={fields} fieldPath="items" className="mt-4 flex gap-4" ctx={ctx} />
      </div>
    </section>
  )
}
`
const section = `<section className="bg-white lg:grid lg:h-screen lg:place-content-center dark:bg-gray-900">`
const can = (source: string, css = {}) => backgroundPlaces(source, file, css).flatMap((place, i) => place === "can" ? [enumerateTweakLocations(source, file)[i]!.tag] : [])

/** A card in a section with this class. */
const inCard = (token: string) => banner(`<section className="p-4 ${token}">`, `<article className="p-4"><p>New</p></article>`)

describe("a background picture in the renderer", () => {
  test("a section gets one picture behind its words, and every other byte stays", () => {
    const source = banner(section)
    const drawn = drawBackground(source, file, 0, "50")!
    expect(drawn).toBe(source
      .replace("Buttons, RichText }", "Buttons, RichText, KitImage }")
      .replace(section, `<section className="bg-white lg:grid lg:h-screen lg:place-content-center dark:bg-gray-900 relative isolate">
      <KitImage
        fields={fields}
        fieldPath="primary.background"
        className="absolute inset-0 -z-10 size-full rounded-[inherit] object-cover opacity-50"
        frame="cover"
        sizes="100vw"
        ctx={ctx}
      />`))
    // The strength comes from the browser and goes into the file: only one of the menu.
    expect(drawBackground(source, file, 0, `50" onLoad="`)).toBeUndefined()
    // One for each block: the menu does not offer a second one.
    expect(backgroundPlaces(drawn, file).slice(0, 3)).toEqual(["holder", "picture", undefined])
  })

  test("the picture follows the corners of its part, also after a change of them, and a place of its own stays", () => {
    const drawn = drawBackground(banner(`<section className="absolute rounded-xl md:rounded-3xl p-4">`), file, 0)!
    expect(drawn).toContain(`"absolute rounded-xl md:rounded-3xl p-4 isolate"`)
    const [classes] = /absolute inset-0[^"]*/.exec(drawn)!
    // No corner of its own, so the corners that the owner gives the part later are its corners too.
    expect(classes!.split(" ").filter((token) => token.includes("rounded"))).toEqual(["rounded-[inherit]"])
    expect(classes!.split(" ").filter((token) => !isPlainArbitraryClass(token))).toEqual([])
  })

  test("the Hero of FormulaCMS after Duplicate takes it on the part that is seen", () => {
    const source = readFileSync("components/blocks/hero.tsx", "utf8")
    const at = enumerateTweakLocations(source, "components/blocks/hero.tsx").findIndex(({ className }) => className.kind === "literal" && className.literal.value.includes("bg-surface @min"))
    expect(backgroundPlaces(source, "components/blocks/hero.tsx")[at]).toBe("can")
    const drawn = drawBackground(source, "components/blocks/hero.tsx", at)!
    expect(drawn).toContain(`fieldPath="primary.image"`)
    expect(drawn.match(/<KitImage/g)).toHaveLength(2)
    expect(drawn.match(/import \{[^}]*KitImage/g)).toHaveLength(1)
  })

  test.each([
    ["a badge in the corner would jump to another place", banner(section, `<span className="absolute top-2 right-2">New</span>`), []],
    ["it hangs on the part itself, which has a place", banner(section, `<span className="absolute top-2 right-2">New</span>`).replace("mx-auto", "relative mx-auto"), ["section", "div"]],
    ["the first of its children looks different", banner(section, `<p className="first:mt-0">New</p>`), ["section"]],
    ["it draws lines between its children", banner(`<section className="grid divide-y">`), ["div"]],
    ["it stays on the screen at one size only", banner(`<section className="lg:sticky lg:top-0">`), ["div"]],
    ["a row of a list", banner(section, `{block.items.map((item) => <div key={item.id} className="p-4"><p>New</p></div>)}`), ["section", "div"]],
    ["a card that is a link", banner(section, `<a href="/tour" className="block"><div className="p-4"><p>New</p></div></a>`), ["section", "div"]],
    ["a class of the section hides every picture in it", inCard("[&_img]:hidden"), []],
    ["the same for every tag in it", inCard("md:**:rounded-lg"), []],
    ["a class of the section is about its words", inCard("[&_p]:mt-2"), ["div", "article"]],
    ["a class of the section is about its own pictures only", inCard("[&>img]:hidden"), ["div", "article"]],
  ])("where the menu offers it: %s", (_, source, tags) => expect(can(source)).toEqual(tags))

  test("a picture that the site owner drew for a field with this name stays an ordinary picture", () => {
    const source = banner(section, `<div><KitImage fields={fields} fieldPath="primary.background" className="h-64 w-full rounded-xl" ctx={ctx} /></div>`).replace("RichText }", "RichText, KitImage }")
    expect(backgroundPlaces(source, file).filter(Boolean)).toEqual([])
    expect(eraseBackground(source, file)).toBe(source)
    expect(tweakTargetsForSource(source, file).find(({ tag }) => tag === "KitImage")?.background).toBeUndefined()
  })

  test("a block with CSS of its own, or with a pasted photo behind a part, offers none", () => {
    expect(can(banner(section), { css: ".mx-auto { position: absolute }" })).toEqual([])
    expect(can(banner(section), { css: "/* .empty */\n" })).toEqual(["section", "div"])
    // The section has no class yet: Save gives it its first one.
    expect(can(banner("<section>"), { css: "section[class] > img { display: none }" })).toEqual(["div"])
    expect(can(banner("<section>"), { css: "section[id] > img { display: none }" })).toEqual(["section", "div"])
    expect(can(banner(section, `<div className="relative isolate"><KitImage fields={fields} fieldPath="primary.photo" className="absolute inset-0 -z-10 size-full" ctx={ctx} /></div>`).replace("RichText }", "RichText, KitImage }"))).toEqual([])
  })
})

describe("its field in the definition", () => {
  test("the Hero after Duplicate keeps its own picture field and what the site owner wrote", () => {
    const source = readFileSync("convex/lib/blocks/hero.ts", "utf8")
    const next = defineBackground(source)!
    let rest = next
    for (const added of [
      `,\n  background: image().optional()`,
      `,\n    "primary.background": { en: "Background picture", fr: "Image d’arrière-plan" }`,
      `,\n  background: { url: "/block-placeholders/placeholder.png", width: 1200, height: 800, alt: "" }`,
    ]) {
      expect(rest.split(added)).toHaveLength(2)
      rest = rest.replace(added, "")
    }
    expect(rest).toBe(source)
    // The name is taken now.
    expect(defineBackground(next)).toBeUndefined()
  })

  test("a definition that is put together elsewhere is left alone", () => {
    const source = readFileSync("convex/lib/blocks/hero.ts", "utf8")
    expect(defineBackground(source.replace("const primary = group({", "const primary = makeFields({"))).toBeUndefined()
  })
})

test("the picture that a Save adds takes no number, so unsaved changes and the first classes of the other tags stay with them", () => {
  const source = banner(section)
  const before = tweakTargetsForSource(source, file)
  const after = tweakTargetsForSource(drawBackground(source, file, 0)!, file, source)
  expect(after.filter(({ background }) => background !== "picture").map(({ tag, sourcePath }) => [tag, sourcePath])).toEqual(before.map(({ tag, sourcePath }) => [tag, sourcePath]))
  expect(after.find(({ background }) => background === "picture")).toMatchObject({ tag: "KitImage", sourcePath: "background" })
  expect(after.find(({ tag }) => tag === "RichText")).toMatchObject({ originalSourceClassTokens: ["text-4xl", "font-bold"] })
})
