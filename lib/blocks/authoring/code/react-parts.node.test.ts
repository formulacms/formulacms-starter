import { describe, expect, it } from "vitest"
import type { ContentList } from "./check-types"
import { readContentList } from "./content-list"
import { readReactContentList } from "./react-content-list"
import { splitUse } from "./react-use"

function reading(code: string, use?: string) {
  const result = readReactContentList(code, use)
  if (!result.ok) throw new Error(JSON.stringify(result.refused))
  return result
}
function html(code: string): ContentList {
  const result = readContentList(code)
  if (!result.ok) throw new Error(JSON.stringify(result.refused))
  return result.list
}
function refusal(code: string, use?: string) {
  const result = readReactContentList(code, use)
  if (result.ok) throw new Error("not refused")
  const { place, ...rest } = result.refused
  return { ...rest, line: place?.line }
}
/** The list without the places and without what was left out: the written HTML holds none of it. An icon of a package has no shapes to compare. */
/** Without the size of a drawing by its attributes: only the list of the written HTML has it, and that is what a block is compared with. */
function facts({ items, elements, groups }: ContentList, icons = false) {
  const noLook = (item: ContentList["items"][number]) => ({ ...item, ...(icons && item.kind === "icon" && { look: undefined }) })
  return JSON.parse(JSON.stringify({ items: items.map(noLook), elements, groups }, (key, value) => key === "place" || key === "size" || key === "drawing" ? undefined : value))
}
const wordsOf = ({ items }: ContentList) => items.filter(({ kind }) => kind === "text").map(({ value }) => value)

describe("a part that is imported and not pasted", () => {
  const crew = (tag: string) => `import { Photo } from "@/components/Photo"
const crew = [{ name: "Ann", src: "/ann.jpg", alt: "Ann at the helm" }, { name: "Bo", src: load("bo"), alt: "Bo on deck" }]
export default () => <div className="grid">{crew.map(one => <figure key={one.name}>
  ${tag}
  <figcaption>{one.name}</figcaption></figure>)}</div>`

  it("is a picture when it gets picture values only, and the reading says so once, with its name and line", () => {
    const { list, lost } = reading(crew('<Photo src={one.src} alt={one.alt} className="h-full object-cover" onError={hide} />'))
    expect(facts(list)).toEqual(facts(html(`<div class="grid">${[["Ann", "Ann at the helm"], ["Bo", "Bo on deck"]].map(([name, alt]) => `<figure>
      <img src="/x.jpg" alt="${alt}" class="h-full object-cover"><figcaption>${name}</figcaption></figure>`).join("")}</div>`)))
    expect(lost).toMatchObject([{ key: "picture-part", value: "Photo", place: { line: 4 } }])
  })

  it.each([
    ["words of its own", '<Photo src={one.src} alt={one.alt} caption="On deck" />'],
    ["children", "<Photo src={one.src} alt={one.alt}><b>New</b></Photo>"],
    ["an address without the words of a picture", "<Photo src={one.src} />"],
    ["a whole object", "<Photo {...one} />"],
  ])("is named, so that its code can be asked for, when it gets %s", (_case, tag) => {
    expect(refusal(crew(tag))).toEqual({ code: "part", name: "Photo", line: 4 })
  })
})

