// @vitest-environment node
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterEach, describe, expect, test } from "vitest"
import { buildBlockStyleFile, colorChroma, undefinedRendererNames } from "./style-values"
import {
  CARDS_GAP_PASTE,
  GRIDWORK_DECLARATIONS,
  GRIDWORK_PASTE,
  GRIDWORK_RENDERER_BODY,
  GRIDWORK_TYPE,
  gridworkSpecJson,
  OFFER_PASTE,
  OFFER_PAIRS,
  OFFER_DECLARATIONS,
  OFFER_RENDERER_BODY,
  TEXT_OVERRIDE_PASTES,
} from "./style-values.testFixtures"
import { scanCss, walkCss } from "@/lib/design-system/css-scan"
import { canonicalizeRendererBody } from "./canonicalize"
import { createBlockRecoverably } from "./create"
import { parseBlockSpecJson, persistBlockSpec } from "./persist"
import { lintRendererSourceText } from "./renderer-source-lint"

const roots: string[] = []
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

describe("B688 pasted Tailwind text sizes", () => {
  const small = "--text-sm: 0.875rem; --text-sm--line-height: calc(1.25 / 0.875);"
  const check = (declarations = small, pasteText = '<p className="text-sm" />', rendererBody = "") =>
    buildBlockStyleFile({ type: "offer-cards", declarations, pasteText, rendererBody })

  test("C1 Offer cards retain all five installed pairs in scoped CSS", async () => {
    const installed = createRequire(join(process.cwd(), "package.json"))
    const themePath = installed.resolve("tailwindcss/theme.css")
    const theme = scanCss(await readFile(themePath, "utf8"))
    const defaults = new Map<string, string>()
    walkCss(theme.nodes, (node) => {
      if (node.kind === "declaration") defaults.set(node.property, node.value.trim())
    })
    const result = check(OFFER_DECLARATIONS, OFFER_PASTE, OFFER_RENDERER_BODY)
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error(result.errors.join("; "))
    const emitted: [string, string][] = []
    walkCss(scanCss(result.css).nodes, (node, ancestors) => {
      if (node.kind !== "declaration") return
      expect(ancestors.some((a) => a.kind === "rule" && a.selector === '[data-block="offer-cards"]')).toBe(true)
      emitted.push([node.property, node.value])
    })
    expect(emitted).toHaveLength(10)
    for (const [size, value, line] of OFFER_PAIRS) {
      for (const [property, expected] of [[`--text-${size}`, value], [`--text-${size}--line-height`, line]]) {
        expect(defaults.get(property)).toBe(expected)
        expect(emitted).toContainEqual([property, expected])
      }
    }
  })

  test.each(['<p class="text-sm" />', '<p className="md:text-sm" />', '<p className={"lg:hover:text-sm"} />'])
    ("C1 complete static pasted class tokens: %s", (paste) => expect(check(small, paste).ok).toBe(true))

  test("C1 insignificant default whitespace is accepted", () => {
    expect(check(small.replace("1.25 / 0.875", "1.25  /  0.875")).ok).toBe(true)
  })

  test.each([
    ["unused size", small, '<p className="text-lg" />'],
    ["swapped size default", small.replace("0.875rem", "1.125rem"), '<p className="text-sm text-lg" />'],
    ["swapped partner", small.replace("calc(1.25 / 0.875)", "calc(1.75 / 1.125)"), '<p className="text-sm text-lg" />'],
    ["lookalike", small, '<p className="not-text-sm text-sm-extra" />'],
    ["arbitrary class", small, '<p className="text-[text-sm]" />'],
    ["prose", small, '<p>Use text-sm</p>'],
    ["unrelated attribute", small, '<p title="text-sm" />'],
    ["renderer alone", small, '<p />'],
    ["dynamic fragment", small, '<p className={`text-sm${suffix}`} />'],
    ["explicit size override", small, '<p className="text-sm" />\n@theme { --text-sm: 0.9rem; }'],
    ["explicit partner override", small, '<p className="text-sm" />\n@theme { --text-sm--line-height: 1.7; }'],
    ["invented colour alongside pairs", `${small} --background: #ffffff;`, '<p className="text-sm" />'],
    ["missing partner", "--text-sm: 0.875rem;", '<p className="text-sm" />'],
  ])("C2 refuses %s", (_label, declarations, paste) => {
    const result = check(declarations, paste, '<p className="text-sm" />')
    expect(result.ok).toBe(false)
  })

  test("C2 pasted property overrides keep literal evidence and other inferred properties", () => {
    expect(check(small.replace("0.875rem", "0.9rem"), '<p className="text-sm" />\n@theme { --text-sm: 0.9rem; }').ok).toBe(true)
    expect(check(small.replace("calc(1.25 / 0.875)", "1.7"), '<p className="text-sm" />\n@theme { --text-sm--line-height: 1.7; }').ok).toBe(true)
  })

  test.each(TEXT_OVERRIDE_PASTES)("C2 %s overrides refuse both inferred defaults", (_label, paste) => {
    const result = check(small, paste, '<p className="text-sm">Offer</p>')
    expect(result.ok).toBe(false)
    if (result.ok) throw new Error("Explicit overrides must block installed defaults")
    expect(result.errors).toEqual(expect.arrayContaining([
      '--text-sm: "0.875rem" is not in the pasted design',
      '--text-sm--line-height: "calc(1.25 / 0.875)" is not in the pasted design',
    ]))
  })

  test.each(TEXT_OVERRIDE_PASTES)("C2 %s overrides retain their literal pair in scoped CSS", (_label, paste) => {
    const result = check("--text-sm: 2rem; --text-sm--line-height: 1.7;", paste)
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error(result.errors.join("; "))
    expect(result.css).toContain('[data-block="offer-cards"] {\n  --text-sm: 2rem;\n  --text-sm--line-height: 1.7;')
  })

  test.each([
    ["size reference", 'style={{ fontSize: "var(--text-sm)" }}', ["--text-sm"]],
    ["partner reference", 'style={{ lineHeight: "var(--text-sm--line-height)" }}', ["--text-sm--line-height"]],
    ["prose mention", 'title="--text-sm"', ["--text-sm"]],
    ["comment mention", 'data-note={/* --text-sm--line-height */ ""}', ["--text-sm--line-height"]],
    ["prefixed lookalikes", 'title="x--text-sm x--text-sm--line-height"', []],
    ["suffixed lookalikes", 'title="--text-sm-extra --text-sm--line-height-extra"', []],
  ])("C2 %s disables only the exact property's inferred default", (_label, mention, refused) => {
    const result = check(small, `<p className="text-sm" ${mention}>Offer</p>`)
    if (refused.length === 0) {
      expect(result.ok).toBe(true)
    } else {
      expect(result.ok).toBe(false)
      if (result.ok) throw new Error("Mentioned properties must require literal evidence")
      expect(result.errors).toEqual(refused.map((name) =>
        `${name}: "${name === "--text-sm" ? "0.875rem" : "calc(1.25 / 0.875)"}" is not in the pasted design`
      ))
    }
  })

  test("C2 missing installed theme grants no inferred evidence", async () => {
    const root = await mkdtemp(join(tmpdir(), "b688-no-theme-"))
    roots.push(root)
    await mkdir(join(root, "app"))
    await writeFile(join(root, "app/globals.css"), "")
    expect(buildBlockStyleFile({ type: "offer-cards", declarations: small, pasteText: '<p class="text-sm" />', rendererBody: "", root }).ok).toBe(false)
  })

  test("C3 arbitrary pasted size retains its literal path", () => {
    const result = check("--title-size: 15px;", '<p className="text-[15px]" />', '<p className="text-(length:--title-size)" />')
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.css).toContain("--title-size: 15px;")
  })
})

