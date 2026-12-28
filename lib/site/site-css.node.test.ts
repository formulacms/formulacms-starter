import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { readSimulatorTypography, readSiteColours } from "@/app/(sim)/block-sim/[type]/read-typography"
import { isComparisonSnapshotStale } from "@/app/(sim)/block-sim/[type]/snapshot-freshness"
import { siteColoursOf } from "@/lib/blocks/authoring/code/dark-version"
import { siteSpacingRemStep } from "@/lib/blocks/authoring/persist"
import { syncRegistration } from "@/lib/blocks/authoring/registration"
import { undefinedRendererNames } from "@/lib/blocks/authoring/style-values"
import { readSpacingScreenSizes } from "@/lib/blocks/visual-tweak/spacing-theme"
import { evaluateTokenContrast } from "@/scripts/check-public-token-contrast"
import { renderSiteStyles, siteCss, siteLookFiles } from "./generated-outputs"

// Release 0.5.8, unit A: a site owner writes values in site/styles. The Block editor and the checks
// of a new block use the values that the browser gets.
const GLOBALS = readFileSync("app/globals.css", "utf8")
const TOKENS = readFileSync("lib/site/templates/styles/tokens.css", "utf8")
const installed = createRequire(resolve("package.json"))
const { compile } = createRequire(installed.resolve("@tailwindcss/postcss"))("@tailwindcss/node") as {
  compile: (css: string, options: { base: string; onDependency: () => void }) => Promise<{ build: (names: string[]) => string }>
}

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "site-css-"))
  for (const folder of [".formulacms", "app"]) mkdirSync(join(root, folder))
  writeFileSync(join(root, ".formulacms/place.json"), JSON.stringify({ format: 1, place: "child" }))
  for (const file of ["package.json", "app/globals.css", "app/site.css"]) cpSync(file, join(root, file))
  symlinkSync(resolve("node_modules"), join(root, "node_modules"), "dir")
  vi.spyOn(process, "cwd").mockReturnValue(root)
})
afterEach(() => { vi.restoreAllMocks(); rmSync(root, { recursive: true, force: true }) })

/** The site with these style files, after `pnpm blocks:sync`. */
function site(files: Record<string, string>) {
  mkdirSync(join(root, "site/styles"), { recursive: true })
  for (const [name, css] of Object.entries(files)) writeFileSync(join(root, "site/styles", name), css)
  writeFileSync(join(root, "app/site-styles.generated.css"), renderSiteStyles(root))
}
/** What Tailwind makes of these classes for the site, without the space between the parts. */
async function built(...names: string[]) {
  const css = await compile(readFileSync(join(root, "app/site.css"), "utf8"), { base: join(root, "app"), onDependency() {} })
  return css.build(names).replace(/\s+/g, " ")
}
const names = async () => (await readSiteColours()).flatMap(({ name, second }) => second ? [] : [name])

test("a site without site/styles gives the text of app/globals.css, letter for letter", () => {
  expect(siteCss(root)).toBe(GLOBALS)
  writeFileSync(join(root, "app/site-styles.generated.css"), renderSiteStyles(root))
  expect(siteCss(root)).toBe(GLOBALS)
})

test("the first copy of the values changes no colour, no name and no contrast", async () => {
  const [colours, contrast] = [await readSiteColours(), evaluateTokenContrast(GLOBALS)]
  site({ "tokens.css": TOKENS })
  // The colours of the side bar of shadcn are the site's own too, and no menu offers them for a block.
  const now = await readSiteColours()
  expect(now.filter(({ name }) => !/^sidebar\b/.test(name))).toEqual(colours)
  expect(now.filter(({ name, second }) => /^sidebar\b/.test(name) && !second)).toEqual([])
  expect(evaluateTokenContrast(siteCss(root))).toEqual(contrast)
})