// Rows that open and close by one state of the section, as an accordion that keeps one answer open.
const asked = [["Do you sail in rain?", "Yes, with a roof."], ["Can I bring a dog?", "On a <em>short</em> lead."], ["Where do we meet?", "At the pier."]] as const
const faqReact = (over: { row?: string; panel?: string; state?: string; press?: string } = {}) => `import { useState } from "react"
import { Plus, Minus } from "lucide-react"
const rows = [${asked.map(([ask, answer]) => `{ ask: "${ask}", answer: <p>${answer}</p> }`).join(", ")}]
function Row({ row, isOpen, onToggle }) {
  return (
    <div className="border-b">
      ${over.row ?? `<button onClick={onToggle} aria-expanded={isOpen} className="flex w-full py-6">
        <span className="text-lg" style={{ fontWeight: isOpen ? 600 : 400 }}>{row.ask}</span>
        <span className="mt-1">{isOpen ? <Minus size={16} /> : <Plus size={16} />}</span>
      </button>`}
      {/* the answer */}
      ${over.panel ?? '<div className={`overflow-hidden transition-all ${isOpen ? "max-h-[600px] pb-6" : "max-h-0"}`}><div className="prose">{row.answer}</div></div>'}
    </div>
  )
}
export function Questions() {
  const [openIndex, setOpenIndex] = useState(${over.state ?? "0"})
  return <section>{rows.map((row, i) => <Row key={i} row={row} isOpen={openIndex === i} onToggle={() => ${over.press ?? "setOpenIndex(openIndex === i ? null : i)"}} />)}</section>
}`
const icon = (classes: string) => `<svg class="${classes}" width="16" height="16"><path d="M0 0"/></svg>`
/** The icon of the closed part and that of the open one, as native HTML says it. */
const signs = icon("group-open/part:hidden") + icon("hidden group-open/part:block")
const faqHtml = (panel: string, open = 0) => `<section>${asked.map(([ask, answer], i) => `<div class="border-b"><details class="group/part" name="opens-1"${i === open ? " open" : ""}>
  <summary class="flex w-full py-6"><span class="text-lg" style="font-weight: ${i === open ? 600 : 400}">${ask}</span><span class="mt-1">${signs}</span></summary>
  <div class="${panel}"><div class="prose"><p>${answer}</p></div></div></details></div>`).join("")}</section>`

