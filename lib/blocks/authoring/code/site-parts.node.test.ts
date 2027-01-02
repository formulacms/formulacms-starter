// Real cases: pasted React sections that use parts of the site, cut from TWBlocks pricing1 (MIT) and Tailark's questions (MIT), and how shadcn/ui writes its parts.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { Accordion, Dialog, Tabs } from "radix-ui"
import { createElement, type ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, test } from "vitest"
import { bindBlockFields, Text } from "@/components/block-kit"
import { group, text } from "@/convex/lib/blocks/primitives"
import { anchor, bound, duplicateSaved, listOf, none, pair, rowKey, words } from "@/test-utils/link-blocks"
import { applyClassOperationFileBatch, undoClassOperationCheckpoint } from "@/lib/blocks/visual-tweak/class-operation-files"
import { hashTweakSource, type ClassReplaceOperation } from "@/lib/blocks/visual-tweak/class-operations"
import { enumerateTweakLocations } from "@/lib/blocks/visual-tweak/tweak-loc-core.cjs"
import { stampTweakLocations } from "@/lib/blocks/visual-tweak/tweak-loc-stamp.cjs"
import { renderSiteStyles } from "@/lib/site/generated-outputs"
import { blockPaths } from "@/lib/site/paths"
import { createCoverageFixtures } from "../coverage-fixtures"
import { persistBlockSpec } from "../persist"
import { validateContractRendererHeadings } from "../renderer-heading-rule"
import { inspectBlockRendererRoot } from "../verify"
import { verifyCoverageFixture } from "../verify-coverage"
import { aiBlockFrom } from "./answer-block"
import { readContentList } from "./content-list"
import { pastedHtml } from "./react-paste"
import { lostParts, openedByVisitor, rendererWithParts, withSiteParts } from "./site-parts"

const repository = process.cwd()
let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "site-parts-"))
  symlinkSync(join(repository, "node_modules"), join(root, "node_modules"), "dir")
  for (const path of ["package.json", "tsconfig.json", "app/globals.css", "app/site.css", "convex/lib/blocks/primitives.ts", "convex/lib/blocks/fields.ts", "convex/lib/blocks/formInputs.ts",
    "convex/lib/richtext", "convex/lib/blocks/index.ts", "lib/blocks/builder.ts", "lib/blocks/blocks.manifest.json", "components/blocks/block-registry.tsx", "components/blocks/block-styles.css", "lib/site/templates"]) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    cpSync(path, join(root, path), { recursive: true })
  }
  put(".formulacms/place.json", JSON.stringify({ format: 1, place: "mother" }))
  // Made for this project, which has no `site/`: in a site, the file of the repository imports files from there.
  put("app/site-styles.generated.css", renderSiteStyles(root))
  process.chdir(root)
})
afterEach(() => { process.chdir(repository); rmSync(root, { recursive: true, force: true }) })
function put(path: string, text: string) {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), text)
}
const html = (paste: string) => {
  const given = pastedHtml(paste, root)
  if (!given.ok) throw new Error(given.reason)
  // The lines of the code stand in the tags; here only the tags count.
  return { ...given, tags: given.html.replace(/\s*\n\s*(?=[>]|[\w-]+=)/g, " ").replace(/ >/g, ">") }
}
const refusal = (paste: string) => { const given = pastedHtml(paste, root); return given.ok ? "" : given.reason }

const card = `import { MoveRight } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

export const One = () => (
  <div className="w-full py-20">
    <Card className="w-full rounded-md">
      <CardHeader>
        <CardTitle>Startup</CardTitle>
      </CardHeader>
      <CardContent>
        <p className="text-sm text-muted-foreground">Made fast and reliable.</p>
        <Button variant="outline" className="gap-4">
          Sign up today <MoveRight className="w-4 h-4" />
        </Button>
      </CardContent>
    </Card>
  </div>
);
`
const part = (name: string) => `data-site-part="${name}"`
const button = anchor("primary", 1, "primary.", "gap-4", `${words("primary.link1Label")}<KitIcon ${bound("primary.arrow", "w-4 h-4")} place="pasted" />`).replace("<a ", `<a ${part("ui/button#Button variant='outline'")} `)
const cardBody = (link = button, title = words("primary.name")) => `<section className="w-full py-20">
  <div ${part("ui/card#Card")} className="w-full rounded-md">
    <div ${part("ui/card#CardHeader")}>
      <div ${part("ui/card#CardTitle")}>${title}</div>
    </div>
    <div ${part("ui/card#CardContent")}>
      ${words("primary.line", "p", "text-sm text-muted-foreground")}
      ${link}
    </div>
  </div>
</section>`
const ofCard = (body: string) => {
  const { html: code, react } = html(card)
  return aiBlockFrom(code, "One card", {
    fields: { name: { kind: "text" }, line: { kind: "text" }, ...pair(1), arrow: { kind: "icon" } },
    sample: { name: "Startup", line: "Made fast and reliable.", link1: none, link1Label: "Sign up today", arrow: "" }, body,
  } as never, root, react)
}
const saved = async (block: Awaited<ReturnType<typeof aiBlockFrom>>) => {
  expect(block.faults.map(({ line }) => line)).toEqual([])
  if (!block.ok) throw new Error(block.details.join("\n"))
  await persistBlockSpec(block.spec, { root, rendererBody: block.body, bodyRules: "ai" })
  return readFileSync(join(root, blockPaths(block.spec.type, root).renderer), "utf8")
}

