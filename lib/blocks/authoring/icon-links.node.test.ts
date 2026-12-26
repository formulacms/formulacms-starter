// Release 0.5.5 step 4.1 (d, d2): an icon in a link, beside its words or alone. Each icon is an icon
// field of the same row; a link that shows only an icon has its name in a hidden label field.
// Every block and every pasted section here is written by hand.
import { readFile, rm } from "node:fs/promises"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { image } from "@/convex/lib/blocks/primitives"
import { anchor, bound, destination, drawn, duplicateSaved, external, listOf, none, pair, renderer, rows, saveBlock, unproven, words } from "@/test-utils/link-blocks"
import { blockPaths } from "../../site/paths"
import { compareBlock } from "./code/compare-block"
import { readContentList } from "./code/content-list"
import { blockTypeToCurrentSpecs, loadCurrentBlockDefinition } from "./despec"
import { sampleFieldGaps, withUnnamedLinks } from "./factory-policy"
import { parseBlockSpecJson, previewBlockSpecPersistence, updateBlockType } from "./persist"
import { readManifest } from "./registration"
import { validateRendererBindings } from "./renderer-binding-rule"
import { aiRendererResult, fromCodeRendererFailure } from "./renderer-expression-rule"
import type { BlockSpec, FieldSpec } from "./scaffold"

const symbol: FieldSpec = { kind: "icon" }
const icon = (path: string, more = 'place="pasted"', classes = "size-5") => `<KitIcon ${bound(path, classes)} ${more} />`
const hidden = (path: string) => `<span className="sr-only">${words(path)}</span>`
/** Each drawn link: its words, its address and its icons in order. */
const links = (html: string) => {
  const icons = [...html.matchAll(/<a[^>]*>(.*?)<\/a>/g)].map(([, inside]) => [...inside!.matchAll(/lucide lucide-([\w-]+)/g)].map(([, name]) => name!))
  return drawn(html).map((link, i) => [...link, ...icons[i]!])
}
const compare = (paste: string, spec: BlockSpec, body: string, sample = spec.preview!.primary as object) => {
  const read = readContentList(paste)
  if (!read.ok) throw new Error(read.refused.code)
  return compareBlock(read.list, { fields: spec.primary.fields, sample: sample as Record<string, unknown>, body })
}
const faults = (result: ReturnType<typeof compare>) => result.faults.map(({ check, expected, found }) => `${check}: ${expected} > ${found}`)
const svg = (d: string) => `<svg class="size-5" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="${d}"/></svg>`

// Case 1. Trips with days: a link of the block, of a row and of a row in a row.
const tripSpec: BlockSpec = {
  type: "trip-links", label: "Trip links", description: "Trips with their days.", icon: "Map", group: "misc",
  coverage: ["primary.link1", "primary.trips[].link1", "primary.trips[].days[].link1"].map(destination),
  primary: { kind: "group", fields: {
    icon1: symbol, icon2: symbol, ...pair(1),
    trips: listOf({ icon1: symbol, ...pair(1), days: listOf({ icon1: symbol, ...pair(1) }) }),
  } },
  preview: { primary: {
    icon1: "", link1Label: "All trips", link1: none, icon2: "",
    trips: [["Harbour", "Morning", "Evening"], ["Island", "Sunrise"]].map(([name, ...days]) => ({ icon1: "", link1Label: name, link1: none,
      days: days.map(day => ({ icon1: "", link1Label: day, link1: none })) })),
  } },
}
const trip = "primary.trips[${index0}]."
const day = `${trip}days[\${index1}].`
const tripLink = anchor("item0", 1, trip, "flex", icon(`${trip}icon1`) + words(`${trip}link1Label`))
const dayLink = anchor("item1", 1, day, "flex", words(`${day}link1Label`) + icon(`${day}icon1`))
const tripBody = `<section className="py-8">${anchor("primary", 1, "primary.", "flex", icon("primary.icon1") + words("primary.link1Label") + icon("primary.icon2"))}` +
  `<ul className="grid">${rows(0, "primary", "trips", "p-4", `${tripLink}<ul className="mt-2">${rows(1, "item0", "days", "p-1", dayLink)}</ul>`)}</ul></section>`