describe("B713 own-named pasted Tailwind text sizes", () => {
  const pairs = [
    ["--offers-label-size", "0.875rem"],
    ["--offers-title-size", "2.25rem"],
    ["--offers-intro-size", "1.125rem"],
    ["--offers-card-title-size", "1.25rem"],
  ] as const
  const rendererBody = `<section>${pairs.map(([name]) => `<p className="text-(length:${name})">Offer</p>`).join("")}</section>`
  const check = (declarations: string, pasteText = OFFER_PASTE, body = '<p className="text-(length:--offers-label-size)">Offer</p>') =>
    buildBlockStyleFile({ type: "offer-cards", declarations, pasteText, rendererBody: body })

  test("C1 Offer cards retain own-named defaults of all four used text classes", () => {
    const result = check(pairs.map(([name, value]) => `${name}: ${value};`).join("\n"), OFFER_PASTE, rendererBody)
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error(result.errors.join("; "))
    for (const [name, value] of pairs) expect(result.css).toContain(`${name}: ${value};`)
    expect(result.dropped).toEqual([])
  })

  test("C2 an own-named default of an unused text class is refused", () => {
    expect(check("--offers-label-size: 1.5rem;", '<p className="text-sm text-4xl text-lg text-xl" />')).toEqual({
      ok: false,
      errors: ['--offers-label-size: "1.5rem" is not in the pasted design'],
    })
  })

  test("C3 an own-named invented size is refused", () => {
    expect(check("--offers-label-size: 0.9rem;")).toEqual({
      ok: false,
      errors: ['--offers-label-size: "0.9rem" is not in the pasted design'],
    })
  })

  test.each(TEXT_OVERRIDE_PASTES)("C4 %s mentions block own-named default inference", (_label, paste) => {
    expect(check("--offers-label-size: 0.875rem;", `${OFFER_PASTE}\n${paste}`)).toEqual({
      ok: false,
      errors: ['--offers-label-size: "0.875rem" is not in the pasted design'],
    })
  })
})

const FILES = [
  "lib/blocks/blocks.manifest.json",
  "convex/lib/blocks/index.ts",
  "lib/blocks/builder.ts",
  "components/blocks/block-registry.tsx",
  "components/blocks/block-styles.css",
]
async function makeRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "formulacms-style-values-"))
  roots.push(root)
  await mkdir(join(root, ".formulacms"), { recursive: true })
  await writeFile(join(root, ".formulacms/place.json"), JSON.stringify({ format: 1, place: "mother" }))
  for (const file of FILES) {
    await mkdir(dirname(join(root, file)), { recursive: true })
    await writeFile(join(root, file), await readFile(join(process.cwd(), file)))
  }
  return root
}

const build = (declarations: string, rendererBody = "", pasteText = GRIDWORK_PASTE) =>
  buildBlockStyleFile({ type: GRIDWORK_TYPE, declarations, rendererBody, pasteText })
const errorsOf = (declarations: string, rendererBody = "", pasteText = GRIDWORK_PASTE) => {
  const result = build(declarations, rendererBody, pasteText)
  expect(result.ok).toBe(false)
  return result.ok ? [] : result.errors.join("\n")
}