describe("a pasted card with a button", () => {
  test("keeps the parts of the site up to the file of the block", async () => {
    const renderer = await saved(await ofCard(cardBody()))
    expect(renderer).toContain('import { Card, CardContent, CardHeader, CardTitle } from "@/lib/site/templates/ui/card" // from the pasted section\n')
    expect(renderer).toMatch(/<Card className="w-full rounded-[^"]*">/)
    expect(renderer).toMatch(/<Button variant="outline" asChild className="gap-4"><a href=/)
    expect(renderer).not.toContain("data-site-part")
    expect(await duplicateSaved("one-card", "Second card", root)).toEqual({ type: "second-card" })
    const parts = (source: string) => source.match(/^import .*pasted section$|<\/?(?:Card|Button).*?>/gm)
    expect(parts(readFileSync(join(root, blockPaths("second-card", root).renderer), "utf8"))).toEqual(parts(renderer))
  })
  test("takes a border and a background in the Block editor beside the classes of the paste, and Undo gives the file back", async () => {
    const before = await saved(await ofCard(cardBody())), file = blockPaths("one-card", root).renderer
    const places = enumerateTweakLocations(before, file)
    const give = (tag: string, next: string, group: ClassReplaceOperation["group"]): ClassReplaceOperation => ({ kind: "class.replace", target: places.find((place) => place.tag === tag)!.loc, tag,
      scope: "desktop", group, expected: null, next, sourceHash: hashTweakSource(before), postcondition: { kind: "class-token", value: next } })
    const result = await applyClassOperationFileBatch({ root, type: "one-card", operations: [give("Card", "border-primary", "colour:border-color"), give("Card", "bg-secondary", "colour:background-color"), give("Button", "bg-primary", "colour:background-color")] })
    if (!result.ok) throw new Error(result.error)
    const after = readFileSync(join(root, file), "utf8"), classesOf = (source: string, tag: string) => new RegExp(`<${tag} [^>]*className="([^"]*)"`).exec(source)![1]!.split(" ")
    expect(classesOf(after, "Card")).toEqual([...classesOf(before, "Card"), "border-primary", "bg-secondary"])
    expect(after).toContain('<Button variant="outline" asChild className="gap-4 bg-primary"><a href=')
    expect(after.match(/^import .*$/gm)).toEqual(before.match(/^import .*$/gm))
    // The editor finds a part on the page by the class that it gives to the tag, also a part without a class of its own.
    expect(stampTweakLocations(after, file, { root }).match(/<(?:Card|CardHeader|Button) [^>]*tweak-part-/g)).toHaveLength(3)
    expect(await undoClassOperationCheckpoint({ root, type: "one-card", checkpointId: result.checkpointId })).toMatchObject({ ok: true })
    expect(readFileSync(join(root, file), "utf8")).toBe(before)
  })
  // AI leaves out a part, gives the button another look, or puts the card on another tag: the page would look different without a word.
  test.each([
    ["lost", cardBody().replace(` ${part("ui/card#CardHeader")}`, "")],
    ["changed", cardBody(button.replace("outline", "ghost"))],
    ["moved", cardBody().replace(`<div ${part("ui/card#Card")} className="w-full rounded-md">`, '<div className="w-full rounded-md">').replace('<section className', `<section ${part("ui/card#Card")} className`)],
  ])("is not accepted with a part that is %s", async (_, body) => {
    expect((await ofCard(body)).faults.map(({ line }) => line).join("\n")).toContain("data-site-part=")
  })
})

test("a button around a link keeps the link, with the classes of both", () => {
  const { tags: code } = html(`import Link from "next/link"
import { Button } from "@/components/ui/button"
export const Cta = () => <section className="py-8"><Button asChild size="lg" className="gap-4"><Link href="/contact" className="w-full">Contact us</Link></Button></section>`)
  expect(code).toContain(`<a class="gap-4 w-full" ${part("ui/button#Button asChild size='lg'")}>Contact us</a>`)
  expect(withSiteParts(`<a ${part("ui/button#Button asChild size='lg'")} className="gap-4 w-full" href="/contact">Contact us</a>`, root).code)
    .toBe('<Button size="lg" asChild className="gap-4 w-full"><a href="/contact">Contact us</a></Button>')
})