describe("parts that open and close by the state of the section", () => {
  it("are one native group: one open at a time, the first at the start, without the height caps, and every answer is read", () => {
    const { list, lost } = reading(faqReact())
    expect(facts(list, true)).toEqual(facts(html(faqHtml("overflow-hidden transition-all pb-6")), true))
    expect(list.elements.flatMap(({ part }) => part ?? [])).toEqual([true, false, false].map(open => ({ open, group: "opens-1" })))
    expect(wordsOf(list)).toEqual(asked.flatMap(([ask, answer]) => [ask, answer.replace(/<\/?em>/g, "")]))
    // Each icon shows in some row, and the click still works.
    expect([list.leftOut, lost]).toEqual([[], []])
  })

  it.each([
    ["drawn only when it is open, with all closed at the start", { state: "null", panel: '{isOpen && <div className="pb-6"><div className="prose">{row.answer}</div></div>}' }, "pb-6"],
    ["closed with the hidden attribute, by a function of the state before", { state: "null", press: "setOpenIndex(was => was === i ? null : i)", panel: '<div hidden={!isOpen} className="pb-6"><div className="prose">{row.answer}</div></div>' }, "pb-6"],
  ])("also where the panel is %s", (_case, over, panel) => {
    expect(facts(reading(faqReact(over)).list, true)).toEqual(facts(html(faqHtml(panel, -1)), true))
  })

  // Real case: questions with a plus that becomes a minus when the answer opens.
  describe("with an icon that changes when the part opens", () => {
    const part = (sign: string, start = "false") => reading(`import { useState } from "react"
import { Plus, Minus, X as Close } from "lucide-react"
export default function Ask() { const [open, setOpen] = useState(${start})
  return <section><button aria-expanded={open} onClick={() => setOpen(!open)}><b>When?</b>${sign}</button>{open && <p>At nine.</p>}</section> }`)
    const iconsOf = ({ list }: ReturnType<typeof reading>) => list.elements.filter(({ tag }) => tag === "svg").map(({ classes }) => classes.join(" "))
    const hiddenOf = ({ list }: ReturnType<typeof reading>) => list.leftOut.map(({ detail }) => detail)
    const pair = ["group-open/part:hidden", "hidden group-open/part:block"]

    it.each([
      ["two icons of a package", "{open ? <Minus size={16} /> : <Plus size={16} />}"],
      ["two conditions side by side", "{open && <Minus />}{!open && <Plus />}"],
      ["two drawings of the paste, in a tag", '<span>{open ? <svg viewBox="0 0 9 9"><path d="M2 2h3" /></svg> : <svg viewBox="0 0 9 9"><path d="M1 1h2" /></svg>}</span>'],
      ["a tag of its own around each", "{open ? <i><Minus /></i> : <i><Plus /></i>}"],
      ["a name that the state chooses", "{[open ? Minus : Plus].map((Sign, i) => <Sign key={i} />)}"],
    ])("both stay, and nothing is named as left out: %s", (_case, sign) => {
      for (const start of ["false", "true"]) {
        const read = part(sign, start)
        expect([iconsOf(read), hiddenOf(read)]).toEqual([pair, []])
        expect(read.list.elements.find(({ tag }) => tag === "details")).toMatchObject({ classes: ["group/part"], part: { open: start === "true" } })
        // The first of the two is the one of the closed part.
        expect(read.code.indexOf("group-open/part:hidden")).toBeLessThan(read.code.indexOf("hidden group-open/part:block"))
      }
    })

    it("keeps the classes of each, and gives the open one its own way to stand in a line", () => {
      expect(iconsOf(part('{open ? <Close className="inline size-4" /> : <Plus className="size-5" />}'))).toEqual(["size-5 group-open/part:hidden", "size-4 hidden group-open/part:inline"])
    })

    it.each([
      ["the same icon twice", "{open ? <Plus size={16} /> : <Plus size={16} />}", 1, ["Plus"]],
      ["the same icon that turns", '<Plus className={open ? "rotate-45" : ""} />', 1, []],
      ["an icon that only the open part has", "{open && <Minus />}", 0, ["Minus"]],
      ["other tags around the two", "{open ? <i><Minus /></i> : <b><Plus /></b>}", 1, ["i"]],
      ["an icon that phones do not show", '{open ? <Minus className="hidden md:block" /> : <Plus />}', 1, ["Minus"]],
    ])("stays as at the start, with the same names of what is left out: %s", (_case, sign, icons, names) => {
      const read = part(sign)
      expect([iconsOf(read).length, iconsOf(read).join().includes("group-open"), hiddenOf(read)]).toEqual([icons, false, names])
      expect(read.list.elements.find(({ tag }) => tag === "details")!.classes).toEqual([])
    })

    it("still names words of the open part that are not copied, beside icons that are", () => {
      const read = part('<i>{open ? "Hide" : "Show"}</i>{open ? <Minus /> : <Plus />}')
      expect([iconsOf(read), wordsOf(read.list), hiddenOf(read)]).toEqual([pair, ["When?", "Show", "At nine."], ['"Hide"']])
      const together = part("{open ? <i><Minus /> Hide</i> : <i><Plus /> Show</i>}")
      expect([iconsOf(together), hiddenOf(together)]).toEqual([pair, ["i"]])
    })
  })

  it("open on their own when each has its own state", () => {
    const { list } = reading(`import { useState } from "react"
const Row = ({ ask, children }) => { const [open, setOpen] = useState(false); const toggle = () => { setOpen(!open) }
  return <><button aria-expanded={open} onClick={toggle}>{ask}</button>{open && <p>{children}</p>}</> }
export default () => <div><Row ask="When?">At nine.</Row><Row ask="Where?">At the pier.</Row></div>`)
    expect([wordsOf(list), list.elements.flatMap(({ part }) => part ?? [])]).toEqual([["When?", "At nine.", "Where?", "At the pier."], [{ open: false }, { open: false }]])
  })

  it("also where the panel is a constant of the component", () => {
    const code = faqReact({ state: "null", panel: "{answer}" }).replace("  return (\n", '  const answer = isOpen && <div className="pb-6"><div className="prose">{row.answer}</div></div>\n  return (\n')
    const { list } = reading(code)
    expect([facts(list, true), list.leftOut.map(({ detail }) => detail)]).toEqual([facts(html(faqHtml("pb-6", -1)), true), []])
    // A click that is not certain: the answers of the rows that are closed are not lost without a word.
    expect(refusal(code.replace("useState(null)", "useState(0)").replace("setOpenIndex(openIndex === i ? null : i)", "setOpenIndex(i)"))).toMatchObject({ code: "unread", name: "&&" })
  })

  it("keep their words, as they look at the start, where the click does more or something else", () => {
    for (const press of ["{ setOpenIndex(openIndex === i ? null : i); track(i) }", "setOpenIndex(i)", "scrollTo(i)"]) {
      const { list } = reading(faqReact({ press }))
      expect([wordsOf(list).length, list.elements.some(({ part }) => part)]).toEqual([6, false])
    }
  })

  it.each([
    ["the click does something else", { press: "setOpenIndex(i)", panel: "{isOpen && <div>{row.answer}</div>}" }],
    ["the click does something else and all are closed", { state: "null", press: "setOpenIndex(i)", panel: "{isOpen && <div>{row.answer}</div>}" }],
    ["two parts open", { panel: "{isOpen && <><h4>Answer</h4>{row.answer}</>}" }],
    ["no button opens it", { row: "<h3 onClick={onToggle}>{row.ask}</h3>", panel: "{isOpen && <div>{row.answer}</div>}" }],
  ])("are refused by name, never read without an answer, where %s", (_case, over) => {
    expect(refusal(faqReact(over))).toMatchObject({ code: "unread", name: "&&" })
  })

  it("are refused where one state would open two of them at once", () => {
    const twice = faqReact().replace("<section>", "<section>{rows.map((row, i) => <Row key={i} row={row} isOpen={openIndex === i} onToggle={() => setOpenIndex(openIndex === i ? null : i)} />)}")
    expect(refusal(twice)).toMatchObject({ code: "unread", name: "aria-expanded" })
  })

  it("are refused where the state picks the row that shows: the other rows would be lost without a word", () => {
    const tabs = `import { useState } from "react"
const rows = [{ ask: "Rent", answer: "By the day." }, { ask: "Buy", answer: "In spring." }]
export default function Tabs() { const [active, setActive] = useState(0)
  return <section>{rows.map((row, i) => <button key={i} onClick={() => setActive(i)}>{row.ask}</button>)}
    <p>{rows[active].answer}</p></section> }`
    expect(refusal(tabs)).toEqual({ code: "unread", name: "rows[active]", line: 5 })
    // "Show more" shows the first rows only.
    const more = tabs.replace("<p>{rows[active].answer}</p>", "{rows.slice(0, active).map((row, i) => <p key={i}>{row.answer}</p>)}")
    expect(refusal(more)).toMatchObject({ code: "unread", name: ".slice", line: 5 })
  })

  it("are not meant where one message waits for a click: it stays a hidden part with a name", () => {
    const { list } = reading(`import { useState } from "react"
export default function Ask() { const [sent, setSent] = useState(false)
  return <section><h2>Ask us</h2><button onClick={() => setSent(true)}>Call me</button>{sent && <p>We call you today.</p>}</section> }`)
    expect([wordsOf(list), list.leftOut]).toMatchObject([["Ask us", "Call me"], [{ code: "hidden-part", detail: "p" }]])
  })

  it("leave a menu and a layer over the page as they were: named as a hidden part", () => {
    const menu = (button: string, panel: string) => `import { useState } from "react"
export default function Top() { const [open, setOpen] = useState(false)
  return <header><h2>Boats</h2><button aria-expanded={open} onClick={() => setOpen(!open)}>${button}</button>{open && ${panel}}</header> }`
    for (const panel of ['<ul><li><a href="/a">Tours</a></li></ul>', '<div className="absolute top-8"><p>All our tours</p></div>', "<nav><p>All our tours</p></nav>"]) {
      const { list } = reading(menu("Tours by month", panel))
      expect([list.elements.some(({ tag }) => tag === "details"), list.leftOut.map(({ code }) => code)]).toEqual([false, ["hidden-part"]])
    }
  })
})