describe("case 1: an icon beside the words of a link", () => {
  it("is accepted before and after the words, in the block, a row and an inner row", async () => {
    expect(aiRendererResult(tripBody, tripSpec.primary.fields).refused).toEqual([])
    expect(renderer(tripSpec, tripBody).validate()).toEqual([])
    await expect(previewBlockSpecPersistence(tripSpec, { rendererBody: tripBody })).resolves.toMatchObject({ type: "trip-links", unrenderedFields: [] })
    // The grammar of From code stays as it is.
    expect(fromCodeRendererFailure(tripBody, tripSpec.primary.fields)).toBeTruthy()
  })

  it("draws each link with its own icon, name and address", () => {
    const row = (label: string, icon1: string) => ({ icon1, link1Label: label, link1: external(`https://trips.test/${label}`) })
    const filled = { ...row("All", "Compass"), icon2: "ArrowRight",
      trips: [{ ...row("Harbour", "MapPin"), days: [row("Morning", "Sun"), row("Evening", "Moon")] }, { ...row("Island", "Trees"), days: [row("Sunrise", "Sunrise")] }] }
    const own = (label: string, ...icons: string[]) => [label, `https://trips.test/${label}`, ...icons]
    expect(renderer(tripSpec, tripBody).validate(filled)).toEqual([])
    expect(links(renderer(tripSpec, tripBody).render(filled))).toEqual([own("All", "compass", "arrow-right"),
      own("Harbour", "map-pin"), own("Morning", "sun"), own("Evening", "moon"), own("Island", "trees"), own("Sunrise", "sunrise")])
  })

  it("is compared with the paste", () => {
    const link = (label: string, before = "", after = "") => `<a class="flex" href="/x">${before}<span>${label}</span>${after}</a>`
    const paste = `<section class="py-8">${link("All trips", svg("M1 1h4"), svg("M9 9h4"))}\n<ul class="grid">` +
      [["Harbour", "Morning", "Evening"], ["Island", "Sunrise"]].map(([name, ...days]) => `<li class="p-4">${link(name!, svg("M2 2h4"))}\n<ul class="mt-2">${
        days.map(label => `<li class="p-1">${link(label, "", svg("M3 3h4"))}</li>`).join("\n")}</ul></li>`).join("\n") + "</ul></section>"
    expect(compare(paste, tripSpec, tripBody)).toMatchObject({ verdict: "no-fault-found", faults: [], notCompared: [], waiting: { links: 6, icons: 7 } })
    expect(compare(paste, tripSpec, tripBody.replace(icon(`${day}icon1`), "")).verdict).toBe("faults")
  })
})

// Case 2. A team section: teams, each with people, and for each person a link that shows only an icon.
const staff = [["Design", "Dana Okafor", "Priya Raman"], ["Engineering", "Marcus Bell", "Leah Lindqvist", "Samir Haddad"], ["Support", "Tomás Herrera", "Amara Nwosu"]] as const
const teamSpec: BlockSpec = {
  type: "team-icons", label: "Team icons", description: "Teams, each with its people.", icon: "Users", group: "misc",
  coverage: [destination("primary.teams[].people[].link1")],
  primary: { kind: "group", fields: { intro: { kind: "text" }, teams: listOf({ name: { kind: "text" },
    people: listOf({ photo: { kind: "image" }, name: { kind: "text" }, icon1: symbol, ...pair(1) }) }) } },
  preview: { primary: { intro: "Small teams, clear owners", teams: staff.map(([name, ...people]) => ({ name,
    people: people.map(person => ({ photo: { ...image().default, alt: "" }, name: person, icon1: "", link1Label: `${person} on LinkedIn`, link1: none })) })) } },
}
const person = "primary.teams[${index0}].people[${index1}]."
const personLink = anchor("item1", 1, person, "text-gray-700", icon(`${person}icon1`) + hidden(`${person}link1Label`))
const teamOf = (link: string) => `<section className="px-4 py-12">${words("primary.intro", "p", "text-2xl")}<ul className="space-y-10">${rows(0, "primary", "teams", "border-b",
  `${words("primary.teams[${index0}].name", "p", "font-semibold")}<ul className="divide-y">${rows(1, "item0", "people", "flex gap-4",
    `<KitImage ${bound(`${person}photo`, "size-12 rounded-full")} placeholderSize="48x48" />${words(`${person}name`, "p", "font-medium")}${link}`)}</ul>`)}</ul></section>`
const teamBody = teamOf(personLink)
/** `link` writes the link of a person: the attributes of the anchor, and what it holds. */
const teamPaste = (link: (name: string) => [attributes: string, inside?: string]) => `<section class="px-4 py-12"><p class="text-2xl">Small teams, clear owners</p>\n<ul class="space-y-10">${
  staff.map(([team, ...people]) => `<li class="border-b"><p class="font-semibold">${team}</p>\n<ul class="divide-y">${people.map(name => {
    const [attributes, inside = ""] = link(name)
    return `<li class="flex gap-4"><img class="size-12 rounded-full" alt="" width="48" height="48" src="/person.jpg">\n<p class="font-medium">${name}</p>\n<a class="text-gray-700" href="#" ${attributes}>${svg("M4 4h9")}${inside}</a></li>`
  }).join("\n")}</ul></li>`).join("\n")}</ul></section>`
const labels = (change: (name: string, index: number) => string) => {
  const sample = structuredClone(teamSpec.preview!.primary) as { teams: { people: { name: string; link1Label: string }[] }[] }
  sample.teams.flatMap(({ people }) => people).forEach((each, i) => { each.link1Label = change(each.name, i) })
  return sample
}
const named = (name: string) => `${name} on LinkedIn`
const secret = (name: string) => `<span class="sr-only">${named(name)}</span>`