// The page header of shadcn/ui is the whole section, and both of its links stand in a button of the site.
test("a section that is a part itself keeps its links", async () => {
  put("lib/site/templates/ui/page-header.tsx", `import * as React from "react"
export const PageHeader = (props: React.ComponentProps<"section">) => <section {...props} />
export const PageActions = (props: React.ComponentProps<"div">) => <div {...props} />
`)
  const { html: code, react } = html(`import { PageActions, PageHeader } from "@/components/page-header"
import { Button } from "@/styles/radix-luma/ui/button"
export const Header = () => <PageHeader><PageActions><Button asChild className="h-[35px]"><a href="#blocks">Browse Blocks</a></Button><Button asChild variant="secondary"><a href="/docs">View Components</a></Button></PageActions></PageHeader>`)
  const link = (n: number, mark: string, className?: string) => anchor("primary", n, "primary.", className, words(`primary.link${n}Label`)).replace("<a ", `<a ${part(mark)} `)
  const renderer = await saved(await aiBlockFrom(code, "Header", {
    fields: { ...pair(1), ...pair(2) }, sample: { link1: none, link1Label: "Browse Blocks", link2: none, link2Label: "View Components" },
    body: `<section ${part("ui/page-header#PageHeader")}><div ${part("ui/page-header#PageActions")}>${link(1, "ui/button#Button asChild", "h-[35px]")}${link(2, "ui/button#Button asChild variant='secondary'")}</div></section>`,
  } as never, root, react))
  // The outer tag of a block is a plain one: "Use site styles" writes an attribute on it.
  expect(inspectBlockRendererRoot("header", root)).toMatchObject({ rootElement: "section", stable: true })
  expect(renderer).toMatch(/<section><PageHeader[^>]*><PageActions><Button asChild className="h-\[35px\]"><a href=/)
})