it("keeps the line breaks of a text where its tag shows them", () => {
  const { list, code } = reading('export default () => <div><h1 className="whitespace-pre-line text-5xl">{"The boat is not late.\\nIt is out at sea."}</h1><p>{"One\\nline"}</p></div>')
  expect(facts(list)).toEqual(facts(html('<div><h1 class="whitespace-pre-line text-5xl">The boat is not late.<br>It is out at sea.</h1><p>One line</p></div>')))
  expect(facts(html(code))).toEqual(facts(list))
})

describe("the HTML that AI reads", () => {
  it("gives the same list as the React tree", () => {
    for (const code of [faqReact(), `import { Star } from "lucide-react"
export default () => <section className="p-4"><h1>Boats {"&"} ropes</h1><p>Out at <strong>nine</strong>, back by <a href="/map">noon</a>.<br /></p>
  <Star className="size-4" aria-hidden="true" /><svg viewBox="0 0 24 24" className="h-6" strokeWidth={2}><path fillRule="evenodd" d="M4 4h16" /></svg>
  <img src="https://placehold.co/800x600" alt="A boat" width={400} /><div hidden><p>Closed</p></div><button onClick={go}>Book</button></section>`]) {
      const { code: written, list } = reading(code)
      expect(facts(html(written), true)).toEqual(facts(list, true))
    }
  })

  // Real case: <Plus size={16} />, which was 24 px wide in the block.
  it("says the size of an icon of a package as width and height, and leaves an own drawing as it is", () => {
    const { code } = reading(`import { Star } from "lucide-react"
export default () => <p>Boats <Star size={16} /><Star size="1em" width={20} /><Star className="size-4" /><svg size={16} viewBox="0 0 9 9"><path d="M1 1h2" /></svg></p>`)
    expect(code.match(/<svg[^>]*>/g)!).toEqual(['<svg width="16" height="16">', '<svg width="20" height="1em">', '<svg class="size-4">', '<svg viewBox="0 0 9 9">'])
  })

  it("never makes a tag, an attribute or a script of the words and values of the paste", () => {
    const { code, list } = reading(`export default () => <p title={'" onclick="run()'} className={'a"><b>'}>{"</p><script>run()</script><!-- &lt;"}</p>`)
    expect(code).toBe('<p title="&quot; onclick=&quot;run()" class="a&quot;&gt;&lt;b&gt;"\n>&lt;/p&gt;&lt;script&gt;run()&lt;/script&gt;&lt;!-- &amp;lt;</p>')
    expect(wordsOf(html(code))).toEqual(wordsOf(list))
  })
})