describe("case 2: a link that shows only an icon, with its name in a hidden label", () => {
  it("is accepted in a row of an inner list, and keeps its name and address", async () => {
    expect(aiRendererResult(teamBody, teamSpec.primary.fields).refused).toEqual([])
    expect(renderer(teamSpec, teamBody).validate()).toEqual([])
    await expect(previewBlockSpecPersistence(teamSpec, { rendererBody: teamBody })).resolves.toMatchObject({ type: "team-icons", unrenderedFields: [] })
    const filled = labels(named) as { teams: { people: { name: string }[] }[] }
    for (const { people } of filled.teams) for (const each of people) Object.assign(each, { icon1: "Link", link1: external(`https://staff.test/${encodeURI(each.name)}`) })
    expect(links(renderer(teamSpec, teamBody).render(filled))).toEqual(staff.flatMap(([, ...people]) => people.map(name => [named(name), `https://staff.test/${encodeURI(name)}`, "link"])))
  })

  it.each<[string, (name: string) => [string, string?]]>([
    ["the hidden word", name => ["", secret(name)]],
    ["aria-label", name => [`aria-label="${named(name)}"`]],
    ["title", name => [`title="${named(name)}"`]],
    ["the hidden word before aria-label and title", name => ['aria-label="Other" title="Third"', secret(name)]],
    ["aria-label before title", name => [`aria-label="${named(name)}" title="Third"`]],
    ["title when aria-label is empty", name => [`aria-label="" title="${named(name)}"`]],
  ])("takes its name from %s", (_case, link) => {
    const right = compare(teamPaste(link), teamSpec, teamBody)
    expect(right).toMatchObject({ verdict: "no-fault-found", faults: [], notCompared: [], waiting: { links: 7, icons: 7 } })
    expect(right.unnamed).toBeUndefined()
    // The name of another source, a missing name and the names of two people exchanged.
    const people = staff.flatMap(([, ...each]) => each)
    for (const wrong of [labels(() => "Third"), labels(() => ""), labels((name, i) => named(people[i < 2 ? 1 - i : i]!))])
      expect(compare(teamPaste(link), teamSpec, teamBody, wrong).verdict).toBe("faults")
  })

  it("accepts nothing more than the hidden label", () => {
    const paste = teamPaste(name => [`aria-label="${named(name)}"`])
    for (const [from, to] of [
      ['className="sr-only"', 'className="sr-only mt-1"'], ['className="sr-only"', 'className="sr-only sm:not-sr-only"'], ['className="sr-only"', 'className="hidden"'],
      [hidden(`${person}link1Label`), words(`${person}link1Label`)], [hidden(`${person}link1Label`), ""],
      [hidden(`${person}link1Label`), `<span className="font-bold">${hidden(`${person}link1Label`)}</span>`],
    ] as const) {
      expect(teamBody).toContain(from)
      expect(compare(paste, teamSpec, teamBody.replace(from, to)).verdict, to).toBe("faults")
    }
  })
})

// Case 3. The form of a long team section: six people, each with four links that have no name.
const crew = ["Ines Moreau", "Oskar Lund", "Yuki Tanabe", "Femi Adeyemi", "Carla Rossi", "Jonas Weber"]
const crewSpec: BlockSpec = {
  type: "crew-icons", label: "Crew icons", description: "People with their profiles.", icon: "Users", group: "misc",
  coverage: [destination("primary.members[].profiles[].link1")],
  primary: { kind: "group", fields: { members: listOf({ name: { kind: "text" }, profiles: listOf({ icon1: symbol, ...pair(1) }) }) } },
  preview: { primary: { members: crew.map(name => ({ name, profiles: Array.from({ length: 4 }, () => ({ icon1: "", link1Label: "", link1: none })) })) } },
}
const profile = "primary.members[${index0}].profiles[${index1}]."
const crewBody = `<section className="py-10"><ul className="grid gap-6">${rows(0, "primary", "members", "p-5", `${words("primary.members[${index0}].name", "p", "font-medium")}` +
  `<ul className="flex gap-2">${rows(1, "item0", "profiles", "inline-flex", anchor("item1", 1, profile, "rounded-full p-2", icon(`${profile}icon1`) + hidden(`${profile}link1Label`)))}</ul>`)}</ul></section>`
const crewPaste = `<section class="py-10"><ul class="grid gap-6">${crew.map(name => `<li class="p-5"><p class="font-medium">${name}</p>\n<ul class="flex gap-2">${
  ["M1 1h4", "M2 5h6", "M3 7h8", "M5 9h3"].map(d => `<li class="inline-flex"><a class="rounded-full p-2" href="#">${svg(d)}</a></li>`).join("\n")}</ul></li>`).join("\n")}</ul></section>`
type Crew = { members: { profiles: { link1Label: string; link1: object }[] }[] }
const crewWith = (change: Partial<Crew["members"][0]["profiles"][0]>) => {
  const sample = structuredClone(crewSpec.preview!.primary) as Crew
  Object.assign(sample.members[1]!.profiles[2]!, change)
  return { ...crewSpec, preview: { primary: sample } } as BlockSpec
}

