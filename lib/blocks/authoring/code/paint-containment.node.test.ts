import { compile } from "tailwindcss"
import { describe, expect, it } from "vitest"
import { ownName } from "./paint-containment"

/** The selector that Tailwind makes of a class; `.x` stands for the class itself. */
async function selectorOf(token: string) {
  const css = (await compile("@tailwind utilities;")).build([token]).replace(/^\/\*.*?\*\//, "")
  return css.slice(0, css.indexOf("{")).replaceAll(`.${token.replace(/[^\w-]/g, "\\$&")}`, ".x").replace(/\s+/g, " ").trim()
}

describe("the element a class speaks of", () => {
  it.each([
    ["[&_]", ":is(.x)"],
    ["[&:hover_]", ".x:hover"],
    ["[&_,&_img]", ":is(.x), .x img"],
    ["[&_img,&]", ".x img, :is(.x)"],
    ["[&>]", ".x >"],
    ["[&>_]", ".x >"],
    ["[&_&]", ".x .x"],
    ["[&_&:hover]", ".x .x:hover"],
    ["[&_:is(&)]", ".x :is(.x)"],
    ["[&:has(>img)]", ".x:has( > img)"],
    ["[&:is(_img)]", ".x:is(img)"],
    ["[&[data-x='_img']]", ".x[data-x=' img']"],
    ["[&\\_img]", ":is(.x)_img"],
  ])("%s: the element itself", async (condition, selector) => {
    expect(ownName(`${condition}:fixed`)).toBe("fixed")
    expect(await selectorOf(`${condition}:fixed`)).toBe(selector)
  })

  it.each([
    ["[&_img]", ".x img"],
    ["[&__img]", ".x img"],
    ["[&_img_]", ".x img"],
    ["[&_span]", ".x span"],
    ["[&>svg]", ".x > svg"],
    ["[&_>_*]", ".x > *"],
    ["[&+p]", ".x + p"],
    ["[&~.a]", ".x ~ .a"],
    ["[&_#a]", ".x #a"],
    ["[&_[data-x]]", ".x [data-x]"],
    ["[&_:hover]", ".x :hover"],
    ["[&:hover_&_img]", ".x:hover .x img"],
    ["[&_h2,&_h3]", ".x h2, .x h3"],
    ["[&::before]", ".x::before"],
    ["*", ":is(.x > *)"],
    ["**", ":is(.x *)"],
  ])("%s: something else", async (condition, selector) => {
    expect(ownName(`${condition}:fixed`)).toBeUndefined()
    expect(await selectorOf(`${condition}:fixed`)).toBe(selector)
  })
})