describe("buildBlockStyleFile: the Gridwork Services design", () => {
  test("B596 writes the 6xl wrapper and 2xl copy at the matching site widths", async () => {
    const globals = await readFile(join(process.cwd(), "app/globals.css"), "utf8")
    const body = '<div className="max-w-(--wrap-width)"><p className="max-w-(--copy-width)">Short copy</p></div>'
    const result = build("--wrap-width: 72rem; --copy-width: 42rem;", body, OFFER_PASTE)
    if (!result.ok) throw new Error(result.errors.join("; "))
    for (const [name, token] of [["wrap", "content"], ["copy", "prose-content"]]) {
      const value = globals.match(new RegExp(`--container-${token}: ([\\d.]+rem);`))?.[1]
      expect(value).toBeDefined()
      expect(result.css).toContain(`--${name}-width: ${value};`)
    }
    expect(result.css).not.toContain("--copy-width: 72rem;")
  })

  test("case 1: the pasted design gives a file that sets its colours and text sizes", () => {
    const result = build(GRIDWORK_DECLARATIONS, GRIDWORK_RENDERER_BODY)
    expect(result).toMatchObject({ ok: true, dropped: [] })
    const css = result.ok ? result.css : ""
    expect(css).toContain(`[data-block="gridwork-services"] {\n  --background: #f3f2f2;\n  --foreground: #201e1d;`)
    for (const line of [
      "--muted-foreground: #5f5c5a;", "--border: #9d9b99;", "--services-accent: #ec3013;",
      "--text-xs: 0.75rem;", "--text-xs--line-height: 1.65;", "--text-lg: 1.125rem;", "--text-2xl: 1.5rem;",
      "--text-2xl--line-height: 1.02;", "--text-base: 1rem;",
      "--title-size: clamp(2rem, 4.5vw, 3.5rem);", "--title-line-height: 1.02;",
    ]) expect(css).toContain(`  ${line}\n`)
    expect(css).not.toMatch(/!important|--primary|--ring/)
  })

  test("case 4: dark hands each site name back to the site; a coloured accent gets no dark rule", () => {
    const result = build(GRIDWORK_DECLARATIONS, GRIDWORK_RENDERER_BODY)
    const css = result.ok ? result.css : ""
    expect(css).toContain(
      `.dark [data-block="gridwork-services"] {\n  --background: inherit;\n  --foreground: inherit;\n  --muted-foreground: inherit;\n  --border: inherit;\n}\n`
    )
    expect(css.split(".dark")[1]).not.toMatch(/services-accent|text-|title-/)
  })

  test("case 4: a neutral block-own colour follows the site's dark token by its use", () => {
    const body = `<section className="bg-(--panel)"><p className="text-(--note) border-(--edge) text-(--hot)" /></section>`
    const paste = "panel #f3f2f2; note #5f5c5a; edge #9d9b99; hot #ec3013"
    const result = build("--panel: #f3f2f2;\n--note: #5f5c5a;\n--edge: #9d9b99;\n--hot: #ec3013;", body, paste)
    const css = result.ok ? result.css : ""
    expect(css).toContain(`.dark [data-block="gridwork-services"] {\n  --panel: var(--card);\n  --note: var(--muted-foreground);\n  --edge: var(--border);\n}`)
    expect(css.split(".dark")[1]).not.toContain("--hot")
  })

  test("case 3: a site colour used in the code with no value keeps the site's value", () => {
    const result = build("--foreground: #201e1d;", `<section className="text-brand bg-primary text-foreground" />`)
    const css = result.ok ? result.css : ""
    expect(css).toContain("--foreground: #201e1d;")
    expect(css).not.toMatch(/--brand|--primary/)
  })

  test("a block-own value the renderer never reads is dropped and listed", () => {
    const result = build("--foreground: #201e1d;\n--services-accent: #ec3013;\n--text-lg: 1.125rem;\n--text-lg--line-height: 1.65;", `<p className="text-foreground" />`)
    expect(result).toMatchObject({ ok: true, dropped: ["--services-accent"] })
    const css = result.ok ? result.css : ""
    expect(css).not.toContain("--services-accent")
    expect(css).toContain("--text-lg: 1.125rem;")
  })

  test.each(["", "  \n ", "/* nothing yet */"])("case 5: empty values %j give today's empty file", (text) => {
    expect(build(text, `<section className="bg-background text-foreground" />`)).toEqual({ ok: true, css: "", dropped: [] })
  })

  test("case 5: a renderer that reads names with no values is refused before any write", () => {
    expect(errorsOf("", GRIDWORK_RENDERER_BODY)).toContain(
      "text-(--services-accent) uses --services-accent but the block's style values do not set it"
    )
  })

  test("case 6: a design whose colours are palette classes gets a legal answer with site names and no values", () => {
    const renderer = `<section className="bg-background text-foreground"><button className="bg-primary text-primary-foreground" /></section>`
    const paste = `<button class="bg-indigo-600 text-white">Start</button>`
    expect(build("", renderer, paste)).toEqual({ ok: true, css: "", dropped: [] })
  })

  test("the renderer keeps the code's exact Tailwind forms through the canonicalizer and lint", () => {
    expect(canonicalizeRendererBody(GRIDWORK_RENDERER_BODY).body).toBe(GRIDWORK_RENDERER_BODY)
    expect(lintRendererSourceText(GRIDWORK_RENDERER_BODY).failures).toEqual([])
    expect(lintRendererSourceText(`<h2 className="text-5xl text-(length:--title-size)" />`).failures).toEqual([])
  })
})