describe("case 3: links without a name in the paste", () => {
  let root = ""
  afterEach(async () => { if (root) await rm(root, { recursive: true, force: true }); root = "" })
  const entry = async (type: string) => (await readManifest(root)).find(each => each.type === type)!
  const load = async (type: string) => loadCurrentBlockDefinition(root, await entry(type))
  const reopen = async () => (await blockTypeToCurrentSpecs(root, await entry("crew-icons"))).spec
  const unnamed = () => compare(crewPaste, crewSpec, crewBody).unnamed ?? []

  it("Create, reopen, duplicate and a field update keep 24 empty labels", async () => {
    const result = compare(crewPaste, crewSpec, crewBody)
    expect(result).toMatchObject({ verdict: "no-fault-found", faults: [], waiting: { links: 24, icons: 24 } })
    expect(result.unnamed).toHaveLength(24)
    expect(result.unnamed![6]).toBe("primary.members[1].profiles[2].link1")
    // A name that the paste does not have is a fault.
    expect(compare(crewPaste, crewSpec, crewBody, crewWith({ link1Label: "Mastodon" }).preview!.primary as object)).toMatchObject({ verdict: "faults", faults: [{ check: "added" }] })
    const marked = withUnnamedLinks(crewSpec, result.unnamed!)
    root = await saveBlock(marked, crewBody)
    // What verify-block asks of the saved block.
    const checks = async (type: string) => {
      const saved = await load(type)
      return [sampleFieldGaps(saved, { id: "x", type, enabled: true, primary: saved.preview!.primary } as never),
        validateRendererBindings(await readFile(join(root, blockPaths(type, root).renderer), "utf8"), type, saved)]
    }
    expect(await checks("crew-icons")).toEqual([[], []])
    expect(await duplicateSaved("crew-icons", "Crew copy", root)).toEqual({ type: "crew-copy" })
    expect(await checks("crew-copy")).toEqual([[], []])
    // A field update: the spec comes back without the marks, as from a form or a model.
    const stored = await reopen()
    expect(stored.coverage).toEqual(marked.coverage)
    const sent = { ...stored, description: "People and where to find them.", coverage: crewSpec.coverage }
    await updateBlockType(parseBlockSpecJson(JSON.stringify(sent), { stored }), { usageCount: 1 }, root)
    await updateBlockType({ ...sent, description: "People." }, { usageCount: 1 }, root)
    expect(await reopen()).toMatchObject({ description: "People.", coverage: marked.coverage })
    expect(await checks("crew-icons")).toEqual([[], []])
  }, 60_000)

  it("refuses an empty label that the comparison did not mark, and an address without a label", async () => {
    const save = (spec: BlockSpec) => previewBlockSpecPersistence(spec, { rendererBody: crewBody })
    await expect(save(crewSpec)).rejects.toThrow("needs content")
    const marked = (spec: BlockSpec, paths = unnamed()) => withUnnamedLinks(spec, paths)
    await expect(save(marked(crewSpec))).resolves.toMatchObject({ type: "crew-icons" })
    // One link of the 24 had a name in the paste.
    await expect(save(marked(crewSpec, unnamed().filter((_, i) => i !== 6)))).rejects.toThrow("primary.members.1.profiles.2.link1 needs content")
    await expect(save(marked(crewWith({ link1: external("https://crew.test/yuki") })))).rejects.toThrow("needs content")
    // The site owner may give the name first.
    await expect(save(marked(crewWith({ link1Label: "Oskar on Mastodon" })))).resolves.toMatchObject({ type: "crew-icons" })
  })

  it("takes the mark only from the server, never from the JSON of a model", () => {
    const marked = withUnnamedLinks(crewSpec, unnamed())
    expect(marked.coverage![0]!.unnamed).toHaveLength(24)
    expect(parseBlockSpecJson(JSON.stringify(marked)).coverage).toEqual(crewSpec.coverage)
    expect(parseBlockSpecJson(JSON.stringify(marked), { stored: crewSpec }).coverage).toEqual(crewSpec.coverage)
  })
})