it("writes no name of an attribute that holds a comment or a space: it could become a tag", () => {
  for (const tag of ['<p data-x /* ><b>hi</b> */ :y="z">X</p>', '<p>X <svg viewBox="0 0 9 9" data-x /* ><b>hi</b> */ :y="z"><path d="M1 1h2" /></svg></p>', '<p data-x : y="z">X</p>'])
    expect(refusal(`export default () =>\n  ${tag}`)).toEqual({ code: "unread", name: "data-x", line: 2 })
  expect(reading('export default () => <p data-x="1" xml:lang="fr">X</p>').code).toContain('data-x="1"')
})

it("names what the reader left out: a form, a loose field, a click that no button has, a video", () => {
  const { lost, list } = reading(`export default () => <section>
<div onClick={open}><h2>Boats</h2></div>
<form onSubmit={send}><p>Name</p></form>
<button onClick={go}>Book</button>
<video src="/a.mp4" /><iframe src="https://www.google.com/maps/embed?pb=1" />
<select /></section>`)
  expect(lost.map(({ key, value, place }) => [key, value, place.line])).toEqual([["click", "Boats", 2], ["form", undefined, 3], ["video", undefined, 5], ["map", undefined, 5], ["form", undefined, 6]])
  // The comparison of the block names the click of a button itself.
  expect(list.elements.find(({ tag }) => tag === "button")).toMatchObject({ clicks: true })
})