const questions = `import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/registry/bases/radix/dusk/ui/accordion"
export default function FAQs() {
  const faqItems = [
    { id: "item-1", question: "How long does shipping take?", answer: "Three to five days." },
    { id: "item-2", question: "Do you ship internationally?", answer: "Yes, to over 50 countries." },
  ]
  return (
    <section className="py-16">
      <h2 className="text-4xl">Questions</h2>
      <Accordion type="single" collapsible className="w-full">
        {faqItems.map((item) => (
          <AccordionItem key={item.id} value={item.id} className="border-dashed">
            <AccordionTrigger className="text-base">{item.question}</AccordionTrigger>
            <AccordionContent><p className="text-base">{item.answer}</p></AccordionContent>
          </AccordionItem>
        ))}
      </Accordion>
    </section>
  )
}`
const row = "`primary.questions[${index0}]."
const questionsBody = (answer = `<Text fields={fields} fieldPath={${row}answer\`} ctx={ctx} className="text-base" as="p" />`) => `<section className="py-16">
  <RichText fields={fields} fieldPath="primary.heading" ctx={ctx} className="text-4xl" />
  <ul ${part("ui/accordion#Accordion type='single' collapsible")} className="w-full">{Array.isArray(primary.questions) && primary.questions.map((item0, index0) => (
    <li key={${rowKey(0)}} ${part("ui/accordion#AccordionItem value='item-{1}'")} className="border-dashed">
      <div ${part("ui/accordion#AccordionTrigger")} className="text-base"><Text fields={fields} fieldPath={${row}question\`} ctx={ctx} as="span" /></div>
      <div ${part("ui/accordion#AccordionContent")}>${answer}</div>
    </li>))}</ul>
</section>`
const ofQuestions = (body: string) => {
  const { html: code, react } = html(questions)
  const title = JSON.stringify({ type: "doc", content: [{ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Questions" }] }] })
  return aiBlockFrom(code, "Questions", {
    fields: { heading: { kind: "richText", config: { contract: "title", heading: { role: "blockTitle", level: 2 } } }, questions: listOf({ question: { kind: "text" }, answer: { kind: "text" } }) },
    sample: { heading: title, questions: [{ question: "How long does shipping take?", answer: "Three to five days." }, { question: "Do you ship internationally?", answer: "Yes, to over 50 countries." }] }, body,
  } as never, root, react)
}
test("questions that open and close stay the parts of the site, as the rows of a list", async () => {
  const renderer = await saved(await ofQuestions(questionsBody()))
  expect(renderer).toMatch(/<Accordion type="single" collapsible className="w-full">\{Array\.isArray/)
  expect(renderer).toContain('<AccordionItem value={`item-${index0 + 1}`} key=')
  // The accordion of the site can keep a closed answer in the page, for search engines.
  expect(renderer).toContain("<AccordionContent forceMount>")
  expect(renderer).not.toMatch(/<\/?(?:ul|li)\b/)
})
// The accordion of shadcn/ui has a line without a colour between the questions. A part is written for the line colour of its site.
test("a section with parts keeps the line colour of the site, and one without has that of plain Tailwind", async () => {
  const withParts = await ofQuestions(questionsBody())
  const { html: code, react } = html('export const Note = () => <section className="py-8"><p className="border-b">Open daily</p></section>')
  const without = await aiBlockFrom(code, "Note", { fields: { line: { kind: "text" } }, sample: { line: "Open daily" },
    body: '<section className="py-8"><p className="border-b"><Text fields={fields} fieldPath="primary.line" ctx={ctx} as="span" /></p></section>' } as never, root, react)
  if (!withParts.ok || !without.ok) throw new Error("no block")
  expect(withParts.styleSource).not.toContain("--block-border-colour")
  expect(without.styleSource).toContain("--block-border-colour: currentColor;")
})
// Tailark's team section has <Twitter /> in a button, without a size: the button sizes it. An icon of a block stands in a tag of its own, which the button does not reach.
test.each([
  ["by the part", "ui/button#Button variant='ghost'", '<Button variant="ghost"><Twitter /> Follow us</Button>', "button", "size-4"],
  ["by the size that the paste asks for", "ui/button#Button size='xs'", '<Button size="xs"><Twitter /> Follow us</Button>', "button", "size-3"],
  ["by the paste itself", "ui/button#Button", '<Button><Twitter className="size-6" /> Follow us</Button>', "button", "size-6"],
  ["by a part of the owner, for what stands right in it", "ui/tag#Tag", '<Tag><Twitter /> Follow us</Tag>', "span", "size-3"],
])("an icon in a part has the size that it had in the paste: %s", async (_, mark, tag, name, size) => {
  put("lib/site/templates/ui/tag.tsx", 'export function Tag(props: React.ComponentProps<"span">) { return <span data-slot="tag" className="inline-flex text-xs [&>svg]:size-3!" {...props} /> }\n')
  const { html: code, react } = html(`import { Twitter } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Tag } from "@/components/ui/tag"
export const Follow = () => <section className="py-8">${tag}</section>`)
  const isLink = name === "button", given = size === "size-6" ? ' className="size-6"' : ""
  const icon = `<KitIcon ${bound("primary.bird")} place="pasted"${given} />`
  const block = await aiBlockFrom(code, "Follow", {
    fields: { bird: { kind: "icon" }, ...(isLink ? pair(1) : { words: { kind: "text" } }) }, sample: { bird: "", ...(isLink ? { link1: none, link1Label: "Follow us" } : { words: "Follow us" }) },
    body: `<section className="py-8">${isLink ? anchor("primary", 1, "primary.", "", icon + words("primary.link1Label")).replace("<a ", `<a ${part(mark)} `) : `<span ${part(mark)}>${icon}${words("primary.words")}</span>`}</section>`,
  } as never, root, react)
  if (!block.ok) throw new Error(block.details.join("\n"))
  expect(/<KitIcon[^>]*>/.exec(block.body)?.[0]).toMatch(new RegExp(`className="(?:[^"]* )?${size}[ "]`))
})
test("an answer that is lost is a fault, and so is a title in a trigger", async () => {
  expect((await ofQuestions(questionsBody(""))).faults.map(({ line }) => line).join("\n")).toContain("Three to five days.")
  const title = questionsBody().replace(/<Text [^>]*question`[^>]*\/>/, '<RichText fields={fields} fieldPath="primary.heading" ctx={ctx} />')
  expect((await ofQuestions(title)).faults.map(({ line }) => line).join("\n")).toContain("words in ui/accordion#AccordionTrigger: a text field")
})

const use = (source: string, body = '<Card className="p-4">Open daily</Card>') => `import { Card } from "${source}"\nexport const One = () => <section className="py-8">${body}</section>`
test("two parts with one file name are told apart by the folder in the import", () => {
  for (const folder of ["ui", "marketing"]) put(`site/parts/${folder}/card.tsx`, `import * as React from "react"\nexport function Card(props: React.ComponentProps<"div">) { return <div data-of="${folder}" {...props} /> }\n`)
  expect(html(use("@/components/ui/card")).html).toContain(part("ui/card#Card"))
  expect(html(use("@/components/marketing/card")).html).toContain(part("marketing/card#Card"))
  expect(refusal(use("./card"))).toBe("Your site has the part Card in several files: marketing/card, ui/card. Write the one you want in the import of Card, then paste again.")
  const both = `import React from "react"\n\n<><div ${part("ui/card#Card")}></div><div ${part("marketing/card#Card")}></div></>`
  expect(rendererWithParts(both, root)).toBe(`import React from "react"
import { Card as Card2 } from "@/site/parts/marketing/card" // from the pasted section
import { Card } from "@/site/parts/ui/card" // from the pasted section

<><Card></Card><Card2></Card2></>`)
})

test("an older part with forwardRef is kept, and one whose button opens something never becomes a link", () => {
  put("site/parts/ui/badge.tsx", `import * as React from "react"
export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> { variant?: "default" | "outline" }
const Badge = React.forwardRef<HTMLSpanElement, BadgeProps>(({ variant, ...props }, ref) => <span ref={ref} data-variant={variant} {...props} />)
Badge.displayName = "Badge"
export { Badge }
`)
  put("site/parts/ui/tabs.tsx", `"use client"
import * as React from "react"
import * as TabsPrimitive from "@radix-ui/react-tabs"
const TabsTrigger = React.forwardRef<React.ElementRef<typeof TabsPrimitive.Trigger>, React.ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger>>((props, ref) => <TabsPrimitive.Trigger ref={ref} {...props} />)
export { TabsTrigger }
`)
  const { tags: code } = html(`import { Badge } from "@/components/ui/badge"
import { TabsTrigger } from "@/components/ui/tabs"
export const One = () => <section className="py-8"><Badge variant="outline">New</Badge><TabsTrigger value="it's">Monthly</TabsTrigger></section>`)
  expect(code).toContain(`<span data-site-part="ui/badge#Badge variant='outline'">New</span>`)
  expect(code).toContain(`<div data-site-part="ui/tabs#TabsTrigger value='it%27s'">Monthly</div>`)
  expect(withSiteParts(`<div ${part("ui/tabs#TabsTrigger value='it%27s'")}></div>`, root).code).toBe(`<TabsTrigger value="it's"></TabsTrigger>`)
})

test("parts that the site lacks are all named, with their lines, and a part with code in its props is named too", () => {
  expect(existsSync(join(root, "lib/site/templates/ui/badge.tsx"))).toBe(false)
  const badge = 'import { Badge } from "@/components/ui/badge"\nimport { Tabs } from "@/components/ui/tabs"\nexport const One = () => <section className="py-8">\n'
  expect(refusal(`${badge}<Badge>New</Badge></section>`)).toBe("Your site does not have the part Badge (line 4). Add it to your site, then paste again.")
  expect(refusal(`${badge}<Badge>New</Badge>\n<Tabs>Monthly</Tabs><Badge>Old</Badge></section>`)).toBe("Your site does not have the parts Badge, Tabs (lines 4, 5). Add them to your site, then paste again.")
  expect(refusal(use("@/components/ui/card", "<Card render={() => null}>Open</Card>"))).toBe("FormulaCMS can't keep the part Card as it is used on line 2. Take it out of the section, or write the block by hand.")
})

// The section of the numbers of shadcn/ui gives its cards a gradient from the grid around them. An older card has no `data-slot`.
test("a style that the grid gives to its cards is named when the card of this site has another name", () => {
  const grid = use("@/components/ui/card").replace("py-8", "*:data-[slot=card]:shadow-xs")
  expect(html(grid).react?.lost).toEqual([])
  for (const slot of [' data-slot="panel"', ""]) {
    put("lib/site/templates/ui/card.tsx", `import * as React from "react"\nexport const Card = (props: React.ComponentProps<"div">) => <div${slot} {...props} />\n`)
    expect(html(grid).react?.lost).toMatchObject([{ key: "style", value: "card" }])
  }
  expect(html('export const One = () => <section className="*:data-[slot=card]:shadow-xs">Open</section>').react?.lost).toEqual([])
})

test("a section without a part is read as before", () => {
  expect(html('export const One = () => <section className="py-8"><h2 className="text-xl">Open</h2><button className="p-2">Call</button></section>').html)
    .toBe('<section class="py-8"\n><h2 class="text-xl"\n>Open</h2><button class="p-2"\n>Call</button></section>')
})

// Each part is one function: the page is drawn with it, and its file holds its code.
describe("a word that the page of the server does not have", () => {
  type Draw = (props: { children?: ReactNode }) => ReactNode
  type Drawn = [name: string, draw: unknown, own?: object, code?: string]
  const def = { primary: group({ line: text() }) }
  const Body: Draw = ({ children }) => createElement("div", null, children)
  /** The parts around the field, from the outside in. */
  const missing = (parts: Drawn[], server = "") => {
    const note = "// from the pasted section", written = (inner: string) => parts.toReversed().reduce((all, [name]) => `<${name}>${all}</${name}>`, inner)
    for (const [name, draw, , code] of parts) put(`site/parts/ui/${name.toLowerCase()}.tsx`, `${name === server ? "" : '"use client"\n'}export const ${name} = ${code ?? draw}\n`)
    put("renderer.tsx", `${parts.map(([name]) => `import { ${name} } from "@/site/parts/ui/${name.toLowerCase()}" ${note}\n`).join("")}export const Block = () => ${written('<Text fieldPath="primary.line" />')}`)
    const fixture = createCoverageFixtures("coverage-probe", def).find(({ id }) => id === "filled")!
    const Probe = ({ block, ctx }: never) => parts.toReversed().reduce<ReactNode>((inner, [, draw, own]) => createElement(draw as never, own ?? null, inner),
      createElement(Text, { fields: bindBlockFields(def, block), fieldPath: "primary.line", ctx } as never))
    return verifyCoverageFixture(fixture, def, (block, ctx) => {
      const draw = () => createElement(Probe as never, { block, ctx })
      return ctx.placeBlock ? ctx.placeBlock(block, draw) : draw()
    }, openedByVisitor("renderer.tsx", root)).join("\n")
  }
  const DialogBody: Draw = props => createElement(Dialog.Portal, null, createElement(Dialog.Content, props))
  const Panel = ({ ...props }: { children?: ReactNode }) => createElement(Tabs.Content, props as never)
  test.each<[string, Parameters<typeof missing>]>([
    ["in a dialog that a visitor opens", [[["Root", Dialog.Root], ["DialogBody", DialogBody, {}, '({ ...props }) => <Dialog.Portal><Dialog.Content {...props} /></Dialog.Portal>']]]],
    ["in the second tab", [[["Root", Tabs.Root, { defaultValue: "one" }], ["Panel", Panel, { value: "two" }]]]],
    ["in a card in the second tab", [[["Root", Tabs.Root, { defaultValue: "one" }], ["Panel", Panel, { value: "two" }], ["Body", Body]], "Body"]],
  ])("is no fault %s", (_, args) => expect(missing(...args)).toBe(""))
  const Trigger: Draw = props => createElement(Accordion.Trigger, props, "v")
  const around: Drawn[] = [["Root", Accordion.Root, { type: "single" }], ["Item", Accordion.Item, { value: "a" }]]
  test.each<[string, Parameters<typeof missing>]>([
    ["a question whose part draws only its arrow", [[...around, ["Trigger", Trigger]]]],
    ["the same, in a part that looks at its words", [[...around, ["Trigger", ({ children }: { children?: ReactNode }) => createElement("b", null, children ? "v" : "")]]]],
    ["a part that draws nothing", [[["Tab", () => null]]]],
    ["a panel that leaves out its words, in a tab", [[["Root", Tabs.Root, { defaultValue: "one" }], ["Panel", Panel, { value: "two" }, '({ ...props }) => <Tabs.Content {...props}><svg /></Tabs.Content>']]]],
    ["a part that no visitor can open", [[["Card", ({ children }: { children?: ReactNode }) => children ? null : "v"]], "Card"]],
  ])("is a fault: %s", (_, args) => expect(missing(...args)).toContain("primary.line: missing emitted kit host"))
})
test("a part that is gone is named, with its file", () => {
  put("renderer.tsx", 'import { Tab } from "@/site/parts/ui/tabs" // from the pasted section\nexport const Block = () => <Tab />')
  expect(lostParts(readFileSync(join(root, "renderer.tsx"), "utf8"), root)).toEqual([{ names: ["Tab"], path: "site/parts/ui/tabs.tsx" }])
})

const badge = 'import * as React from "react"\nexport function Badge(props: React.ComponentProps<"span"> & { variant?: "default" | "secondary" }) { return <span data-slot="badge" {...props} /> }\n'
const lines = (block: Awaited<ReturnType<typeof aiBlockFrom>>) => block.faults.map(({ line }) => line).join("\n")
const textOf = (path: string) => `<Text fields={fields} fieldPath="primary.${path}" ctx={ctx} as="span" />`

// The card of BoldKit (MIT): its title holds words and a Badge.
describe("a part inside a sentence", () => {
  const given = (inner: string) => html(`import { Card, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
export const Example = () => <section className="py-8"><Card><CardTitle className="flex gap-2">Welcome to us${inner}</CardTitle></Card></section>`)
  const body = (inner: string) => `<section className="py-8"><div ${part("ui/card#Card")}><div ${part("ui/card#CardTitle")} className="flex gap-2">${inner}</div></div></section>`
  const ofTitle = (inner: string, drawn: string, sample: object) => {
    put("lib/site/templates/ui/badge.tsx", badge)
    const { html: code, react } = given(inner)
    return aiBlockFrom(code, "Example", { fields: Object.fromEntries(Object.keys(sample).map(name => [name, { kind: "text" }])), sample, body: body(drawn) } as never, root, react)
  }
  const mark = part("ui/badge#Badge variant='secondary'")
  test("is an element with a field of its own, and its loss is a fault", async () => {
    const paste = ' <Badge variant="secondary">New</Badge>'
    expect(lines(await ofTitle(paste, `${textOf("name")} ${textOf("sign")}`, { name: "Welcome to us", sign: "New" }))).toContain("data-site-part=")
    expect(lines(await ofTitle(paste, textOf("name"), { name: "Welcome to us New" }))).toContain("data-site-part=")
    const renderer = await saved(await ofTitle(paste, `${textOf("name")} <span ${mark}>${textOf("sign")}</span>`, { name: "Welcome to us", sign: "New" }))
    expect(renderer).toMatch(/<Badge variant="secondary"><RichText [^>]*primary\.sign/)
  })
  test("also between words, and in bold words", async () => {
    const sample = { name: "Welcome to us", sign: "New", more: "today" }
    expect(lines(await ofTitle(' <b>here <Badge variant="secondary">New</Badge> today</b>', textOf("name"), { name: "Welcome to us here New today" }))).toContain("data-site-part=")
    await saved(await ofTitle(' <Badge variant="secondary">New</Badge> today', `${textOf("name")} <span ${mark}>${textOf("sign")}</span> ${textOf("more")}`, sample))
  })
  test("also in a heading, whose words stay one title", async () => {
    put("lib/site/templates/ui/badge.tsx", badge)
    const { html: code, react } = html(`import { Badge } from "@/components/ui/badge"
export const Plans = () => <section className="py-8"><h2 className="text-3xl font-bold">Plans <Badge variant="secondary">New</Badge></h2><p>Pick one.</p></section>`)
    const block = (drawn: string) => aiBlockFrom(code, "Plans", { fields: { name: { kind: "richText", config: { contract: "title", heading: { role: "blockTitle", level: 2 } } }, sign: { kind: "text" }, line: { kind: "text" } },
      sample: { name: JSON.stringify({ type: "doc", content: [{ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Plans" }] }] }), sign: "New", line: "Pick one." },
      body: `<section className="py-8"><div className="text-3xl font-bold"><RichText fields={fields} fieldPath="primary.name" ctx={ctx} className="inline" /> ${drawn}</div><Text fields={fields} fieldPath="primary.line" ctx={ctx} as="p" /></section>` } as never, root, react)
    expect(lines(await block(textOf("sign")))).toContain("data-site-part=")
    await saved(await block(`<span ${mark}>${textOf("sign")}</span>`))
  })
})

// The tabs of shadcn.io have a name as the value of each tab, and three price cards often differ in the look of one button.
describe("rows whose parts have different values", () => {
  const tabs = `"use client"
import * as React from "react"
import { Tabs as TabsPrimitive } from "radix-ui"
export const Tabs = (props: React.ComponentProps<typeof TabsPrimitive.Root>) => <TabsPrimitive.Root data-slot="tabs" {...props} />
export const TabsList = (props: React.ComponentProps<typeof TabsPrimitive.List>) => <TabsPrimitive.List data-slot="tabs-list" {...props} />
export const TabsTrigger = (props: React.ComponentProps<typeof TabsPrimitive.Trigger>) => <TabsPrimitive.Trigger data-slot="tabs-trigger" {...props} />
`
  const names = ["Overview", "Analytics", "Reports"]
  const ofTabs = (values: string[], drawn: string, list = false) => {
    put("lib/site/templates/ui/tabs.tsx", tabs)
    const { html: code, react } = html(`import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
export const Basic = () => <section className="py-8"><Tabs defaultValue="${values[0]}"><TabsList>${names.map((name, i) => `<TabsTrigger value="${values[i]}">${name}</TabsTrigger>`).join("")}</TabsList></Tabs></section>`)
    return aiBlockFrom(code, "Basic", {
      fields: list ? { tabs: listOf({ name: { kind: "text" } }) } : Object.fromEntries(names.map((_, i) => [`tab${i}`, { kind: "text" }])),
      sample: list ? { tabs: names.map(name => ({ name })) } : Object.fromEntries(names.map((name, i) => [`tab${i}`, name])),
      body: `<section className="py-8"><div ${part(`ui/tabs#Tabs defaultValue='${values[0]}'`)}>${list ? `<ul ${part("ui/tabs#TabsList")}>${drawn}</ul>` : `<div ${part("ui/tabs#TabsList")}>${drawn}</div>`}</div></section>`,
    } as never, root, react)
  }
  const apart = (values: string[]) => values.map((value, i) => `<div ${part(`ui/tabs#TabsTrigger value='${value}'`)}>${textOf(`tab${i}`)}</div>`).join("")
  const listed = (value: string) => `{Array.isArray(primary.tabs) && primary.tabs.map((item0, index0) => (<li key={${rowKey(0)}} ${part(`ui/tabs#TabsTrigger value='${value}'`)}><Text fields={fields} fieldPath={\`primary.tabs[\${index0}].name\`} ctx={ctx} as="span" /></li>))}`
  test("become separate fields, and no list", async () => {
    const values = ["overview", "analytics", "reports"]
    expect(lines(await ofTabs(values, listed("overview"), true))).toContain("separate fields")
    expect(await saved(await ofTabs(values, apart(values)))).toContain('<TabsTrigger value="analytics">')
  })
  test("stay one list when a number counts the rows", async () => {
    const values = ["tab-1", "tab-2", "tab-3"]
    expect(lines(await ofTabs(values, apart(values)))).toContain("one list")
    expect(await saved(await ofTabs(values, listed("tab-{1}"), true))).toContain("<TabsTrigger value={`tab-${index0 + 1}`}")
  })
  const cards = (looks: string[]) => html(`import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
export const Prices = () => <section className="grid">${looks.map((look, i) => `<Card><p>Plan ${"ABC"[i]}</p><Button variant="${look}">Choose ${"ABC"[i]}</Button></Card>`).join("")}</section>`)
  test.each([[["outline", "default", "outline"], "separate"], [["outline", "outline", "outline"], "list"]])("price cards with the buttons %j: %s", (looks, answer) => {
    const list = readContentList(cards(looks).html)
    expect(list.ok && list.list.groups.map(({ accepts }) => accepts)).toEqual([answer])
  })
  // Questions in groups: the inner lists have one code, so a number that goes on through all groups cannot be counted.
  test.each([[["a-1", "a-2", "a-1", "a-2"], ["list", "list", "list"]], [["a-1", "a-2", "a-3", "a-4"], ["separate", "list", "list"]]])("lists in a list, with the values %j", (values, answers) => {
    const mark = (value: string) => `data-site-part="ui/accordion#AccordionItem value='${value}'"`, item = (value: string) => `<div ${mark(value)}><h3>Question</h3><p>Answer</p></div>`
    const list = readContentList(`<section>${[0, 2].map(at => `<div><h2>Group</h2><div>${item(values[at]!)}${item(values[at + 1]!)}</div></div>`).join("")}</section>`)
    expect(list.ok && list.list.groups.map(({ accepts }) => accepts)).toEqual(answers)
  })
})

// The menu of shadcn/ui, and every sheet and dialog: a trigger round a Button.
test("a part round another part keeps both, and never becomes a link", async () => {
  const { html: code, tags, react } = html(`import { DropdownMenu, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Button } from "@/components/ui/button"
export const Menu = () => <section className="py-8"><DropdownMenu><DropdownMenuTrigger asChild><Button variant="outline" disabled className="px-6">Open</Button></DropdownMenuTrigger></DropdownMenu></section>`)
  const mark = part("ui/dropdown-menu#DropdownMenuTrigger asChild | ui/button#Button variant='outline' disabled")
  expect(tags).toContain(`<div class="px-6" ${mark}>Open</div>`)
  const block = (drawn: string) => aiBlockFrom(code, "Menu", { fields: { open: { kind: "text" } }, sample: { open: "Open" },
    body: `<section className="py-8"><div ${part("ui/dropdown-menu#DropdownMenu")}><div ${drawn} className="px-6">${textOf("open")}</div></div></section>` } as never, root, react)
  expect(lines(await block(part("ui/button#Button variant='outline' disabled")))).toContain("data-site-part=")
  const renderer = await saved(await block(mark))
  expect(renderer).toMatch(/<DropdownMenu><DropdownMenuTrigger asChild><Button variant="outline" disabled className="px-6"><RichText [^>]*\/><\/Button><\/DropdownMenuTrigger><\/DropdownMenu>/)
  expect(renderer).toContain("import { DropdownMenu, DropdownMenuTrigger } from")
})
test("three parts round each other stay in their order, and a button round a link in one that closes stays a link", () => {
  const { tags } = html(`import { Sheet, SheetClose, SheetTrigger } from "@/components/ui/sheet"
import { DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Button } from "@/components/ui/button"
export const Menu = () => <section className="py-8"><Sheet><SheetTrigger asChild><DropdownMenuTrigger asChild><Button>Open</Button></DropdownMenuTrigger></SheetTrigger><SheetClose asChild><Button asChild><a href="/contact">Contact</a></Button></SheetClose><SheetTrigger asChild><button aria-label="Menu" className="p-2"><svg><path d="M1 1h9" /></svg></button></SheetTrigger></Sheet></section>`)
  expect(tags).toContain(`<div ${part("ui/sheet#SheetTrigger asChild | ui/dropdown-menu#DropdownMenuTrigger asChild | ui/button#Button")}>Open</div>`)
  // A trigger round a plain button is that button.
  expect(tags).toContain(`<div aria-label="Menu" class="p-2" ${part("ui/sheet#SheetTrigger")}><svg`)
  const link = part("ui/sheet#SheetClose asChild | ui/button#Button asChild")
  expect(tags).toContain(`<a ${link}>Contact</a>`)
  expect(withSiteParts(`<a key={1} ${link} className="p-2" href="/contact">Contact</a>`, root).code).toBe('<SheetClose key={1} asChild><Button asChild className="p-2"><a href="/contact">Contact</a></Button></SheetClose>')
})

// The accordion with icons and a subtitle of shadcn.io.
test("in a part that draws a heading only a heading needs its level", () => {
  const source = (field: string) => `import { AccordionTrigger } from "@/site/parts/ui/accordion" // from the pasted section
export const Ask = () => <AccordionTrigger>${field}</AccordionTrigger>`
  const faults = (field: string, contract?: "title" | "basic") => validateContractRendererHeadings(source(field), () => ({ state: "resolved", contract, outlineHeading: contract === "title" }), true).filter(one => one.includes("heading policy"))
  expect(faults('<KitIcon fields={fields} fieldPath="primary.icon" ctx={ctx} />')).toEqual([])
  expect(faults('<KitImage fields={fields} fieldPath="primary.photo" ctx={ctx} />')).toEqual([])
  expect(faults('<RichText fields={fields} fieldPath="primary.name" ctx={ctx} />', "title").join()).toContain("fieldHeadingLevel")
  const plain = source('<KitIcon fields={fields} fieldPath="primary.icon" ctx={ctx} />').replace(" // from the pasted section", "")
  expect(validateContractRendererHeadings(plain, () => ({ state: "resolved" }), true).join()).toContain("fieldHeadingLevel")
})

test("a button that is turned off and becomes a link says so, and a trigger keeps it", () => {
  const given = html(`import { Button } from "@/components/ui/button"
import { AccordionTrigger } from "@/components/ui/accordion"
export const One = () => <section className="py-8"><Button disabled variant="outline">Sold out</Button><Button disabled={false}>Buy</Button><Button asChild disabled><a href="/x">Wait</a></Button><AccordionTrigger disabled>More</AccordionTrigger></section>`)
  expect(given.tags).toContain(`<button ${part("ui/button#Button variant='outline'")}>Sold out</button><button ${part("ui/button#Button")}>Buy</button>`)
  expect(given.tags).toContain(`${part("ui/button#Button asChild")}>Wait</a><div ${part("ui/accordion#AccordionTrigger disabled")}>`)
  expect(given.react?.lost.map(({ key, value }) => [key, value])).toEqual([["style", "disabled"], ["style", "disabled"]])
})

test("an answer that opens with a button of its own stays the part that it is", () => {
  const ask = (button: string) => `import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
export function Ask() { const [open, setOpen] = useState(false)
  return <section className="py-8"><${button} aria-expanded={open} onClick={() => setOpen(!open)}>When?</${button}>{open && <Card className="p-4">At nine.</Card>}</section> }`
  expect(html(ask("button")).tags).toContain(`<div class="p-4" ${part("ui/card#Card")}>At nine.</div></details>`)
  // A part that is the button itself opens nothing in a block. It stays a button, and the answer is named as not copied.
  const { tags, react } = html(ask("Button"))
  expect(tags).toContain(`${part("ui/button#Button")} onclick>When?</button></section>`)
  expect(react?.lost.map(({ key }) => key)).toEqual(["hidden-part"])
})

test("a missing part is named as its file has it, and a part round another one does not hide the next", () => {
  expect(refusal(`import { Badge as Status } from "@/components/ui/badge"
import { TooltipTrigger } from "@/components/ui/tooltip"
import { Tabs } from "@/components/ui/tabs"
export const One = () => <section className="py-8"><Status>New</Status>
<TooltipTrigger asChild><button>Help</button></TooltipTrigger>
<Tabs onValueChange={() => null}>Monthly</Tabs></section>`)).toBe("Your site does not have the parts Badge, TooltipTrigger, Tabs (lines 4, 5, 6). Add them to your site, then paste again.")
})