describe("case 4: refused, each with a clear message", () => {
  const people = "primary.teams[].people[].link1"
  const reasons = (link: string) => renderer(teamSpec, teamOf(link)).validate().join("\n")
  const inside = (content: string) => anchor("item1", 1, person, "text-gray-700", content)

  it("a link with only an icon and without a label field", async () => {
    const message = `${people}: a link that shows only an icon needs its label field beside the icon, in <span className="sr-only">`
    expect(reasons(inside(icon(`${person}icon1`)))).toContain(message)
    await expect(previewBlockSpecPersistence(teamSpec, { rendererBody: teamOf(inside(icon(`${person}icon1`))) })).rejects.toThrow(message)
    for (const paste of [teamPaste(name => ["", secret(name)]), teamPaste(name => [`title="${named(name)}"`])])
      expect(faults(compare(paste, teamSpec, teamOf(inside(icon(`${person}icon1`)))))).toContain('lost: the name "Dana Okafor on LinkedIn" of the link, in its label > nothing')
    expect(faults(compare(teamPaste(() => [""]), teamSpec, teamOf(inside(icon(`${person}icon1`))))))
      .toContain('lost: a label field in <span className="sr-only">, for the name of the link > no label field')
  })

  it.each([
    ["the icon of the first person in every row", icon("primary.teams[${index0}].people[0].icon1")],
    ["the icon of the same person of the first team", icon("primary.teams[0].people[${index1}].icon1")],
    ["the indexes exchanged", icon("primary.teams[${index1}].people[${index0}].icon1")],
    ["a field that is no icon", icon(`${person}name`)],
    ["one icon drawn twice", icon(`${person}icon1`) + icon(`${person}icon1`)],
    ["an icon with an event", icon(`${person}icon1`, 'place="pasted" onClick={() => alert(1)}')],
  ])("%s", async (_case, drawnIcon) => {
    const body = teamOf(inside(drawnIcon + hidden(`${person}link1Label`)))
    const message = `${people}: an icon in a link must be an icon field of the same row as the link, drawn once in it`
    expect(renderer(teamSpec, body).validate().join("\n")).toContain(message)
    expect(renderer(teamSpec, body).validate().join("\n")).toContain(unproven(people))
    await expect(previewBlockSpecPersistence(teamSpec, { rendererBody: body })).rejects.toThrow()
  })

  it("an icon of the block or of the outer row in the link of a row", () => {
    const outer = (path: string) => tripBody.replace(icon(`${day}icon1`), icon(path))
    for (const path of ["primary.icon1", `${trip}icon1`]) {
      expect(aiRendererResult(outer(path), tripSpec.primary.fields).refused).toMatchObject([{ code: "form", what: "unbound KitIcon" }])
      expect(renderer(tripSpec, outer(path)).validate().join("\n")).toContain("primary.trips[].days[].link1: an icon in a link must be an icon field of the same row")
    }
    // Beside the link, such an icon stays right.
    const beside = tripBody.replace(dayLink, icon("primary.icon1") + anchor("item1", 1, day, "flex", words(`${day}link1Label`)))
    expect(aiRendererResult(beside, tripSpec.primary.fields).refused).toEqual([])
  })

  it("the label of another row, as before", () => {
    expect(reasons(inside(icon(`${person}icon1`) + hidden("primary.teams[${index0}].people[0].link1Label")))).toContain(unproven(people))
  })

  it("two icons of the block for one icon of the paste", () => {
    const spec = { ...tripSpec, preview: { primary: { ...tripSpec.preview!.primary as object, trips: [] } } }
    const paste = `<section class="py-8"><a class="flex" href="/x">${svg("M1 1h4")}<span>All trips</span></a></section>`
    const body = (after: string) => `<section className="py-8">${anchor("primary", 1, "primary.", "flex", icon("primary.icon1") + words("primary.link1Label") + after)}</section>`
    expect(compare(paste, spec, body(""))).toMatchObject({ verdict: "no-fault-found" })
    expect(faults(compare(paste, spec, body(icon("primary.icon2"))))).toEqual(["added: nothing > icon"])
  })

  it("words that a visitor sees in the paste, always or on a wide screen, moved into the hidden label", () => {
    for (const classes of ["", "hidden sm:inline", "sr-only sm:not-sr-only"]) {
      const paste = teamPaste(name => ["", `<span${classes && ` class="${classes}"`}>${named(name)}</span>`])
      const result = compare(paste, teamSpec, teamBody)
      expect(result.verdict, classes).toBe("faults")
      expect(faults(result).join("\n"), classes).toContain("sr-only")
      expect(compare(paste, teamSpec, teamOf(inside(icon(`${person}icon1`) + (classes ? `<span className="${classes}">${words(`${person}link1Label`)}</span>` : words(`${person}link1Label`))))).verdict, classes).toBe("no-fault-found")
    }
  })

  it("a missing or an exchanged name, and an empty label where the paste has a name", () => {
    const paste = teamPaste(name => [`aria-label="${named(name)}"`])
    const first = (label: string) => compare(paste, teamSpec, teamBody, labels((name, i) => i ? named(name) : label))
    expect(faults(first(""))).toEqual(['changed: text "Dana Okafor on LinkedIn" > text'])
    expect(first("").unnamed).toBeUndefined()
    expect(faults(first("LinkedIn"))).toEqual(['changed: text "Dana Okafor on LinkedIn" > text "LinkedIn"'])
    // The names of two people exchanged.
    const other = labels((name, i) => named(["Priya Raman", "Dana Okafor"][i] ?? name))
    expect(faults(compare(paste, teamSpec, teamBody, other)).join("\n")).toContain("Dana Okafor on LinkedIn")
  })
})

// The review of 2026-12-23. Each person has two links: `first` and `second` write one link of the paste.
type Link = readonly [attributes: string, inside?: string, drawing?: string]
const pairSpec: BlockSpec = {
  ...teamSpec, type: "pair-icons", coverage: ["primary.people[].link1", "primary.people[].link2"].map(destination),
  primary: { kind: "group", fields: { people: listOf({ name: { kind: "text" }, icon1: symbol, ...pair(1), icon2: symbol, ...pair(2) }) } }, preview: undefined,
}
const two = ["Dana Okafor", "Priya Raman"]
const each = "primary.people[${index0}]."
const blurred = (classes: string, d: string) => `<svg ${classes}="size-5 blur-sm" viewBox="0 0 24 24" fill="none"><path d="${d}"/></svg>`
/** The block: each link holds an icon field, or the drawing itself, and its label in `around`. */
const pairBody = (drawing = false, around = hidden) => `<section className="py-8"><ul className="grid">${rows(0, "primary", "people", "flex", words(`${each}name`, "p") +
  [1, 2].map(n => anchor("item0", n, each, "p-2", (drawing ? blurred("className", `M${n} 1h4`) : icon(`${each}icon${n}`)) + around(`${each}link${n}Label`))).join(""))}</ul></section>`
const pairPaste = (first: (name: string) => Link, second: (name: string) => Link, drawing = false) => `<section class="py-8"><ul class="grid">${two.map(name =>
  `<li class="flex"><p>${name}</p>\n${[first(name), second(name)].map(([attributes, inside = ""], i) =>
    `<a class="p-2" href="#" ${attributes}>${drawing ? blurred("class", `M${i + 1} 1h4`) : svg(`M${i + 1} 1h4`)}${inside}</a>`).join("\n")}</li>`).join("\n")}</ul></section>`
const pairRows = (label1: (name: string) => string, label2: (name: string) => string) => ({ people: two.map(name =>
  ({ name, icon1: "", link1Label: label1(name), link1: none, icon2: "", link2Label: label2(name), link2: none })) })
const mail = (name: string) => `Mail to ${name}`
const noName = () => ""