describe("a function of the paste that chooses an icon", () => {
  const tick = '<svg viewBox="0 0 20 20" className="w-5"><path d="M1 1h2" /></svg>'
  const dash = '<svg viewBox="0 0 24 24" className="w-6"><path d="M2 2h3" /></svg>'
  const plans = (mark: string, cell = "{mark(row.kind)}") => `${mark}
const rows = [{ name: "Life vests", kind: "yes" }, { name: "Fuel", kind: "no" }]
export default () => <ul>{rows.map(row => <li key={row.name}>${cell}<p>{row.name}</p></li>)}</ul>`
  const seen = (code: string) => reading(code).list.items.map(({ kind, value }) => value || kind)

  it("gives the icon that the data chooses, and the list of the HTML twin", () => {
    const mark = `const mark = (kind) => {\n  switch (kind) {\n    case "yes": return (${tick})\n    case "no": return ${dash}\n    default: return <>No icon</>\n  }\n}`
    const twin = `<ul>${[["Life vests", tick], ["Fuel", dash]].map(([name, icon]) => `<li>${icon!.replace("className", "class")}<p>${name}</p></li>`).join("")}</ul>`
    expect(facts(reading(plans(mark)).list)).toEqual(facts(html(twin)))
    // Also as a tag, and where the data holds the icon.
    const tag = mark.replace("const mark = (kind) =>", "function Mark({ kind })")
    expect(facts(reading(plans(tag, "<Mark kind={row.kind} />")).list)).toEqual(facts(html(twin)))
    expect(seen(plans(mark).replace('kind: "yes"', 'icon: mark("yes")').replace("{mark(row.kind)}", "{row.icon}"))).toEqual(["icon", "Life vests", "Fuel"])
  })

  it.each([
    ["switch", `function mark(kind) { switch (kind) { case "yes": return ${tick}; default: return <span>Not included</span> } }`],
    ["if", `function mark(kind) { if (kind === "yes") return ${tick}; return "Not included" }`],
    ["? :", `const mark = kind => kind === "yes" ? ${tick} : <>Not included</>`],
  ])("keeps the words that the data chooses instead of an icon: %s", (_case, mark) => {
    expect(seen(plans(mark))).toEqual(["icon", "Life vests", "Not included", "Fuel"])
  })

  it("is an icon where the paste does not decide which one, and is refused with its line where words are possible", () => {
    const unknown = (mark: string) => plans(mark, "\n{mark(stock[row.name])}")
    for (const mark of [`const mark = kind => kind ? ${tick} : ${dash}`, `const mark = kind => kind && ${tick}`, `const Check = () => ${tick}\nconst mark = kind => { if (kind) return <Check />; return null }`,
      `import { Check, Minus } from "lucide-react"\nconst mark = kind => kind ? <Check /> : <Minus />`]) expect(seen(unknown(mark))).toEqual(["icon", "Life vests", "icon", "Fuel"])
    expect(seen(plans(`const Mark = ({ kind }) => kind ? ${tick} : ${dash}`, "<Mark kind={stock[row.name]} />"))).toEqual(["icon", "Life vests", "icon", "Fuel"])
    expect(refusal(unknown(`const mark = kind => kind ? ${tick} : "Not included"`))).toEqual({ code: "unread", name: "mark", line: 4 })
  })

  it.each([
    ["words", '<svg viewBox="0 0 9 9"><text>Sale</text></svg>'],
    ["words as an attribute", '<svg viewBox="0 0 9 9" children="Price" />'],
    ["an unknown spread", '<svg viewBox="0 0 9 9" {...more} />'],
    ["HTML of its own", '<svg viewBox="0 0 9 9" dangerouslySetInnerHTML={{ __html: "<text>Sale</text>" }} />'],
  ])("is refused where any drawing that may show has %s, whatever its place", (_case, drawing) => {
    for (const [one, two] of [[tick, drawing], [drawing, tick]])
      expect(refusal(plans(`const mark = kind => kind ? ${one} : ${two}`, "\n{mark(stock[row.name])}"))).toMatchObject({ code: "unread", line: 4 })
  })

  it("stays an icon when its class or its shape cannot be read, and is refused when its look, its place or its name cannot", () => {
    const drawing = (more: string) => `export default () => <p>Fuel <svg viewBox="0 0 9 9" ${more}><path d="M1 1h2" /></svg></p>`
    expect(seen(drawing("className={size} strokeWidth={width}"))).toEqual(["Fuel", "icon"])
    for (const more of ["style={look}", "hidden={off}", "aria-label={name}"]) expect(refusal(drawing(more))).toMatchObject({ code: "unread" })
  })

  it("is not meant where a function does other work first, or gives words only", () => {
    expect(refusal(plans(`const mark = kind => { track(kind); return ${tick} }`))).toMatchObject({ code: "unread", name: "mark" })
    expect(refusal(plans('const mark = kind => kind === "yes" ? "New" : "Old"'))).toMatchObject({ code: "unread", name: "mark" })
  })
})