test("a new background, brand and corner go over the values of formulacms, in light and in dark", () => {
  site({ "tokens.css": `[data-public-ui] { --background: #F5F3EF; --brand: #aa2200; --radius: 0; }
    .dark [data-public-ui], [data-public-ui].dark, [data-public-ui] .dark { --background: #111111; --brand: #ffbb99; }` })
  const { light, dark, inner } = siteColoursOf(siteCss(root))
  expect(["--background", "--brand", "--radius", "--primary"].map((name) => light.get(name))).toEqual(["#F5F3EF", "#aa2200", "0", "var(--brand)"])
  expect(["--background", "--brand", "--radius", "--primary"].map((name) => dark.get(name))).toEqual(["#111111", "#ffbb99", "0", "var(--brand)"])
  expect(inner.get("--brand")).toBe("#ffbb99")
})

// The owner changes the light part only. The layer of the site stands after every layer of formulacms,
// so the browser shows that value in dark mode too: https://www.w3.org/TR/css-cascade-5/#layer-order
test("a value that the owner gives for light only holds in dark mode too", () => {
  site({ "tokens.css": "[data-public-ui] { --background: #F5F3EF; }" })
  const { light, dark, inner } = siteColoursOf(siteCss(root))
  expect([light.get("--background"), dark.get("--background")]).toEqual(["#F5F3EF", "#F5F3EF"])
  // A part of the page with the class `dark` has its own value of formulacms.
  expect(inner.get("--background")).toBe("oklch(0.145 0 0)")
})

test("the contrast check judges the colours of the owner", () => {
  site({ "tokens.css": "[data-public-ui] { --background: #F5F3EF; --foreground: #E0DDD5; }" })
  const wrong = evaluateTokenContrast(siteCss(root)).filter(({ ratio, min }) => ratio < min).map(({ theme, name }) => `${theme} ${name}`)
  expect(wrong.length).toBeGreaterThan(0)
  expect(evaluateTokenContrast(GLOBALS).filter(({ ratio, min }) => ratio < min)).toEqual([])
})

test("a colour that the owner adds is in the colour list, and Tailwind makes its class", async () => {
  const before = await names()
  site({ "colours.css": "@theme inline { --color-harbour: var(--harbour); }\n[data-public-ui] { --harbour: #123456; }" })
  expect((await names()).filter((name) => !before.includes(name))).toEqual(["harbour"])
  expect((await names()).filter((name) => /admin|sidebar/.test(name))).toEqual([])
  expect(await built("bg-harbour")).toContain(".bg-harbour { background-color: var(--harbour); }")
  expect(undefinedRendererNames('<p className="fill-(--harbour)" />', new Set(), root)).toEqual([])
})

test("a main colour of its own is no second name for the brand colour any more", async () => {
  expect((await readSiteColours()).find(({ name }) => name === "brand")).toHaveProperty("second", true)
  site({ "tokens.css": "[data-public-ui] { --primary: #aa2200; }" })
  expect(await names()).toEqual(expect.arrayContaining(["primary", "brand"]))
})

test("a text size of the owner is the size of the class, the size in the editor, and a known name", async () => {
  expect((await readSimulatorTypography()).display?.["font-size"]).toBe("clamp(2.25rem, 1.7rem + 2.4vw, 3rem)")
  site({ "sizes.css": "@theme inline { --text-display: 9rem; }\n@theme { --text-huge: 8rem; }" })
  expect(await built("text-display")).toContain(".text-display { font-size: 9rem;")
  expect((await readSimulatorTypography()).display).toEqual({ "font-size": "9rem", "line-height": "1.1", "letter-spacing": "-0.02em" })
  expect(undefinedRendererNames('<p className="text-(length:--text-huge)" />', new Set(), root)).toEqual([])
})

test("a value that is only set on the page does not change the size of the class, nor the size in the editor", async () => {
  site({ "sizes.css": "[data-public-ui] { --text-display: 7rem; }" })
  const size = (await readSimulatorTypography()).display?.["font-size"]
  expect(await built("text-display")).toContain(`.text-display { font-size: ${size};`)
})

test("a spacing step and a screen width of the owner count for the classes of a new block", async () => {
  expect([await siteSpacingRemStep(root), (await readSpacingScreenSizes(root)).md]).toEqual([0.25, 48])
  site({ "space.css": "@theme { --spacing: 0.3rem; --breakpoint-md: 50rem; }" })
  expect([await siteSpacingRemStep(root), (await readSpacingScreenSizes(root)).md]).toEqual([0.3, 50])
  expect(await built("md:flex")).toContain("@media (width >= 50rem)")
})