describe("the hidden label reaches a screen reader", () => {
  const label = `${person}link1Label`
  const body = (around: string) => teamOf(anchor("item1", 1, person, "text-gray-700", icon(`${person}icon1`) + around))
  const problems = (source: string) => [renderer(teamSpec, source).validate().join("\n"), aiRendererResult(source, teamSpec.primary.fields).refused.map(({ what }) => what).join("\n")]
  const message = "must stay readable for a screen reader"

  it.each([
    ["aria-hidden", `<span className="sr-only" aria-hidden="true">${words(label)}</span>`],
    ["aria-hidden on an element around it", `<span aria-hidden="true">${hidden(label)}</span>`],
    ["a role", `<span className="sr-only" role="presentation">${words(label)}</span>`],
    ["an aria-label", `<span className="sr-only" aria-label="Other">${words(label)}</span>`],
    ["the class hidden", `<span className="sr-only hidden">${words(label)}</span>`],
    ["the class invisible around it", `<span className="invisible">${hidden(label)}</span>`],
    ["the class hidden on a wide screen", `<span className="sr-only sm:hidden">${words(label)}</span>`],
    ["the class hidden on a wide screen around it", `<span className="md:hidden">${hidden(label)}</span>`],
    ["only the class hidden", `<span className="hidden">${words(label)}</span>`],
    ["aria-hidden on a visible label", `<span aria-hidden="true">${words(label)}</span>`],
    ["aria-hidden around a visible label", `<span aria-hidden="true"><span className="font-bold">${words(label)}</span></span>`],
  ])("refuses %s", async (_case, around) => {
    for (const problem of problems(body(around))) expect.soft(problem).toContain(message)
    await expect(previewBlockSpecPersistence(teamSpec, { rendererBody: body(around) })).rejects.toThrow(message)
  })

  it.each([["hidden", `<span className="sr-only" hidden>${words(label)}</span>`], ["inert", `<span className="sr-only" inert>${words(label)}</span>`]])(
    "refuses the attribute %s", async (_case, around) => {
      for (const problem of problems(body(around))) expect.soft(problem).not.toBe("")
      await expect(previewBlockSpecPersistence(teamSpec, { rendererBody: body(around) })).rejects.toThrow()
    })

  it("refuses an aria-label or aria-labelledby of the link beside the label", () => {
    for (const attribute of ['aria-label="Other"', 'aria-labelledby="team"']) {
      const source = teamBody.replace('<a className="text-gray-700"', `<a className="text-gray-700" ${attribute}`)
      expect(source).not.toBe(teamBody)
      for (const problem of problems(source)) expect(problem).not.toBe("")
    }
  })

  it("accepts a hidden label, a visible label and one that shows on a wide screen", () => {
    for (const around of [hidden(label), `<span className="flex">${hidden(label)}</span>`, words(label), `<span className="font-bold">${words(label)}</span>`, `<span className="hidden sm:inline">${words(label)}</span>`])
      expect(problems(body(around)), around).toEqual(["", ""])
  })

  it("holds for a drawing in the link too, in the rule for AI", () => {
    const drawn = (around: (path: string) => string) => aiRendererResult(pairBody(true, around), pairSpec.primary.fields).refused.map(({ what }) => what).join("\n")
    expect(drawn(hidden)).toBe("")
    expect(drawn(path => `<span className="sr-only" aria-hidden="true">${words(path)}</span>`)).toContain(message)
  })
})

describe("each link has the name of its own link of the paste", () => {
  const sources: [string, (name: string) => Link][] = [
    ["aria-label", name => [`aria-label="${named(name)}"`]], ["title", name => [`title="${named(name)}"`]], ["a hidden word", name => ["", secret(name)]],
  ]
  const unnamedLink = (): Link => [""]
  const check = (paste: string, label1: (name: string) => string, label2: (name: string) => string, drawing = false, around = hidden) =>
    compare(paste, pairSpec, pairBody(drawing, around), pairRows(label1, label2))
  const none2 = ["primary.people[0].link2", "primary.people[1].link2"]

  it.each(sources.flatMap(([source, first]) => [[source, "an icon", first, false] as const, [source, "a drawing", first, true] as const]))(
    "with %s on the first of two links, each with %s", (_case, _what, first, drawing) => {
      const paste = pairPaste(first, unnamedLink, drawing)
      const right = check(paste, named, noName, drawing)
      expect(right).toMatchObject({ verdict: "no-fault-found", faults: [], unnamed: none2 })
      // The second link borrows the name of the first one, or gets the name alone.
      const borrowed = faults(check(paste, named, named, drawing))
      expect(borrowed).toContain('added: an empty label: the paste has no name for this link > "Dana Okafor on LinkedIn"')
      expect(faults(check(paste, noName, named, drawing)).length).toBeGreaterThan(0)
      // The name of the first link is missing.
      expect(faults(check(paste, noName, noName, drawing)).join("\n")).toContain("Dana Okafor on LinkedIn")
      // The name of the other person.
      expect(faults(check(paste, name => named(two.find(other => other !== name)!), noName, drawing)).length).toBeGreaterThan(0)
    })

  it.each([["an icon", false], ["a drawing", true]])("with two named links that hold %s, and their names exchanged", (_case, drawing) => {
    for (const [, first] of sources) {
      const paste = pairPaste(first, name => [`aria-label="${mail(name)}"`], drawing)
      const right = check(paste, named, mail, drawing)
      expect(right).toMatchObject({ verdict: "no-fault-found", faults: [] })
      expect(right.unnamed).toBeUndefined()
      const exchanged = faults(check(paste, mail, named, drawing)).join("\n")
      expect(exchanged).toContain("Dana Okafor on LinkedIn")
      expect(exchanged).toContain("Mail to Dana Okafor")
    }
  })

  it.each([["an icon", false], ["a drawing", true]])("without any name, with %s: empty hidden labels", (_case, drawing) => {
    const paste = pairPaste(unnamedLink, unnamedLink, drawing)
    expect(check(paste, noName, noName, drawing).unnamed).toHaveLength(4)
    expect(faults(check(paste, noName, noName, drawing, path => words(path)))).toContain('lost: a label field in <span className="sr-only">, for the name of the link > a label in sight')
    expect(faults(check(paste, noName, () => "LinkedIn", drawing))).toContain('added: an empty label: the paste has no name for this link > "LinkedIn"')
  })
})

