import { describe, expect, it } from "vitest"
import { compileStylesheet, stylesheetText } from "@/test-utils/stylesheets"

// `width` and `height` do nothing on an inline span, and its block child would
// break the text line. A pasted svg is a replaced element: it has its size.
describe.each([
  "app/globals.css",
  "app/site.css",
])("a pasted icon in a text line, in %s", (path) => {
  it("is an inline block for every form of the class inline, and nothing else changes", async () => {
    const names = ["inline", "inline!", "md:inline", "max-lg:inline", "dark:inline", "lg:block"]
    const root = await compileStylesheet(`${stylesheetText(path)}\n@source inline("${names.join(" ")}");`)
    const shown: Record<string, string[]> = {}
    root.walkDecls("display", (decl) => {
      const selector = (decl.parent as { selector?: string }).selector?.replaceAll("\\", "") ?? ""
      const name = names.find((one) => selector === `.${one}` || selector.startsWith(`.${one}:`))
      if (name) (shown[name] ??= []).push(`${selector.includes(':where([data-icon-place="pasted"])') ? "pasted" : "any"} ${decl.value}`)
    })
    // The later rule wins: both have the weight of one class, as lg:block has.
    for (const name of names.slice(0, -1)) expect(shown[name], name).toEqual(["any inline", "pasted inline-block"])
    expect(shown["lg:block"]).toEqual(["any block"])
  }, 60_000)

  it("stands at the height of the pasted svg, and a class of the paste still wins", async () => {
    const root = await compileStylesheet(`${stylesheetText(path)}\n@source inline("align-top");`)
    const found: Record<string, string> = {}
    root.walkDecls("vertical-align", (decl) => {
      const { selectors, parent: layer } = decl.parent as { selectors?: string[]; parent?: { name?: string; params?: string } }
      for (const selector of selectors ?? [])
        if (["svg", '[data-icon-place="pasted"]', ".align-top"].includes(selector)) found[selector] = `${layer?.name} ${layer?.params}: ${decl.value}`
    })
    // Tailwind's own reset gives an svg `middle`; the layer utilities comes after base.
    expect(found).toEqual({
      svg: "layer base: middle",
      '[data-icon-place="pasted"]': "layer base: middle",
      ".align-top": "layer utilities: top",
    })
  }, 60_000)
})