// The files as they are after `pnpm blocks:sync`, then a picture, then what the owner does and the next sync.
test.each([
  ["nothing", () => {}, false],
  ["the fonts change", () => writeFileSync(join(root, "site/fonts.ts"), "// other"), true],
  ["the fonts go away", () => rmSync(join(root, "site/fonts.ts")), true],
  ["a font file in a folder changes", () => writeFileSync(join(root, "site/fonts/lora/bold.woff2"), "other"), true],
  ["a style file changes", () => writeFileSync(join(root, "site/styles/public.css"), "/* other */"), true],
  ["a style file goes away", () => rmSync(join(root, "site/styles/public.css")), true],
] as const)("the saved pictures of a block after the next sync: %s", async (_name, change, old) => {
  const sync = () => syncRegistration([], { root, only: ["siteFonts", "siteStyles"] })
  mkdirSync(join(root, "site/fonts/lora"), { recursive: true })
  mkdirSync(join(root, "lib/site"), { recursive: true })
  for (const file of ["site/fonts.ts", "site/fonts/lora/bold.woff2", "lib/site/fonts.generated.ts"]) writeFileSync(join(root, file), "")
  site({ "public.css": "", "tokens.css": TOKENS })
  await sync()
  const picture = join(root, "picture.webp")
  writeFileSync(picture, "")
  for (const file of siteLookFiles(root)) utimesSync(file, 1000, 1000)
  utimesSync(picture, 2000, 2000)
  change()
  await sync()
  expect(await isComparisonSnapshotStale(siteLookFiles(root), picture)).toBe(old)
})

// Unit C: the shadcn command writes the CSS of a new part in site/shadcn.css, with at-rules that Tailwind refuses in a layer.
// This is what the command wrote for a part with colours, an animation and a utility.
const ADDED = readFileSync("lib/site/templates/shadcn.css", "utf8") + `
@theme inline { --animate-probe: probe 1s linear infinite; --color-probe: var(--probe); }
:root { --probe: #aa2200; --card: #00aa00; --sidebar: #0000aa; }
.dark { --probe: #ffbb99; --card: #005500; --sidebar: #000055; }
@utility probe-line { border-bottom: 1px solid var(--probe); }
@keyframes probe { from { opacity: 0; } to { opacity: 1; } }
`
function siteWithPart(tokens = TOKENS) {
  site({ "../shadcn.css": ADDED, "tokens.css": tokens })
}

test("a part of the shadcn command has its colours and utilities on the site, before the rules of site/styles", async () => {
  siteWithPart()
  const css = await built("bg-probe", "probe-line", "animate-probe", "dark:bg-probe")
  for (const text of [".bg-probe", ".probe-line", ".animate-probe", "@keyframes probe", "--probe: #aa2200", ".dark { --probe: #ffbb99"]) expect(css).toContain(text)
  expect(css.indexOf("--probe: #aa2200")).toBeLessThan(css.indexOf("@layer site-public {"))
  expect(await names()).toContain("probe")
})

// On the public part a value of site/styles wins from what the page takes over from `:root` or `.dark`. On a part with
// the class `dark` both rules stand on one element, and there the rule without a layer wins.
test("the Block editor reads site/shadcn.css with the same result as the built CSS", async () => {
  const owner = "\n[data-public-ui] { --sidebar: #123456; }\n"
  siteWithPart(TOKENS + owner)
  const [editor, page] = [siteColoursOf(siteCss(root)), siteColoursOf(await built("bg-probe"))]
  const pick = ({ light, dark, inner }: typeof editor) => [light, dark, inner].map((at) => ["--probe", "--card", "--sidebar"].map((name) => at.get(name)))
  expect(pick(editor)).toEqual([
    ["#aa2200", "oklch(1 0 0)", "#123456"],
    ["#ffbb99", "oklch(0.205 0 0)", "oklch(0.205 0 0)"],
    ["#ffbb99", "#005500", "#000055"],
  ])
  expect(pick(page)).toEqual(pick(editor))
})