// The review of 2026-12-23: a person has two icon links, LinkedIn and email, and each needs its own icon.
describe("each link has an icon field of its own", () => {
  const levels = ["primary.", "primary.teams[${index0}].", person] as const
  const pattern = (path: string) => path.replace(/\$\{index\d\}/g, "")
  const row = (name: string, icon1: string, icon2: string, address: (url: string) => object) => ({
    icon1, link1Label: named(name), link1: address(`https://in.test/${name}`), icon2, link2Label: mail(name), link2: address(`https://mail.test/${name}`) })
  const filled = (icon1 = "", icon2 = "", address: (url: string) => object = external) => {
    const each = (name: string) => row(name, icon1, icon2, address)
    return { ...each("all"), teams: [{ ...each("design"), people: [each("leah"), each("omar")] }] }
  }
  /** A block with two links per level; the links at level `one` have a single icon field. */
  const specOf = (one = -1): BlockSpec => {
    const fields = (level: number) => ({ icon1: symbol, ...pair(1), ...(level === one ? {} : { icon2: symbol }), ...pair(2) })
    const primary = filled("", "", () => none)
    const own = [[primary], primary.teams, primary.teams.flatMap(({ people }) => people)][one] ?? []
    for (const item of own) Reflect.deleteProperty(item, "icon2")
    return {
      ...teamSpec, type: "own-icons", preview: { primary }, coverage: levels.flatMap(path => [1, 2].map(n => destination(`${pattern(path)}link${n}`))),
      primary: { kind: "group", fields: { ...fields(0), teams: listOf({ ...fields(1), people: listOf(fields(2)) }) } },
    }
  }
  const link = (level: number, n: number, name = `icon${n}`) =>
    anchor(["primary", "item0", "item1"][level]!, n, levels[level]!, "p-2", icon(levels[level]! + name) + hidden(`${levels[level]}link${n}Label`))
  /** `own` writes the links of one level; each other level has two links with two icon fields. */
  const body = (level = -1, own = "") => {
    const [block, team, member] = [0, 1, 2].map(at => at === level ? own : link(at, 1) + link(at, 2))
    return `<section className="py-8">${block}<ul className="grid">${rows(0, "primary", "teams", "p-4", `${team}<ul className="mt-2">${rows(1, "item0", "people", "flex", member!)}</ul>`)}</ul></section>`
  }

  it.each([["the block", 0], ["a row", 1], ["an inner row", 2]])("refuses one icon field in the two links of %s", async (_case, level) => {
    const at = pattern(levels[level]!)
    for (const [first, second] of [[1, 2], [2, 1]] as const) {
      const shared = body(level, link(level, first, "icon1") + link(level, second, "icon1"))
      const message = `${at}link${second}: ${at}icon1 is already the icon of ${at}link${first}; the icon of each link needs a field of its own`
      expect(renderer(specOf(level), shared).validate()).toEqual([expect.stringContaining(message)])
      await expect(previewBlockSpecPersistence(specOf(level), { rendererBody: shared })).rejects.toThrow(message)
    }
  })

  it("accepts and draws two icon fields, also when both hold the same icon", async () => {
    const { validate, render } = renderer(specOf(), body())
    expect(validate()).toEqual([])
    await expect(previewBlockSpecPersistence(specOf(), { rendererBody: body() })).resolves.toMatchObject({ type: "own-icons", unrenderedFields: [] })
    for (const [icon1, icon2, class1, class2] of [["Link", "Mail", "link", "mail"], ["Mail", "Mail", "mail", "mail"]] as const) {
      expect(validate(filled(icon1, icon2))).toEqual([])
      expect(links(render(filled(icon1, icon2)))).toEqual(["all", "design", "leah", "omar"].flatMap(name =>
        [[named(name), `https://in.test/${name}`, class1], [mail(name), `https://mail.test/${name}`, class2]]))
    }
  })

  it("says about one link drawn twice, for a phone and a wide screen, what it said before", () => {
    for (const [level, path] of levels.entries())
      expect(renderer(specOf(), body(level, link(level, 1) + link(level, 1) + link(level, 2))).validate()).toEqual([expect.stringContaining(unproven(`${pattern(path)}link1`))])
  })
})