describe("buildBlockStyleFile: dark mode keeps the pairs the design wrote", () => {
  const darkPart = (result: ReturnType<typeof build>) => (result.ok ? (result.css.split(".dark")[1] ?? "") : "")
  const shell = (inner: string) => `<section className="bg-background text-foreground">${inner}</section>`

  test("case 1: the walk paste's red button keeps its white text in dark (Sol 1)", () => {
    const body = shell(`<a className="bg-(--btn) text-(--label)">Go</a>`)
    const result = build("--background: #f3f2f2;\n--foreground: #201e1d;\n--btn: #ec3013;\n--label: #fff;", body)
    expect(result.ok).toBe(true)
    const css = result.ok ? result.css : ""
    expect(css).toContain("  --btn: #ec3013;\n  --label: #fff;\n")
    expect(darkPart(result)).toContain("--background: inherit;")
    expect(darkPart(result)).not.toMatch(/--btn|--label/)
  })

  test.each([
    ["`color: white` on a red button, written as text-primary-foreground", "--btn: #c92409;", `<a className="bg-(--btn) text-primary-foreground">Go</a>`, "color: white; background: #c92409", "--btn"],
    ["a pasted text-foreground on a pink band", "--band: #fbd0c8;", `<div className="bg-(--band)"><p className="text-foreground" /></div>`, `<div style="background: #fbd0c8"><p class="text-foreground"></p></div>`, "--band"],
    ["a site text name inside an inner tinted tag", "--tag-bg: #fdeae6;\n--tag-text: #a01c07;", `<span className="bg-(--tag-bg) text-(--tag-text)"><b className="text-foreground" /></span>`, "background: #fdeae6; color: #a01c07; text-foreground", "--tag-bg"],
  ])("case 1b: %s is accepted and follows the site in dark (S15, best effort)", (_name, decls, inner, paste, surface) => {
    const body = shell(inner)
    const result = build(decls, body, paste)
    expect(result.ok).toBe(true)
    expect(darkPart(result)).not.toContain(surface)
    expect(lintRendererSourceText(body).failures).toEqual([])
  })

  test("finding 1: `color: white` on a red button: --label: #fff is refused, the site name is accepted", () => {
    const paste = "background: #c92409; color: white"
    const own = shell(`<a className="bg-(--btn) text-(--label)">Go</a>`)
    expect(errorsOf("--btn: #c92409;\n--label: #fff;", own, paste)).toContain(`--label: "#fff" is not in the pasted design`)
    expect(build("--btn: #c92409;", shell(`<a className="bg-(--btn) text-primary-foreground">Go</a>`), paste).ok).toBe(true)
  })

  test("case 2: an inner tinted tag with red text keeps both in dark; the outer element keeps today's mapping", () => {
    const decls = "--background: #f3f2f2;\n--tag-bg: #fdeae6;\n--tag-text: #a01c07;"
    const inner = build(decls, shell(`<span className="bg-(--tag-bg) text-(--tag-text)" />`))
    expect(inner.ok).toBe(true)
    expect(darkPart(inner)).not.toMatch(/--tag-bg|--tag-text/)
    const outer = build(decls, `<span className="bg-(--tag-bg) text-(--tag-text)" />`)
    expect(darkPart(outer)).toContain("--tag-bg: var(--card);")
  })

  test("one name serves one role and one surface: a shared name has no right dark rule, so it is refused", () => {
    const both = shell(`<p className="bg-(--x) text-(--x)" />`)
    expect(errorsOf("--x: #f3f2f2;", both)).toContain("use one name per role: --x is both a background and a text colour")
    const shared = shell(`<a className="bg-(--btn) text-(--label)" /><p className="text-(--label)" />`)
    expect(errorsOf("--btn: #ec3013;\n--label: #fff;", shared)).toContain("use one name per surface: --label")
  })

  test("a dark-mode refusal always has a legal answer: a second name with the same pasted value", () => {
    const bothFixed = shell(`<p className="bg-(--x) text-(--y)" />`)
    expect(build("--x: #f3f2f2;\n--y: #f3f2f2;", bothFixed).ok).toBe(true)
    const sharedFixed = shell(`<a className="bg-(--btn) text-(--label)" /><p className="text-(--note-label)" />`)
    expect(build("--btn: #ec3013;\n--label: #fff;\n--note-label: #fff;", sharedFixed).ok).toBe(true)
  })
})

