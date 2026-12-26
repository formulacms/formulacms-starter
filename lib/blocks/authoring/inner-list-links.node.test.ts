// Release 0.5.5 step 3.1: a link with its label in a row of an inner list. The label and the
// address must come from the same row at every level. Every block here is written by hand.
import { readFile, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { group, image, link, list, richText, text } from "@/convex/lib/blocks/primitives"
import { none, external, rowKey, bound, words, anchor, rows, pair, listOf, destination, unproven, renderer, drawn, saveBlock, duplicateSaved } from "@/test-utils/link-blocks"
import { blockPaths } from "../../site/paths"
import { compareBlock } from "./code/compare-block"
import { readContentList } from "./code/content-list"
import { loadCurrentBlockDefinition } from "./despec"
import { sampleFieldGaps } from "./factory-policy"
import { previewBlockSpecPersistence } from "./persist"
import { readManifest } from "./registration"
import { validateRendererBindings } from "./renderer-binding-rule"
import { aiRendererResult } from "./renderer-expression-rule"
import type { BlockSpec, FieldSpec } from "./scaffold"

// A real team section: three teams, seven people with a picture, a name and a link.
// The paste draws an icon in the link; here it holds visible words (an icon alone is a later step).
const staff = [
  { name: "Design", people: [["Dana Okafor", "Head of Design"], ["Priya Raman", "Product Designer"]] },
  { name: "Engineering", people: [["Marcus Bell", "Staff Engineer"], ["Leah Lindqvist", "Engineering Manager"], ["Samir Haddad", "Frontend Engineer"]] },
  { name: "Support", people: [["Tomás Herrera", "Support Lead"], ["Amara Nwosu", "Customer Success"]] },
]
const titled = (role: object): FieldSpec => ({ kind: "richText", config: { contract: "title", heading: role } as never })
const teamSpec: BlockSpec = {
  type: "team-links", label: "Team links", description: "Teams, each with its people.", icon: "Users", group: "misc",
  coverage: [destination("primary.teams[].people[].link1")],
  primary: { kind: "group", fields: {
    heading: titled({ role: "blockTitle" }), intro: { kind: "text" },
    teams: listOf({
      name: titled({ role: "itemTitle", parent: "primary.heading" }), size: { kind: "text" },
      people: listOf({ photo: { kind: "image" }, name: { kind: "text" }, job: { kind: "text" }, ...pair(1) }),
    }),
  } },
  preview: { primary: {
    heading: "Small teams, clear owners", intro: "Each department has a lead you can talk to directly.",
    teams: staff.map(({ name, people }) => ({ name, size: `${people.length} people`,
      people: people.map(([person, job]) => ({ photo: { ...image().default, alt: "" }, name: person, job, link1Label: "View profile", link1: none })) })),
  } },
}
const team = "primary.teams[${index0}]."
const person = `${team}people[\${index1}].`
const teamBody = `<section className="mx-auto max-w-7xl px-4 py-12"><div className="grid gap-12"><div><RichText ${bound("primary.heading", "text-2xl font-semibold")} />` +
  `${words("primary.intro", "p", "mt-4 text-gray-700")}</div><ul className="space-y-10">${rows(0, "primary", "teams", "",
    `<div className="flex justify-between"><RichText ${bound(`${team}name`, "font-semibold")} />${words(`${team}size`, "p", "text-sm")}</div>` +
    `<ul className="divide-y">${rows(1, "item0", "people", "flex gap-4", `<KitImage ${bound(`${person}photo`, "size-12 rounded-full")} placeholderSize="48x48" />` +
      `<div className="min-w-0">${words(`${person}name`, "p", "font-medium")}${words(`${person}job`, "p", "text-sm")}</div>${anchor("item1", 1, person, "text-gray-700")}`)}</ul>`)}</ul></div></section>`
    .replaceAll(' className=""', "")

// Three levels, with a link in every row and two links for a person.
const officeSpec: BlockSpec = {
  type: "office-links", label: "Office links", description: "Offices, their teams and people.", icon: "Users", group: "misc",
  coverage: ["primary.offices[].link1", "primary.offices[].teams[].link1", "primary.offices[].teams[].people[].link1", "primary.offices[].teams[].people[].link2"].map(destination),
  primary: { kind: "group", fields: { offices: listOf({ ...pair(1), teams: listOf({ ...pair(1), people: listOf({ ...pair(1), ...pair(2) }) }) }) } },
}
const officeRows = (address: (id: string) => object) => {
  const linked = (id: string, n = 1) => ({ [`link${n}Label`]: `${id}/${n}`, [`link${n}`]: address(`${id}/${n}`) })
  return { offices: [[2, 1], [3], [1, 2, 1]].map((teams, o) => ({ ...linked(`o${o}`), teams: teams.map((people, t) => ({ ...linked(`o${o}t${t}`),
    people: Array.from({ length: people }, (_, p) => ({ ...linked(`o${o}t${t}p${p}`), ...linked(`o${o}t${t}p${p}`, 2) })) })) })) }
}
const own = (id: string) => external(`https://staff.test/${id}`)
officeSpec.preview = { primary: officeRows(() => none) }
const office = "primary.offices[${index0}]."
const officeTeam = `${office}teams[\${index1}].`
const colleague = `${officeTeam}people[\${index2}].`
const innermost = `<ul className="grid">${rows(2, "item1", "people", "p-1", `<div className="flex">${anchor("item2", 1, colleague)}</div>${anchor("item2", 2, colleague)}`)}</ul>`
const officeBody = `<section className="py-8"><ul className="grid">${rows(0, "primary", "offices", "p-4", anchor("item0", 1, office) +
  `<div className="mt-2"><ul className="grid">${rows(1, "item0", "teams", "p-2", anchor("item1", 1, officeTeam) + innermost)}</ul></div>`)}</ul></section>`

describe("case 1: a link in a row of an inner list", () => {
  it("accepts three teams with different numbers of people, each with a link", async () => {
    expect(aiRendererResult(teamBody, teamSpec.primary.fields)).toEqual({ refused: [] })
    expect(renderer(teamSpec, teamBody).validate()).toEqual([])
    await expect(previewBlockSpecPersistence(teamSpec, { rendererBody: teamBody })).resolves.toMatchObject({ type: "team-links", unrenderedFields: [] })
  })

  it("draws the label of each person with the address of that person", () => {
    const { render } = renderer(teamSpec, teamBody)
    const { teams } = teamSpec.preview!.primary as { teams: { people: { name: string }[] }[] }
    const names = teams.map(({ people }) => people.map(({ name }) => name))
    // One person without an address, as a site owner leaves it, does not move the addresses of the others.
    const filled = teams.map(entry => ({ ...entry, people: entry.people.map(p => ({ ...p, link1Label: `About ${p.name}`,
      link1: p.name === "Leah Lindqvist" ? none : own(encodeURI(p.name)) })) }))
    const expected = names.flat().map(name => [`About ${name}`, name === "Leah Lindqvist" ? undefined : `https://staff.test/${encodeURI(name)}`])
    expect(expected).toHaveLength(7)
    expect(drawn(render({ ...teamSpec.preview!.primary as object, teams: filled }))).toEqual(expected)
    // Another order of the teams and of the people of one team: each address goes along.
    const moved = [filled[2]!, { ...filled[1]!, people: [...filled[1]!.people].reverse() }, filled[0]!]
    expect(drawn(render({ ...teamSpec.preview!.primary as object, teams: moved })))
      .toEqual([...expected.slice(5), ...expected.slice(2, 5).reverse(), ...expected.slice(0, 2)])
    // Without an address: nothing on the public page, "#" only in the preview of the Block editor.
    expect(drawn(render(teamSpec.preview!.primary as object, { previewLinklessButtons: true }))).toEqual(Array(7).fill(["View profile", "#"]))
  })

  it("accepts three levels with a link in every row, and draws each label with its own address", async () => {
    expect(aiRendererResult(officeBody, officeSpec.primary.fields)).toEqual({ refused: [] })
    const { validate, render } = renderer(officeSpec, officeBody)
    expect(validate()).toEqual([])
    expect(validate(officeRows(own))).toEqual([])
    await expect(previewBlockSpecPersistence(officeSpec, { rendererBody: officeBody })).resolves.toMatchObject({ type: "office-links" })
    const links = drawn(render(officeRows(own)))
    expect(links).toHaveLength(29)
    for (const [label, address] of links) expect(address).toBe(`https://staff.test/${label}`)
    expect(new Set(links.map(([label]) => label)).size).toBe(29)
  })

  it("compares the link of an inner row with the paste", () => {
    const people = (entry: typeof staff[number], at: number) => entry.people.map(([name, job], i) => `<li class="flex gap-4"><img class="size-12 rounded-full" alt="" width="48" height="48" src="/person.jpg">
<div class="min-w-0"><p class="font-medium">${name}</p>\n<p class="text-sm">${job}</p></div>\n<a class="text-gray-700" href="/${at}/${i}"><span>View ${name}</span></a></li>`).join("\n")
    const paste = `<section class="mx-auto max-w-7xl px-4 py-12"><div class="grid gap-12"><div><h2 class="text-2xl font-semibold">Small teams, clear owners</h2>
<p class="mt-4 text-gray-700">Each department has a lead you can talk to directly.</p></div>\n<ul class="space-y-10">${staff.map((entry, at) =>
      `<li><div class="flex justify-between"><h3 class="font-semibold">${entry.name}</h3>\n<p class="text-sm">${entry.people.length} people</p></div>\n<ul class="divide-y">${people(entry, at)}</ul></li>`).join("\n")}</ul></div></section>`
    const read = readContentList(paste)
    if (!read.ok) throw new Error(read.refused.code)
    const sample = structuredClone(teamSpec.preview!.primary) as { teams: { people: { name: string; link1Label: string }[] }[] }
    for (const { people: each } of sample.teams) for (const p of each) p.link1Label = `View ${p.name}`
    const compare = (body: string) => compareBlock(read.list, { fields: teamSpec.primary.fields, sample, body })
    const right = compare(teamBody)
    expect(right).toMatchObject({ verdict: "no-fault-found", faults: [], notCompared: [], waiting: { links: 7 } })
    // Without the link, or with the label of the first person in every row, the comparison names it.
    const [whole] = /<a .*?<\/a>/.exec(teamBody)!
    expect(compare(teamBody.replace(whole!, words(`${person}link1Label`))).verdict).toBe("faults")
    expect(compare(teamBody.replace("people[${index1}].link1Label", "people[0].link1Label")).verdict).toBe("faults")
  })
})

describe("case 2: the label and the address must come from the same row", () => {
  const all = (from: string | RegExp, to: string) => (body: string) => body.replaceAll(from, to)
  const innerLabel = "`" + colleague + "link1Label`"
  const label = (path: string) => all(innerLabel, `\`primary.${path}.link1Label\``)
  const peopleMap = "Array.isArray(item1.people) && item1.people.map("
  const listOfPeople = (receiver: string) => all(peopleMap, `Array.isArray(${receiver}) && ${receiver}.map(`)
  const officesMap = "primary.offices.map("
  const link1 = anchor("item2", 1, colleague)
  const text1 = words(`${colleague}link1Label`)
  const li2 = innermost.slice(innermost.indexOf("<li "), innermost.indexOf("</li>") + 5)
  const inBlock = (statements: string, returned: string) => (body: string) =>
    body.replace(`(item2, index2) => (${li2})`, `(item2, index2) => { ${statements}; return ${returned} }`)
  const person1 = "primary.offices[].teams[].people[].link1"
  const office1 = "primary.offices[].link1"

  const cases: [string, (body: string) => string, string?][] = [
    ["a fixed index of the outer list", label("offices[0].teams[${index1}].people[${index2}]")],
    ["a fixed index of the list between", label("offices[${index0}].teams[0].people[${index2}]")],
    ["a fixed index of the inner list", label("offices[${index0}].teams[${index1}].people[0]")],
    ["the indexes of the two outer lists exchanged", label("offices[${index1}].teams[${index0}].people[${index2}]")],
    ["the indexes of the two inner lists exchanged", label("offices[${index0}].teams[${index2}].people[${index1}]")],
    ["one index at two levels", label("offices[${index0}].teams[${index2}].people[${index2}]")],
    ["an index name used again in the inner list", body => body.replaceAll("(item2, index2)", "(item2, index1)").replaceAll("index2", "index1")],
    ["a row name used again in the inner list", body => body.replaceAll("(item2, index2)", "(item1, index2)").replaceAll("item2", "item1")],
    ["the outer row name used again in the inner list", body => body.replaceAll("(item2, index2)", "(item0, index2)").replaceAll("item2", "item0")],
    ["other names for the row and the index", all(/\b(item|index)2\b/g, "$1Two")],
    ["the row key of another level", body => body.replace(rowKey(2), rowKey(1))],
    ["the address of the parent row", all("item2.link1", "item1.link1")],
    ["the address of the first person", all("item2.link1", "item1.people[0].link1")],
    ["the address read with the index", all("item2.link1", "item1.people[index2].link1")],
    ["the address of the other link of the row", all("item2.link1", "item2.link2")],
    ["one part of the address from the other link", all("blockLinkAttrs(item2.link1, ctx)?.target", "blockLinkAttrs(item2.link2, ctx)?.target")],
    ["the label of the parent row", label("offices[${index0}].teams[${index1}]")],
    ["the label of the other link", all(innerLabel, "`" + colleague + "link2Label`")],
    ["the people of the first team", listOfPeople("primary.offices[0].teams[0].people")],
    ["the people of the same team in the first office", listOfPeople("primary.offices[0].teams[index1].people")],
    ["the people read from the whole block", listOfPeople("primary.offices[index0].teams[index1].people")],
    ["a check on another list", all(peopleMap, "Array.isArray(item0.teams) && item1.people.map(")],
    [".slice on the inner list", all("item1.people.map(", "item1.people.slice(1).map(")],
    [".filter on the inner list", all("item1.people.map(", "item1.people.filter(Boolean).map(")],
    [".reverse on the inner list", all("item1.people.map(", "item1.people.slice().reverse().map(")],
    [".reverse on the list between", all("item0.teams.map(", "item0.teams.slice().reverse().map(")],
    [".reverse on the outer list", all(officesMap, "primary.offices.slice().reverse().map("), office1],
    [".slice on the outer list", all(officesMap, "primary.offices.slice(1).map("), office1],
    [".filter on the outer list", all(officesMap, "primary.offices.filter(Boolean).map("), office1],
    ["a second guard on the inner list", all(`{${peopleMap}`, `{ctx.locale && ${peopleMap}`)],
    ["a second guard on the outer list", all("{Array.isArray(primary.offices)", "{ctx.locale && Array.isArray(primary.offices)"), office1],
    ["a guard around the inner list", all(innermost, `{ctx.locale && ${innermost}}`)],
    ["a guard around the link", all(link1, `{!fields.isEmpty(${innerLabel}) && ${link1}}`)],
    ["a fragment around the inner list", all(innermost, `<>${innermost}</>`)],
    ["a fragment around the link", all(link1, `<>${link1}</>`)],
    ["a fragment around the row", all(`(${li2})`, `(<>${li2}</>)`)],
    ["a wrapper with a computed class", all(link1, `<div className={ctx.locale}>${link1}</div>`)],
    ["an alias of the row", body => inBlock("const colleague = item2", `(${li2})`)(body).replaceAll("item2.link1", "colleague.link1")],
    ["an address kept in a const", body => inBlock("const { href } = blockLinkAttrs(item1.link1, ctx) ?? {}", `(${li2})`)(body)
      .replace("<a href={blockLinkAttrs(item2.link1, ctx)?.href ??", "<a href={href ??")],
    ["a row held in a const", inBlock(`const row = (${li2})`, "row")],
    ["the label drawn twice in the link", all(text1, text1 + text1)],
    ["the label drawn again beside the link", all(link1, link1 + text1)],
    ["the label drawn away from its link", all(`${text1}</a>`, `</a>${text1}`)],
    ["a link without its label", all(text1, "")],
    ["the link drawn twice", all(link1, link1 + link1)],
    ["the inner list drawn twice", all(innermost, innermost + innermost)],
    ["an address without the rule for the preview", all('blockLinkAttrs(item2.link1, ctx)?.href ?? (ctx.previewLinklessButtons ? "#" : void 0)', "blockLinkAttrs(item2.link1, ctx)?.href")],
  ]
  it.each(cases)("refuses %s, with an empty and with a filled sample", async (_case, change, place = person1) => {
    const hostile = change(officeBody)
    expect(hostile).not.toBe(officeBody)
    const { validate } = renderer(officeSpec, hostile)
    expect(validate().join("\n")).toContain(unproven(place))
    expect(validate(officeRows(own)).join("\n")).toContain(unproven(place))
    await expect(previewBlockSpecPersistence(officeSpec, { rendererBody: hostile })).rejects.toThrow()
  })

  it("refuses the outer list read through an alias", () => {
    const { source, validate } = renderer(officeSpec, officeBody, code => code.replace("const content =", "const offices = primary.offices\n  const content =")
      .replace("{Array.isArray(primary.offices) && primary.offices.map(", "{Array.isArray(offices) && offices.map("))
    expect(source).toContain("(offices) && offices.map(")
    for (const place of [office1, person1]) expect(validate().join("\n")).toContain(unproven(place))
  })

  it("refuses the label of another list with the same names", () => {
    const fields = { teams: listOf({ people: listOf(pair(1)) }), others: listOf({ people: listOf(pair(1)) }) }
    const spec: BlockSpec = { ...officeSpec, type: "two-lists", primary: { kind: "group", fields }, coverage: ["teams", "others"].map(name => destination(`primary.${name}[].people[].link1`)) }
    const part = (name: string, labels = name) => `<ul>${rows(0, "primary", name, "p-1", `<ul>${rows(1, "item0", "people", "p-1", anchor("item1", 1, `primary.${labels}[\${index0}].people[\${index1}].`))}</ul>`)}</ul>`
    const sample = Object.fromEntries(Object.keys(fields).map(name => [name, [{ people: [{ link1Label: "Profile", link1: none }] }]]))
    const read = (body: string) => renderer(spec, `<section>${body}</section>`).validate(sample).join("\n")
    expect(read(part("teams") + part("others"))).toBe("")
    expect(read(part("teams", "others") + part("others", "teams"))).toContain(unproven("primary.teams[].people[].link1"))
  })
})

describe("case 3: an inner link without address or label in the sample", () => {
  const row = { link1Label: text(), link1: link({ pairsWith: "link1Label" }) }
  // The same row at the first, the second and the third level.
  const levels = [1, 2, 3].map(depth => {
    let fields: Record<string, ReturnType<typeof group> | ReturnType<typeof list> | (typeof row)[keyof typeof row]> = row
    let place = ""
    for (let i = 0; i < depth; i++) [fields, place] = [{ rows: list(group(fields as never)) }, `rows[].${place}`]
    const nest = (value: object, at = depth): object => at ? { rows: [nest(value, at - 1)] } : value
    return { depth, primary: group(fields as never), pattern: `primary.${place}link1`, nest }
  })
  it.each(levels)("gets the same answer at level $depth", ({ depth, primary, pattern, nest }) => {
    const covered = { primary, coverage: [{ path: pattern, status: "structural" }] }
    const gaps = (value: object, def: object = covered) => sampleFieldGaps(def as never, { id: "b", type: "b", enabled: true, primary: nest(value) as never }).map(gap => gap.path)
    const place = `primary.${"rows.0.".repeat(depth)}link1`
    expect(gaps({ link1Label: "Profile", link1: none })).toEqual([])
    expect(gaps({ link1Label: "Profile", link1: external("https://staff.test") })).toEqual([])
    expect(gaps({ link1Label: "", link1: none })).toEqual([place])
    expect(gaps({ link1Label: "", link1: external("https://staff.test") })).toEqual([place])
    expect(gaps({ link1Label: "Profile" })).toEqual([place])
    expect(gaps({ link1Label: "Profile", link1: external(" ") })).toEqual([place])
    // The definition must name the address as one that has its own label.
    expect(gaps({ link1Label: "Profile", link1: none }, { primary, coverage: [] })).toEqual([place])
    // Without any coverage list, a block at the first level keeps its older answer.
    expect(gaps({ link1Label: "Profile", link1: none }, { primary })).toEqual(depth === 1 ? [] : [place])
  })
  it.each([
    ["a rich text", richText({ profile: "inline" })], ["a picture", image()],
  ])("refuses %s as the label at every level", (_case, field) => {
    for (const depth of [1, 2]) {
      const inner = group({ ...row, link1Label: field } as never)
      const primary = group({ rows: list(depth === 1 ? inner : group({ rows: list(inner) } as never)) } as never)
      const value = { link1Label: field.kind === "image" ? { url: "/a.png", alt: "a" } : "Profile", link1: none }
      const pattern = `primary.${"rows[].".repeat(depth)}link1`
      expect(sampleFieldGaps({ primary, coverage: [{ path: pattern, status: "structural" }] } as never,
        { id: "b", type: "b", enabled: true, primary: { rows: [depth === 1 ? value : { rows: [value] }] } }).map(gap => gap.path), `level ${depth}`)
        .toEqual([`primary.${"rows.0.".repeat(depth)}link1`])
    }
  })
})

// The review of 2026-12-23: code beside a right link that changes an index or a list while the
// block draws puts the label of one person on the address of another.
describe("case 6: no other code in the block can change a row, an index or a list", () => {
  const person1 = "primary.teams[].people[].link1"
  const { teams } = teamSpec.preview!.primary as { teams: { people: { name: string }[] }[] }
  const filledTeam = { ...teamSpec.preview!.primary as object, teams: teams.map(entry => ({ ...entry,
    people: entry.people.map(p => ({ ...p, link1Label: `About ${p.name}`, link1: own(encodeURI(p.name)) })) })) }
  const ownAddresses = teams.flatMap(({ people }) => people.map(({ name }) => [`About ${name}`, `https://staff.test/${encodeURI(name)}`]))
  const add = (at: string, code: string) => (body: string) => body.replace(at, () => code)
  const indexChange = add("<a ", "<span key={index1 = 0} /><a ")
  const intro = words("primary.intro", "p", "mt-4 text-gray-700")
  const job = words(`${person}job`, "p", "text-sm")

  const changes: [string, (body: string) => string][] = [
    ["the index of the inner list, before the link", indexChange],
    ["the order of the inner list, after it is drawn", add("</li>))}</ul></li>", "</li>))}</ul><span key={item0.people.reverse().length} /></li>")],
    ["the index of the outer list, before the inner list", add('<ul className="divide-y">', '<span key={index0 = 0} /><ul className="divide-y">')],
    ["the order of the outer list, after it is drawn", add("</ul></div></section>", "</ul><span key={primary.teams.reverse().length} /></div></section>")],
    ["the order of the outer list, in an attribute outside the lists", add("<div><RichText", "<div className={`p-${primary.teams.reverse().length}`}><RichText")],
  ]
  it.each(changes)("refuses a change of %s, with an empty and with a filled sample", async (_case, change) => {
    const hostile = change(teamBody)
    expect(hostile).not.toBe(teamBody)
    for (const primary of [teamSpec.preview!.primary as object, filledTeam]) {
      expect(renderer(teamSpec, hostile).validate(primary).join("\n")).toContain(unproven(person1))
      await expect(previewBlockSpecPersistence({ ...teamSpec, preview: { primary } }, { rendererBody: hostile })).rejects.toThrow(unproven(person1))
    }
  })

  it.each([
    ["between the content and its return", "\n  return ctx.previewKitBlock", "\n  primary.teams.reverse()\n  return ctx.previewKitBlock"],
    ["beside the content", "\n  )\n  return ctx", "\n  ), turned = primary.teams.reverse()\n  return ctx"],
    ["in the return", "ctx.previewKitBlock(content) : content", "ctx.previewKitBlock(content) : (primary.teams.reverse(), content)"],
  ])("refuses a change of a list %s", (_case, from, to) => {
    const { source, validate } = renderer(teamSpec, teamBody, code => code.replace(from, to))
    expect(source).toContain(to)
    for (const primary of [undefined, filledTeam]) expect(validate(primary).join("\n")).toContain(unproven(person1))
  })

  it("accepts the team block and the office block with an empty and with a filled sample", async () => {
    for (const [spec, body, filled] of [[teamSpec, teamBody, filledTeam], [officeSpec, officeBody, officeRows(own)]] as const) {
      for (const primary of [spec.preview!.primary as object, filled]) {
        expect(renderer(spec, body).validate(primary)).toEqual([])
        await expect(previewBlockSpecPersistence({ ...spec, preview: { primary } }, { rendererBody: body })).resolves.toMatchObject({ type: spec.type })
      }
    }
  })

  let root = ""
  afterEach(async () => { if (root) await rm(root, { recursive: true, force: true }) })
  const read = (path: string) => readFile(join(root, path), "utf8")
  /** Saves the team block in a project of its own, as Create does. */
  const save = async (body: string, primary = teamSpec.preview!.primary as object) => { root = await saveBlock({ ...teamSpec, preview: { primary } }, body) }
  const duplicate = () => duplicateSaved(teamSpec.type, "People links", root)

  it.each([
    ["as written", teamBody],
    // Create removes a guard on a required field and keeps its braces.
    ["with guards that Create removes", teamBody.replace(intro, `{!fields.isEmpty("primary.intro") && ${intro}}`)
      .replace(job, `{!fields.isEmpty(\`${person}job\`) && (${job})}`)],
  ])("saves and duplicates the team block %s, and each label keeps its own address", async (_case, body) => {
    await save(body)
    expect(await read(blockPaths(teamSpec.type, root).renderer)).not.toContain("isEmpty")
    expect(await duplicate()).toEqual({ type: "people-links" })
    const source = await read(blockPaths("people-links", root).renderer)
    const copy = renderer({ ...teamSpec, type: "people-links" }, teamBody, () => source)
    expect(copy.validate()).toEqual([])
    expect(drawn(copy.render(filledTeam))).toEqual(ownAddresses)
  }, 60_000)

  it("refuses a saved block with such a change at Duplicate and at the check after a field update", async () => {
    await save(teamBody)
    const { renderer: path } = blockPaths(teamSpec.type, root)
    const definition = await loadCurrentBlockDefinition(root, (await readManifest(root)).find(entry => entry.type === teamSpec.type)!)
    // The gate of a field update reads the saved renderer as one of a registered block.
    const registered = async () => validateRendererBindings(await read(path), teamSpec.type, definition).join("\n")
    expect(await registered()).toBe("")
    await writeFile(join(root, path), indexChange(await read(path)))
    expect(await registered()).toContain(unproven(person1))
    expect(await duplicate()).toEqual({ reason: "field", field: person1 })
  }, 60_000)

  // The review of 2026-12-23: the same letters as the scaffold's component, but it does not return what it draws.
  const silent: [string, string, string][] = [
    ["has a semicolon after return", "return ctx.previewKitBlock", "return; ctx.previewKitBlock"],
    ["has a line break after return", "return ctx.previewKitBlock", "return\n  ctx.previewKitBlock"],
    ["is async", "export function ", "export async function "],
    ["is a generator", "export function ", "export function* "],
  ]
  it.each(silent.flatMap(entry => [["an empty", ...entry] as const, ["a filled", ...entry] as const]))(
    "refuses with %s sample a component that %s", async (sample, _case, from, to) => {
      const primary = sample === "a filled" ? filledTeam : teamSpec.preview!.primary as object
      const change = (source: string) => source.replace(from, to)
      const { source, validate } = renderer(teamSpec, teamBody, change)
      expect(source).toContain(to)
      expect.soft(validate(primary).join("\n")).toContain(unproven(person1))
      await save(teamBody, primary)
      const { renderer: path } = blockPaths(teamSpec.type, root)
      await writeFile(join(root, path), change(await read(path)))
      expect(await duplicate()).toEqual({ reason: "field", field: person1 })
    }, 60_000)
})