// Real case: tabs with a count, `Inbox<span>12</span>`, as one list and one by one.
describe("a link with its label and one more text", () => {
  const tabs = [["Open", "12"], ["Waiting", "3"], ["Done", "148"]]
  const look = "group flex gap-2 px-1 py-3", badge = "rounded-full px-2 text-xs"
  /** One by one when the middle one looks different. */
  const paste = (middle = "") => `<section class="py-8"><div class="flex gap-6">${tabs.map(([name, count], i) => `<button type="button" role="tab" class="${look}${i === 1 ? middle : ""}">\n${name}<span class="${badge}">${count}</span></button>`).join("")}</div></section>`
  const row = "primary.tabs[${index0}]."
  const spec = (fields: Record<string, FieldSpec>, primary: object, links: string[]): BlockSpec => ({ type: "count-links", label: "Count links", description: "Links with a count.", icon: "Map", group: "misc",
    coverage: links.map(destination), primary: { kind: "group", fields }, preview: { primary: primary as Record<string, unknown> } })
  const list = spec({ tabs: listOf({ ...pair(1), count: { kind: "text" } }), note: { kind: "text" } }, { tabs: tabs.map(([link1Label, count]) => ({ link1Label, link1: none, count })), note: "All day" }, ["primary.tabs[].link1"])
  const apart = spec({ ...pair(1), ...pair(2), ...pair(3), count1: { kind: "text" }, count2: { kind: "text" }, count3: { kind: "text" } },
    Object.fromEntries(tabs.flatMap(([name, count], i) => [[`link${i + 1}Label`, name], [`link${i + 1}`, none], [`count${i + 1}`, count]])), [1, 2, 3].map(n => `primary.link${n}`))
  const inRow = (...inside: string[]) => anchor("item0", 1, row, look, inside.join(""))
  const listBody = (link: string, after = "") => `<section className="py-8"><ul className="flex gap-6">${rows(0, "primary", "tabs", "", link).replace(' className=""', "")}</ul>${after}</section>`
  const apartBody = (counts: number[], after = "") => `<section className="py-8"><div className="flex gap-6">${counts.map((count, i) =>
    anchor("primary", i + 1, "primary.", look + (i === 1 ? " underline" : ""), words(`primary.link${i + 1}Label`) + words(`primary.count${count}`, "span", badge))).join("")}${after}</div></section>`
  const count = words(`${row}count`, "span", badge), label = words(`${row}link1Label`), note = words("primary.note", "p")

  it("is right as a list and as separate fields, can be saved, and draws both texts in the link", async () => {
    const withoutNote = { ...list, primary: { ...list.primary, fields: { tabs: list.primary.fields.tabs! } }, preview: { primary: { tabs: (list.preview!.primary as { tabs: unknown }).tabs } } } as BlockSpec
    for (const [one, body, middle] of [[withoutNote, listBody(inRow(label, count)), ""], [apart, apartBody([1, 2, 3]), " underline"]] as const) {
      expect(aiRendererResult(body, one.primary.fields).refused).toEqual([])
      expect(renderer(one, body).validate()).toEqual([])
      expect(faults(compare(paste(middle), one, body))).toEqual([])
      await expect(previewBlockSpecPersistence(one, { rendererBody: body })).resolves.toMatchObject({ unrenderedFields: [] })
      expect(drawn(renderer(one, body).render(one.preview!.primary as object, { previewLinklessButtons: true })).map(([name]) => name)).toEqual(["Open12", "Waiting3", "Done148"])
      // Only an answer of AI may do this.
      expect(fromCodeRendererFailure(body, one.primary.fields)).toBeTruthy()
    }
  })

  const refused = (one: BlockSpec, body: string) => [...aiRendererResult(body, one.primary.fields).refused.map(({ what }) => what), ...renderer(one, body).validate()].join("\n")
  it("refuses a second label, a text of another row and a text without its label", () => {
    expect(refused(list, listBody(inRow(label, count, label), note))).toContain("unsupported row link label")
    expect(refused(apart, apartBody([1, 2, 3]).replace(words("primary.count1", "span", badge), words("primary.link2Label")))).toContain("primary.link1: another text in a link must be a text field of the same block as the link, and no label")
    expect(refused(list, listBody(inRow(label, count, words("primary.tabs[0].count"))))).toContain("primary.tabs[].link1: another text in a link must be a text field of the same row as the link, and no label")
    expect(refused(list, listBody(inRow(label, count, words("primary.note")), note))).toContain("primary.tabs[].link1: another text in a link must be a text field of the same row as the link, and no label")
    expect(refused(list, listBody(inRow(count), note))).toContain("unsupported row link label")
  })

  it.each([
    ["twice in one link", list, listBody(inRow(label, count, count), note), "primary.tabs[].link1: primary.tabs[].count"],
    ["in a link and beside it in the row", list, listBody(inRow(label, count) + count, note), "primary.tabs[].link1: primary.tabs[].count"],
    ["in two links", apart, apartBody([1, 1, 3], words("primary.count2")), "primary.link2: primary.count1"],
    ["in a link and outside", apart, apartBody([1, 2, 3], words("primary.count1")), "primary.link1: primary.count1"],
  ])("refuses a text drawn %s", async (_case, one, body, where) => {
    const message = `${where} is drawn more than once; a text in a link is drawn once in the whole block`
    expect(renderer(one, body).validate().join("\n")).toContain(message)
    await expect(previewBlockSpecPersistence(one, { rendererBody: body })).rejects.toThrow(message)
  })
})