describe("buildBlockStyleFile: refusals (damaged or hostile input)", () => {
  test.each([
    ["a value not in the paste", "--foreground: #123456;", /#123456" is not in the pasted design/],
    ["an editor name", "--primary: #ec3013;", /--primary is used by the editor/],
    ["--ring", "--ring: #ec3013;", /--ring is used by the editor/],
    ["var()", "--foreground: var(--muted);", /var\(\)/],
    ["url()", "--foreground: url(x.png);", /url\(\)/],
    ["a selector", ".kicker { --foreground: #201e1d; }", /only `--name: value;` lines/],
    ["!important", "--foreground: #201e1d !important;", /!important/],
    ["a site setting that is not a colour name", "--radius: 0.5rem;", /belongs to the site or to Tailwind/],
    ["a site type role", "--text-display: 1rem;", /belongs to the site or to Tailwind/],
    ["a Tailwind namespace", "--spacing: 1rem;", /belongs to the site or to Tailwind/],
    ["a colour name set to a length", "--foreground: 1rem;", /not a colour, a length/],
    ["a size set to a colour", "--text-lg: #201e1d;", /not a colour, a length/],
    ["a repeated name", "--text-lg: 1.125rem;\n--text-lg: 1.125rem;", /--text-lg is set twice/],
  ])("%s", (_name, declarations, expected) => {
    expect(errorsOf(declarations)).toMatch(expected)
  })

  test("a length must sit on token edges: 2rem is not found inside 12rem, 12px not inside -12px", () => {
    expect(errorsOf("--gap-size: 2rem;", "", "padding: 12rem;")).toMatch(/not in the pasted design/)
    expect(build("--gap-size: 2rem;", "", "padding: 12rem; font-size: 2rem;").ok).toBe(true)
    // B-minus (Sol 2): the minus sign belongs to the pasted number; a value that starts with one still matches.
    expect(errorsOf("--title-size: 12px;", "", "margin-left: -12px;")).toMatch(/not in the pasted design/)
    expect(build("--shift: -12px;", "", "margin-left: -12px;").ok).toBe(true)
    // Bare numbers are matched anywhere (supported-limits.md): `7` from `text-base/7` passes, `2` from `grid-cols-2` does not.
    expect(build("--title-line-height: 7;", "", "text-base/7").ok).toBe(true)
    expect(errorsOf("--title-line-height: 2;", "", "grid-cols-2")).toMatch(/not in the pasted design/)
  })

  test("a --text-<size> value needs its line-height partner (Sol 3)", () => {
    const without = GRIDWORK_DECLARATIONS.replace("--text-xs--line-height: 1.65;\n", "")
    expect(without).not.toBe(GRIDWORK_DECLARATIONS)
    expect(errorsOf(without, GRIDWORK_RENDERER_BODY)).toContain(
      "--text-xs needs --text-xs--line-height: set its line height from the design, or, when the design writes none, use a block-own size name text-(length:--x)"
    )
  })

  test("a value matches the paste after whitespace and case are collapsed", () => {
    expect(build("--title-size: clamp(2rem,4.5vw,3.5rem);\n--foreground: #201E1D;", `<h2 className="text-(length:--title-size)" />`).ok).toBe(true)
  })

  test("a renderer class that reads a name nobody defines is refused", () => {
    expect(errorsOf("--foreground: #201e1d;", `<p className="text-(--ghost) md:leading-(--ghost-lh)" />`)).toContain(
      "text-(--ghost) uses --ghost but the block's style values do not set it"
    )
    expect(undefinedRendererNames(`<p className="text-(--x)" />`, new Set(["--x"]))).toEqual([])
    expect(undefinedRendererNames(`<p className="origin-(--foreground)" />`, new Set())).toEqual([])
  })

  test("a block-own colour read as a length (and the reverse) is refused", () => {
    expect(errorsOf("--accent-red: #ec3013;", `<p className="text-(length:--accent-red)" />`)).toMatch(/as a length but/)
    expect(errorsOf("--size-x: 1rem;", `<p className="text-(--size-x)" />`)).toMatch(/as a colour but/)
  })

  test("other utilities take either kind: gradient stops, offsets and a camel-case name is reported", () => {
    expect(build("--stop: #ec3013;\n--gap: 1rem;", `<p className="from-(--stop) via-(--stop) accent-(--stop) ring-offset-(--gap) outline-offset-(--gap)" />`).ok).toBe(true)
    expect(errorsOf("--title-size: 1rem;", `<h2 className="text-(length:--titleSize)" />`)).toContain("uses --titleSize but")
  })

  test("colour kinds: hex, rgb, hsl, oklch and oklab are read; chroma tells neutral from coloured", () => {
    expect(colorChroma("#ec3013")).toBeGreaterThan(0.2)
    expect(colorChroma("#f3f2f2")).toBeLessThan(0.03)
    expect(colorChroma("oklch(0.9 0.01 20)")).toBe(0.01)
    expect(colorChroma("hsl(0, 0%, 50%)")).toBeLessThan(0.01)
    expect(colorChroma("hsl(10 80% 50%)")).toBeGreaterThan(0.1)
    expect(colorChroma("oklab(0.5 0.1 0.1)")).toBeCloseTo(0.1414, 3)
    expect(colorChroma("rgb(236, 48, 19)")).toBeGreaterThan(0.2)
  })
})

describe("the writer takes the built content", () => {
  test("case 1: persistBlockSpec writes the built custom.css instead of the empty file", async () => {
    const root = await makeRoot()
    const built = build(GRIDWORK_DECLARATIONS, GRIDWORK_RENDERER_BODY)
    if (!built.ok) throw new Error(built.errors.join("; "))
    const spec = parseBlockSpecJson(JSON.stringify(gridworkSpecJson()))
    const result = await persistBlockSpec(spec, { root, rendererBody: GRIDWORK_RENDERER_BODY, styleSource: built.css })
    expect(result.files).toContain("components/blocks/gridwork-services.custom.css")
    expect(await readFile(join(root, "components/blocks/gridwork-services.custom.css"), "utf8")).toBe(built.css)
    expect(await readFile(join(root, "components/blocks/gridwork-services.tsx"), "utf8")).toContain("text-(length:--title-size) leading-(--title-line-height)")
    expect(await readFile(join(root, "components/blocks/block-styles.css"), "utf8")).toContain(
      '@import "./gridwork-services.custom.css" layer(site-blocks);'
    )
    const descriptor = await readFile(join(root, "convex/lib/blocks/gridworkServices.ts"), "utf8")
    for (const text of ["Four disciplines. One team.", "Strategy & Research", "Growth & Care", "Every engagement is scoped"])
      expect(descriptor).toContain(text)
  })

  test("case 2: a terminal create passes the same styleSource and gets the same file", async () => {
    const root = await makeRoot()
    const built = build(GRIDWORK_DECLARATIONS, GRIDWORK_RENDERER_BODY)
    if (!built.ok) throw new Error(built.errors.join("; "))
    const spec = parseBlockSpecJson(JSON.stringify(gridworkSpecJson()))
    await createBlockRecoverably(spec, { root, rendererBody: GRIDWORK_RENDERER_BODY, styleSource: built.css })
    expect(await readFile(join(root, "components/blocks/gridwork-services.custom.css"), "utf8")).toBe(built.css)
  })

  test("case 5: a block created without values keeps an empty file", async () => {
    const root = await makeRoot()
    await persistBlockSpec(parseBlockSpecJson(JSON.stringify(gridworkSpecJson())), { root })
    expect(await readFile(join(root, "components/blocks/gridwork-services.custom.css"), "utf8")).toBe("")
  })
})


describe("step 4: spacing and layout values", () => {
  test("case 3: container conversion matches the installed Tailwind theme", async () => {
    const installed = createRequire(join(process.cwd(), "package.json"))
    const themePath = installed.resolve("tailwindcss/theme.css")
    const theme = await readFile(themePath, "utf8")
    const containers = [...theme.matchAll(/--container-([\w-]+):\s*([\d.]+rem);/g)]
    expect(containers.length).toBeGreaterThan(10)
    for (const [, suffix, value] of containers) {
      expect(build(`--width: ${value};`, `<div className="max-w-(--width)" />`, `max-w-${suffix}`).ok).toBe(true)
    }
  })
  test("case 5: step 3 output remains unchanged with ordinary spacing classes", () => {
    const result = build("--foreground: #201e1d; --title-size: 2rem;", `<section className="p-8 gap-6 text-foreground"><h2 className="text-(length:--title-size)" /></section>`, "#201e1d 2rem p-8 gap-6")
    expect(result).toEqual({ ok: true, dropped: [], css: `/* Design values for the "gridwork-services" block. The dark rules are made by code. */\n[data-block="gridwork-services"] {\n  --foreground: #201e1d;\n  --title-size: 2rem;\n}\n\n.dark [data-block="gridwork-services"] {\n  --foreground: inherit;\n}\n` })
  })
  test("case 1 and 7: scale classes produce one base rule, never dark or breakpoint rules", () => {
    const body = `<section className="p-(--card-pad) gap-(--cards-gap) lg:gap-(--cards-gap-lg) grid-cols-(--cols-sm) sm:grid-cols-(--cols-2) lg:grid-cols-(--cols-3) max-w-(--wrap-width)" />`
    const declarations = `--card-pad: 2rem; --cards-gap: 1.5rem; --cards-gap-lg: 2rem; --cols-sm: repeat(1, minmax(0, 1fr)); --cols-2: repeat(2, minmax(0, 1fr)); --cols-3: repeat(3, minmax(0, 1fr)); --wrap-width: 72rem;`
    const result = build(declarations, body, CARDS_GAP_PASTE)
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.css).toContain("--wrap-width: 72rem;")
      expect(result.css).toContain("--cols-3: repeat(3, minmax(0, 1fr));")
      expect(result.css.match(/\{/g)).toHaveLength(1)
      expect(result.css).not.toMatch(/@media|@container|\.dark|!important/)
    }
  })
  test("case 2: CSS lengths and tracks in Gridwork are accepted", () => {
    const body = `<section className="p-(--a) gap-(--b) max-w-(--c) grid-cols-(--d)" />`
    expect(build("--a: 3rem; --b: 6rem; --c: 80rem; --d: repeat(4, 1fr);", body, GRIDWORK_PASTE).ok).toBe(true)
  })
  test("case 3: ungrounded values are refused and bracket values are accepted", () => {
    expect(errorsOf("--pad: 2.5rem;", `<section className="p-(--pad)" />`, CARDS_GAP_PASTE)).toContain("not in the pasted design")
    expect(build("--pad: 13px;", `<section className="p-(--pad)" />`, `<div className="p-[13px]" />`).ok).toBe(true)
  })
  test("regression: bracket colour in the paste stays accepted (step 3)", () => {
    expect(build("--accent: #0f766e;", `<section className="text-(--accent)" />`, `<div className="text-[#0f766e]" />`).ok).toBe(true)
  })
  test.each([
    ["grid-cols", "2rem"], ["p", "#fff"], ["p", "1fr 2fr"], ["grid-rows", "#fff"], ["text", "1fr 2fr"],
  ])("case 4: %s refuses wrong kind %s", (utility, value) => {
    expect(errorsOf(`--v: ${value};`, `<section className="${utility}-(${utility === "text" ? "length:" : ""}--v)" />`, value)).toContain("reads --v as a")
  })
  test.each(["1fr 2fr", "repeat(4, 1fr)", "repeat(4, minmax(0, 1fr))"]) ("case 4: track list %s is accepted", value => {
    expect(build(`--v: ${value};`, `<section className="grid-cols-(--v)" />`, value).ok).toBe(true)
  })
  test.each([["p-0.5", "0.125rem", "p"], ["-mt-4", "-1rem", "mt"], ["gap-x-6", "1.5rem", "gap-x"], ["max-w-7xl", "80rem", "max-w"], ["grid-rows-3", "repeat(3, minmax(0, 1fr))", "grid-rows"]])("case 3: converts %s", (cls, value, utility) => {
    expect(build(`--v: ${value};`, `<section className="${utility}-(--v)" />`, `<div class="${cls}" />`).ok).toBe(true)
  })
  test("case a: classes in arrays and nested expressions keep their scale values", () => {
    const paste = `<div className={someCondition ? ["p-8", ["gap-6"].join(" ")].join(" ") : "p-4"} />`
    const body = `<div className="p-(--pad) gap-(--gap)" />`
    expect(build("--pad: 2rem; --gap: 1.5rem;", body, paste).ok).toBe(true)
    expect(errorsOf("--pad: 2.5rem;", body, paste)).toContain("not in the pasted design")
    expect(errorsOf("--pad: 2rem;", `<div className="p-(--pad)" />`, `<div className="p-[p-8]" />`)).toContain("not in the pasted design")
    expect(errorsOf("--pad: 2rem;", `<div className="p-(--pad)" />`, `<div className="[&.p-8]:block" />`)).toContain("not in the pasted design")
    expect(build("--pad: 2rem;", `<div className="p-(--pad)" />`, `<div className="[&:hover]:p-8" />`).ok).toBe(true)
  })
  test("case a: arbitrary variants and payloads do not remove adjacent array classes", () => {
    const body = `<div className="p-(--pad) gap-(--gap)" />`
    for (const paste of [
      `<div className={["p-8", "[&:hover]:gap-6"].join(" ")} />`,
      `<div className={["p-8", "p-[13px]", "gap-6"].join(" ")} />`,
    ]) {
      const result = build("--pad: 2rem; --gap: 1.5rem;", body, paste)
      expect(result.ok).toBe(true)
      if (result.ok) expect(result.css).toContain("--pad: 2rem;\n  --gap: 1.5rem;")
      expect(errorsOf("--pad: 2.5rem;", `<div className="p-(--pad)" />`, paste)).toContain("not in the pasted design")
    }
    expect(build("--pad: 13px;", `<div className="p-(--pad)" />`, `<div className={["p-8", "p-[13px]", "gap-6"].join(" ")} />`).ok).toBe(true)
    expect(errorsOf("--pad: 2rem;", `<div className="p-(--pad)" />`, `<div className={["p-[p-8]", "[&.p-8]:block"].join(" ")} />`)).toContain("not in the pasted design")
  })
  test("case b and d: type hints are checked against the utility's value kind", () => {
    for (const utility of ["border", "text", "bg", "w", "p", "gap", "leading"]) {
      const cls = `${utility}-(length:--v)`
      expect(build("--v: 2px;", `<div className="${cls}" />`, "border: 2px solid black").ok, cls).toBe(true)
      expect(errorsOf("--v: #f00;", `<div className="${cls}" />`, "#f00"), cls).toContain(cls)
    }
    for (const utility of ["text", "bg", "border"]) {
      const cls = `${utility}-(color:--v)`
      expect(build("--v: #f00;", `<div className="${cls}" />`, "#f00").ok, cls).toBe(true)
      expect(errorsOf("--v: 2px;", `<div className="${cls}" />`, "2px"), cls).toContain(cls)
    }
    expect(build("--v: #f00;", `<div className="border-(--v)" />`, "#f00").ok).toBe(true)
    expect(errorsOf("--v: 2px;", `<div className="border-(--v)" />`, "2px")).toContain("border-(--v)")
    for (const value of ["20rem", "cover", "contain", "auto"]) {
      expect(build(`--v: ${value};`, `<div className="bg-(size:--v)" />`, value).ok, value).toBe(true)
    }
    expect(errorsOf("--v: cover;", `<div className="bg-(length:--v)" />`, "cover")).toContain("--v")
    for (const cls of ["bg-(image:--v)", "text-(image:--v)", "w-(image:--v)", "grid-cols-(length:--v)", "p-(color:--v)"]) {
      expect(errorsOf("--v: #f00;", `<div className="${cls}" />`, "#f00")).toContain(cls)
    }
    expect(errorsOf("", `<div className="bg-(image:--background)" />`, "")).toContain("bg-(image:--background)")
  })
  test("case c and e: step 3 site colours and text-size readers keep their output", () => {
    const declarations = "--foreground: #201e1d; --text-lg: 1.125rem; --text-lg--line-height: 1.5;"
    const paste = "#201e1d 1.125rem 1.5"
    const results = ["text-lg", "text-(length:--text-lg)", "text-(size:--text-lg)"].map((cls) =>
      build(declarations, `<div className="text-foreground ${cls}" />`, paste))
    expect(results[0]).toMatchObject({ ok: true, dropped: [] })
    expect(results[1]).toEqual(results[0])
    expect(results[2]).toEqual(results[0])
  })
  test("renderer classes accepted by main keep its exact writer results", () => {
    // Expected results captured from main ce0d12b10c5b6f286d632145fc309096af42c0ad.
    const empty = { ok: true, css: "", dropped: [] }
    const length = {
      ok: true,
      css: '/* Design values for the "gridwork-services" block. The dark rules are made by code. */\n[data-block="gridwork-services"] {\n  --v: 2px;\n}\n',
      dropped: [],
    }
    const colorsAndSize = {
      ok: true,
      css: '/* Design values for the "gridwork-services" block. The dark rules are made by code. */\n[data-block="gridwork-services"] {\n  --background: #f3f2f2;\n  --foreground: #201e1d;\n  --border: #9d9b99;\n  --text-lg: 1.125rem;\n  --text-lg--line-height: 1.5;\n}\n\n.dark [data-block="gridwork-services"] {\n  --background: inherit;\n  --foreground: inherit;\n  --border: inherit;\n}\n',
      dropped: [],
    }
    const corpus = [
      ...["font-(family-name:--font-sans)", "outline-(color:--foreground)", "ring-(color:--foreground)"].map(cls =>
        ({ cls, declarations: "", paste: "", expected: empty })),
      ...["outline-(length:--v)", "ring-(length:--v)", "stroke-(length:--v)", "border-t-(length:--v)"].map(cls =>
        ({ cls, declarations: "--v: 2px;", paste: "2px", expected: length })),
      ...["text-lg", "text-(size:--text-lg)", "text-(length:--text-lg)"].map(cls =>
        ({ cls: `bg-background text-foreground border-border ${cls}`, declarations: "--background: #f3f2f2; --foreground: #201e1d; --border: #9d9b99; --text-lg: 1.125rem; --text-lg--line-height: 1.5;", paste: "#f3f2f2 #201e1d #9d9b99 1.125rem 1.5", expected: colorsAndSize })),
    ]
    for (const { cls, declarations, paste, expected } of corpus)
      expect(build(declarations, `<div className="${cls}" />`, paste), cls).toEqual(expected)
  })
  test.each([
    "repeat(auto-fit, minmax(16rem, 1fr))", "repeat(auto-fill, minmax(200px, 1fr))",
    "auto 1fr", "200px repeat(2, 1fr)", "minmax(0, 1fr) 2fr", "1fr auto",
  ])("case b: grid columns and rows accept %s", value => {
    for (const utility of ["grid-cols", "grid-rows"]) {
      const result = build(`--v: ${value};`, `<div className="${utility}-(--v)" />`, value)
      expect(result.ok).toBe(true)
      if (result.ok) expect(result.css).toContain(`--v: ${value};`)
    }
  })
  test.each(["var(--x)", "url(test)", "1fr {color:red}", "1fr !important"])("case b: unsafe grid value %s is refused", value => {
    expect(build(`--v: ${value};`, `<div className="grid-cols-(--v)" />`, value).ok).toBe(false)
  })
  test("case c: each supported reader checks its value kind", () => {
    const lengths = "p px py ps pe pt pr pb pl m mx my ms me mt mr mb ml gap gap-x gap-y w min-w max-w h min-h max-h basis inset inset-x inset-y start end top right bottom left space-x space-y".split(" ")
    const colors = ["bg", "text", "border"]
    const tracks = ["grid-cols", "grid-rows"]
    const values = { length: "2rem", color: "#f00", track: "repeat(3, minmax(0, 1fr))" }
    for (const [utilities, accepted] of [[lengths, "length"], [colors, "color"], [tracks, "track"], [["leading"], "length"]] as const) {
      for (const utility of utilities) for (const [kind, value] of Object.entries(values)) {
        const reader = `${utility}-(--v)`
        const result = build(`--v: ${value};`, `<div className="${reader}" />`, value)
        if (kind === accepted) expect(result, reader).toMatchObject({ ok: true })
        else {
          expect(result.ok, `${reader} ${kind}`).toBe(false)
          if (!result.ok) expect(result.errors.join("\n")).toContain(reader)
        }
      }
    }
    expect(build("--v: 1.5;", `<div className="leading-(--v)" />`, "1.5").ok).toBe(true)
    expect(build("--v: 2rem;", `<div className="text-(length:--v)" />`, "2rem").ok).toBe(true)
    expect(errorsOf("--v: #f00;", `<div className="text-(length:--v)" />`, "#f00")).toContain("text-(length:--v)")
  })
  test.each([["ps", "ps-8", "2rem"], ["pe", "pe-8", "2rem"], ["ms", "ms-4", "1rem"], ["me", "me-4", "1rem"], ["ms", "-ms-4", "-1rem"], ["me", "-me-4", "-1rem"]])("case d: %s converts %s and refuses colours and tracks", (utility, cls, value) => {
    const body = `<div className="${utility}-(--v)" />`
    expect(build(`--v: ${value};`, body, cls).ok).toBe(true)
    for (const bad of ["#f00", "1fr 2fr"]) expect(errorsOf(`--v: ${bad};`, body, bad)).toContain(`${utility}-(--v)`)
  })
  test("negative lengths are refused on padding and accepted on margins", () => {
    for (const utility of ["p", "px", "py", "ps", "pe", "pt", "pr", "pb", "pl"]) {
      expect(errorsOf("--v: -1rem;", `<div className="${utility}-(--v)" />`, "-1rem")).toContain(`${utility}-(--v)`)
    }
    for (const utility of ["m", "ms", "me", "mt"]) {
      expect(build("--v: -1rem;", `<div className="${utility}-(--v)" />`, "-1rem").ok).toBe(true)
    }
    expect(errorsOf("--v: -1rem;", `<div className="mt-(--v)" />`, "-ps-4")).toContain("not in the pasted design")
  })
  test("case 7: non-colours are absent from generated dark rules", () => {
    const result = build("--foreground: #201e1d; --pad: 2rem; --cols: 1fr 2fr;", `<section className="text-foreground p-(--pad) grid-cols-(--cols)" />`, "#201e1d; 2rem; 1fr 2fr")
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.css.split(".dark")[1]).not.toMatch(/--pad|--cols/)
  })
})