describe("a section and the lines that use it in one text", () => {
  const offer = `import { Check } from "lucide-react"

export function Offer({ title, rows }) {
  return (
    <section><h2>{title}</h2>
      {rows.map(row => <p key={row}>{row}</p>)}
    </section>
  )
}
`
  const plain = 'export default function Band() {\n  return <section><h2>Have a project?</h2></section>\n}\n'
  const lines = '        <Offer\n          title="Spring"\n          rows={["One", "Two"]}\n        />\n'
  const page = `import { Offer } from "./offer"\nimport { Contact } from "./contact"\n\nexport default function App() {\n  return <Home />\n}\nfunction Home() {\n  return <main><h1>Boats</h1>\n${lines}<Contact /></main>\n}\n`
  const parts = (text: string) => { const { code, use } = splitUse(text); return [code, use] as const }
  const spring = ["Spring", "One", "Two"]

  it.each([
    ["its lines with their spaces", lines],
    ["a comment above", `    // from App.tsx\n${lines}`],
    ["a comment in braces above and below", `    {/* the offer */}\n${lines}    {/* end */}\n`],
    ["the whole page, which shows more", page],
    ["the lines in a tag of the page", `<main className="p-4">\n${lines}</main>`],
    ["the page draws the section behind a condition", `import { useState } from "react"\nimport { Offer } from "./offer"\nexport default function App() {\n  const [page] = useState("home")\n  return <main>{page === "home" && (<>\n${lines}<Contact /></>)}</main>\n}\n`],
  ])("are read together: %s", (_case, use) => {
    for (const text of [`${offer}\n${use}`, `${offer}\n${use}`.replace(/\n/g, "\r\n")]) {
      const [code, below] = parts(text)
      const { list } = reading(code, below)
      expect(wordsOf(list)).toEqual(spring)
      // A place is a place of the whole text.
      const { start, end, line } = list.items[0]!.place
      expect([text.slice(start, end), text.split("\n")[line - 1]]).toEqual(["Spring", expect.stringContaining('title="Spring"')])
    }
    expect(wordsOf(reading(offer, use).list)).toEqual(spring)
  })

  it.each([
    ["an arrow function", "export const Offer = ({ title }) => (\n  <h2>{title}</h2>\n)\n"],
    ["a name that is exported last", "const Offer = ({ title }) => <h2>{title}</h2>\n\nexport default Offer\n"],
    ["a list of exports", "function Offer({ title }) { return <h2>{title}</h2> }\nexport { Offer }\n"],
  ])("are read together below %s without a semicolon", (_case, section) => {
    expect(wordsOf(reading(...parts(`${section}<Offer title="Spring" />`)).list)).toEqual(["Spring"])
  })

  it("are all the section when nothing below it uses it: it says which values it needs", () => {
    expect(parts(offer)).toEqual([offer, ""])
    expect(refusal(...parts(`${offer}// end\n`))).toMatchObject({ code: "values", name: "Offer", values: [{ name: "title" }, { name: "rows" }], line: 3 })
    expect(refusal(...parts(`${offer}\n<Other title="Spring" />`))).toMatchObject({ code: "uses", name: "Offer", places: [] })
    expect(refusal(...parts(`${offer}\n<Offer title=`))).toMatchObject({ code: "syntax", line: 11 })
    // A fault in the use has its own line, also in the first tag.
    expect(refusal(...parts(`${offer}\n<Offer {...values} />`))).toMatchObject({ code: "unread", name: "values", line: 11 })
  })

  it("need exactly one use, also when the section takes no values", () => {
    expect(wordsOf(reading(...parts(`${plain}\n  <Band />`)).list)).toEqual(["Have a project?"])
    expect(refusal(...parts(`${plain}\n<Band />\n<Band />`))).toMatchObject({ code: "uses", name: "Band", places: [{ line: 5 }, { line: 6 }] })
    expect(refusal(plain, "<Band />\n<Band />")).toMatchObject({ code: "uses", name: "Band", places: [{ line: 1 }, { line: 2 }] })
    expect(refusal(...parts(`${offer}\n${lines}${lines}`))).toMatchObject({ code: "uses", places: [{ line: 11 }, { line: 15 }] })
  })

  // "Please paste one block at a time."
  it.each([
    ["words", "<p>Second</p>"],
    ["another section", '<Other title="Summer" />'],
    ["a component that nothing uses", "function Other() { return <p>Second</p> }"],
  ])("are several blocks when the use has %s beside it", (_case, more) => {
    expect(refusal(...parts(`${offer}\n${lines}${more}`))).toMatchObject({ code: "several", line: 15 })
    expect(refusal(offer, `${lines}${more}`)).toMatchObject({ code: "several", line: 5 })
    expect(refusal(plain, `<Band />\n${more}`)).toMatchObject({ code: "several", line: 2 })
  })

  it("are several blocks when a second section stands below the first one", () => {
    const second = 'import { Check } from "lucide-react"\nexport default function Other() {\n  return <p>Second</p>\n}\n'
    for (const text of [plain + second, offer + second, `${offer}${second}<Offer title="Spring" rows={[]} />`]) expect(refusal(...parts(text))).toMatchObject({ code: "several" })
    expect(refusal(...parts(`${plain}<p>Second</p>`))).toMatchObject({ code: "several", line: 4 })
    expect(refusal("<section><h2>One</h2></section>", second)).toMatchObject({ code: "several", line: 2 })
    expect(refusal("export const One = () => <p>One</p>\nexport const Two = () => <p>Two</p>")).toEqual({ code: "several", line: 2 })
    expect(refusal("export default () => <p>One</p>\nfunction Two() { return <p>Two</p> }")).toEqual({ code: "several", line: 2 })
    // Parts that the section draws, also through another one, are one block.
    expect(wordsOf(reading("export default () => <Two />\nexport const Two = () => <p>Two <Three /></p>\nconst Three = () => <b>Three</b>").list)).toEqual(["Two Three"])
  })
})
