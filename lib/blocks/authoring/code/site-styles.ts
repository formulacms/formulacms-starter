import { parseColor } from "../../../design-system/color"
import type { FromCodeFields } from "../renderer-expression-rule"
import { greyTwins, isPanel } from "./dark-twins"
import { above, colourOf, contrastOf, contrastsOf, enough, isLeaf, look, momentOf, palette, picture, readTags, siteColoursOf, steps, widthOf, winner,
  type Contrast, type Rgb, type Span, type State, type Tag } from "./dark-version"
import { classParts, ownName } from "./paint-containment"
import { repairFault, type RepairFault } from "./repair"
import { readSiteTable } from "./site-table"
import { siteStyleFaults } from "./site-styles-check"

// The site version of a copied block: its font, its corners, its greys and its main colour become those of the site.
// Only what is clear changes. The rest stays as pasted and is named: AI can answer it with a table. This code calls no AI.

/** Why a colour stays as pasted. `state`: a hover, or another state, that is unclear or would not show.
 * `contrast`: with the colours of the site somebody could not read it. */
export type OpenReason = "tint" | "area" | "second colour" | "unread" | "picture" | "part" | "state" | "contrast"
/** One class that stays as pasted. Tags with the same open classes in the same surroundings have one `row`. */
export type OpenPlace = { row: number; tag: number; pasted: string; reason: OpenReason }

/** One colour class of the paste. `states`: its conditions without widths and `dark`. */
type Slot = {
  i: number; at: number; token: string; property: string; value: string; opacity?: string
  when: string; states: string[]; dark: boolean; own: boolean
  /** Undefined: a grey, or white or black. */
  family?: string; shade: number; readable: boolean; open?: OpenReason
}
type Ground = "page" | "brand" | "open" | "picture"

const line = /^(?:border(?:-[xytrbles])?|divide|ring|inset-ring|outline)$/
const ink = /^(?:text|fill|stroke|decoration|placeholder)$/
const focus = /^(?:group-|peer-|has-)?focus(?:-visible|-within)?(?:\/.+)?$|^has-\[.*:focus.*\]$/
const noOutline = /^outline-(?:none|hidden|0|transparent)$/
/** A line of a state of focus that can be seen without the outline of the browser. */
const focusLine = /^(?:(?:inset-)?ring(?:-(?:[1-9]\d*|\[[\d.]+(?:px|rem)\]))?|outline-(?:solid|dashed|dotted|double))$/
const corner = /^rounded(?:-([trbl]{1,2}|[se]{1,2}))?(?:-(.+))?$/
const fontFamily = /^font-(?:sans|serif|mono|\[(?!\d|number:|weight:|var\().*\]|\(family-name:.*\))$|^\[font-family:/
const colourless = /^border(?:-[xytrbles])?(?:-[1-9]\d*)?$/

function slotOf(token: string, i: number, at: number, site: ReturnType<typeof siteColoursOf>): Slot | undefined {
  const { conditions, name } = classParts(token)
  const found = colourOf(name, site.light, true)
  const dark = conditions.includes("dark")
  // Without a colour of its own, or with a name of the site already.
  if (!found || !dark && (/^(?:transparent|current|inherit)$/.test(found.value) || !palette.has(found.value) && site.light.has(`--color-${found.value}`))) return
  const [, family, shade] = /^([a-z]+)-(\d+)$/.exec(found.value) ?? []
  const grey = /^(?:white|black)$/.test(found.value) || greyTwins.has(`bg-${family}-50`)
  const rest = conditions.filter(one => one !== "dark")
  return { i, at, token, ...found, when: rest.join(":"), states: rest.filter(one => !widthOf(one)), dark, own: ownName(token) !== undefined,
    family: grey ? undefined : family ?? found.value, shade: Number(shade ?? 0), readable: !!found.paint }
}

/** Whether the field of a tag is a title of the block. */
function isTitle(field: string | undefined, fields: FromCodeFields) {
  let [list, last]: [FromCodeFields | undefined, FromCodeFields[string] | undefined] = [fields, undefined]
  for (const name of (field ?? "").replace(/^primary\.|\[[^\]]*\]/g, "").split(".")) [last, list] = [list?.[name], list?.[name]?.item?.fields]
  return !!(last?.config as { heading?: unknown } | undefined)?.heading
}

/** The corner of the site, with the direction and the conditions of the pasted one. A circle stays. */
function cornerOf(token: string, tokens: string[]) {
  const { conditions, before, name, after } = classParts(token)
  const [whole, side, size = ""] = corner.exec(name) ?? []
  if (!whole || /^(?:none|\[0(?:px|rem)?\])$/.test(size)) return token
  const place = (all: string[]) => all.filter(one => !widthOf(one)).join(":")
  // Each width that sets a size sets the same width and height.
  const sizes = new Map<string, Record<string, string>>()
  for (const one of tokens.map(classParts)) {
    const [, side, value = ""] = /^(w|h|size)-(.+)$/.exec(one.name) ?? []
    if (side && place(one.conditions) === place(conditions)) sizes.set(one.conditions.join(":"), { ...sizes.get(one.conditions.join(":")), ...(side === "size" ? { w: value, h: value } : { [side]: value }) })
  }
  if (!side && size === "full" && sizes.size && [...sizes.values()].every(({ w, h }) => w === h)) return token
  return `${before}rounded${side ? `-${side}` : ""}-lg${after}`
}

/** The copy with the classes of `made`. Only the text of a className that changed is written again, from the end to the start. */
function written(copy: string, pasted: Tag[], made: Tag[]) {
  const places = pasted.flatMap(({ tokens, nameEnd, classStart, classEnd, classCode }, i) => {
    const next = made[i]!.tokens
    const more = next.slice(tokens.length).join(" ")
    if (classCode) return more ? classCode.map((at, end) => ({ from: at, to: at, text: end ? "}`" : `\`${more} \${` })) : []
    if (classStart === undefined) return more ? [{ from: nameEnd, to: nameEnd, text: ` className="${more}"` }] : []
    let at = 0
    const text = copy.slice(classStart, classEnd).replace(/(\s*)(\S+)/g, (_all, space: string) => next[at++] ? space + next[at - 1] : "")
    return tokens.every((token, at) => token === next[at]) && !more ? []
      : [{ from: classStart, to: classEnd!, text: (next[0] ? text : text.trimStart()) + (more && text.trim() ? " " : "") + more }]
  })
  return places.sort((a, b) => b.from - a.from).reduce((body, { from, to, text }) => body.slice(0, from) + text + body.slice(to), copy)
}

/** What AI drew without a paste (Prompt and Snapshot), with the title font of the site on each title that does not have it. */
export function withTitleFont(body: string, fields: FromCodeFields) {
  const [drawn, made] = [readTags(body), readTags(body)]
  drawn.forEach(({ tokens, field, classCode }, i) => {
    if (!isTitle(field, fields) || tokens.includes("font-public-heading") || classCode && body.slice(...classCode).includes("font-public-heading")) return
    made[i]!.tokens = [...tokens.map(token => fontFamily.test(classParts(token).name) ? "" : token), "font-public-heading"]
  })
  return written(body, drawn, made)
}

/** How far two colours are from each other for the eye: OKLab, times 100. A difference of 2 can just be seen. */
function apart(a: Span | undefined, b: Span | undefined) {
  if (!a || !b) return a === b ? 0 : Infinity
  const [one, two] = [a, b].map(([rgb]) => {
    const { r, g, b } = parseColor(`rgb(${rgb.map(value => Math.max(0, value).toFixed(3)).join(" ")})`)!
    const [l, m, s] = [[0.4122214708, 0.5363325363, 0.0514459929], [0.2119034982, 0.6806995451, 0.1073969566], [0.0883024619, 0.2817188376, 0.6299787005]]
      .map(([x, y, z]) => Math.cbrt(x! * r + y! * g + z! * b)) as [number, number, number]
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s]
  }) as unknown as [Rgb, Rgb]
  return 100 * Math.hypot(...one.map((value, i) => value - two[i]!))
}

/** `open`: each class that stays as pasted. `asked`: what a table can answer, before any place went back to the paste, and `decided`,
 * the body of that moment. `faults`: what is wrong with the table. Those places stay as pasted. */
export type SiteVersion = { body: string; open: OpenPlace[]; contrasts: Contrast[]; asked: OpenPlace[]; decided: string; faults: RepairFault[] }

/** The body of an exact copy with the styles of the site, from the text of `app/globals.css`. `fields` say which text is a title.
 * `table`: the answers for `asked`, row -> pasted class -> class with a colour name of the site, or "keep". */
export function siteStyles(copy: string, fields: FromCodeFields, css: string, table?: Record<string, unknown>): SiteVersion {
  const site = siteColoursOf(css)
  const [pasted, made] = [readTags(copy), readTags(copy)]
  const all = pasted.flatMap(({ tokens }, i) => tokens.flatMap((token, at) => slotOf(token, i, at, site) ?? []))
  const slots = all.filter(({ dark }) => !dark)
  for (const { i, at, dark } of all) if (dark) made[i]!.tokens[at] = ""
  pasted.forEach(({ tokens, field }, i) => {
    const next = made[i]!.tokens
    tokens.forEach((token, at) => { next[at] = fontFamily.test(classParts(token).name) ? "" : next[at] && cornerOf(token, tokens) })
    if (isTitle(field, fields) && !tokens.includes("font-public-heading")) next.push("font-public-heading")
    const always = tokens.map(classParts).filter(({ conditions }) => conditions.every(widthOf)).map(({ name }) => name)
    if (always.some(name => colourless.test(name)) && !always.some(name => /^border/.test(colourOf(name, site.light, true)?.property ?? ""))) next.push("border-border")
  })

  /** The line colour of the site is pale by itself: a dark line that is see-through takes it whole, or nobody would see it. */
  const whole = ({ property, value, family, shade }: Slot, name: string) => name === "border" && line.test(property) && !family && (value === "black" || shade >= 500)
  const put = (slot: Slot, name: string, share = whole(slot, name) ? undefined : slot.opacity) => {
    const { i, at, token, property } = slot
    const { before, after } = classParts(token)
    made[i]!.tokens[at] = `${before}${property}-${name}${share ? `/${share}` : ""}${after}`
  }
  /** The `dark:` classes that belong to a class. */
  const darkOf = (slot: Slot) => all.filter(one => one.dark && one.i === slot.i && one.property === slot.property && one.when === slot.when)
  /** Back to the paste. */
  const keep = (slot: Slot, why: OpenReason) => {
    slot.open ??= why
    for (const one of [slot, ...darkOf(slot)]) made[one.i]!.tokens[one.at] = one.token
  }
  const stateOf = (tag: Tag, states: string[], dark = false, width = 5): State => ({ ...momentOf(states, tag), dark, width, strict: true })
  const probe = (parent: Tag | undefined, tokens: string[] = []): Tag => ({ n: 0, name: "KitIcon", tokens, children: [], parent, nameEnd: 0 })
  const seeThrough = (opacity?: string) => Number(opacity ?? 100) < 50
  const winning = (tag: Tag, property: string, state: State) => winner(tag, state, name => {
    const found = colourOf(name, site.light, true)
    return found?.property === property ? { ...found, name } : undefined
  })
  /** What a tag stands on: the page or a pale part of it, a place in the main colour of the site, or a place that is open. */
  const groundOf = (tag: Tag | undefined, states: string[] = []): Ground => {
    const found = new Set(steps.map((width): Ground => {
      let ground: Ground = "page"
      if (tag) above(tag, one => {
        const state = stateOf(tag, states, false, width)
        const back = winning(one, "bg", state)
        if (one.tokens.some(token => picture.test(ownName(token) ?? "")) || one.children.some(({ name, tokens }) => name === "KitImage" && tokens.includes("absolute"))) ground = "picture"
        else if (!back || back.value === "transparent" || seeThrough(back.opacity)) return false
        else ground = back.value === "brand" ? "brand" : /^(?:background|muted|card|popover)$/.test(back.value) ? "page" : "open"
        return true
      })
      return ground
    }))
    return found.size === 1 ? [...found][0]! : found.has("picture") ? "picture" : "open"
  }
  /** Whether all texts on a pasted background are white or pale. */
  const whiteOn = (place: number) => slots.every(({ i, property, states, value, shade }) => property !== "text" || states.length || value === "white" || shade > 0 && shade <= 300 ||
    above(pasted[i]!, tag => slots.some(slot => pasted[slot.i] === tag && slot.property === "bg" && !slot.states.length && !seeThrough(slot.opacity))) !== pasted[place])
  const fills = ({ property, shade, value, opacity }: Slot) => property === "bg" && (shade >= 500 || value === "black") && !seeThrough(opacity)
  const solid = (slot: Slot) => !!slot.family && fills(slot)
  const families = new Set(slots.flatMap(({ family }) => family ?? []))
  const filled = new Set(slots.filter(slot => solid(slot) && !slot.states.length && /^(?:a|button)$/.test(pasted[slot.i]!.name)).map(({ family }) => family))
  const main = families.size === 1 ? [...families][0] : filled.size === 1 ? [...filled][0] : undefined

  /** The colour of a property as a visitor sees it. */
  const shown = (tags: Tag[], { i, property }: Slot, states: string[], dark: boolean, width = 5): Span | undefined => {
    const tag = tags[i]!
    const state = stateOf(tag, states, dark, width)
    if (property === "bg") return look(probe(tag), state, site).back
    const name = winning(tag, property, state)?.name
    return name || property === "text" ? look(probe(ink.test(property) || property === "divide" ? tag : tag.parent, name ? [name.replace(property, "text")] : []), state, site).text : undefined
  }
  /** Whether a text, an icon or a line can be read as it is now, in light and in dark. `perhaps`: also where nobody knows. */
  const canBeRead = (slot: Slot, perhaps = false) => [false, true].every(dark => steps.every(width => {
    const tag = made[slot.i]!
    const state = stateOf(tag, slot.states, dark, width)
    const seen = slot.property === "text" ? made.filter(leaf => isLeaf(leaf) && above(leaf, one => one === tag)).map(leaf => ({ leaf, ...look(leaf, state, site) })).filter(({ textFrom }) => textFrom === tag)
      : [{ leaf: probe(tag), ...look(probe(tag), state, site), text: shown(made, slot, slot.states, dark, width) ?? look(probe(tag), state, site).text }]
    return seen.every(({ leaf, ...one }) => contrastOf(one)[perhaps ? "high" : "low"] >= enough(leaf, one))
  }))
  const first = (slot: Slot, name: string, perhaps: boolean) => {
    put(slot, name)
    if (name !== "foreground" && !canBeRead(slot, perhaps)) put(slot, "foreground")
  }
  const reasonOf = ({ family, shade, readable }: Slot): OpenReason => !readable ? "unread" : !family ? "area" : family !== main ? "second colour" : shade < 300 ? "tint" : "area"

  /** Gives a class its name of the site. Returns why not when that is not clear. */
  const map = (slot: Slot): OpenReason | undefined => {
    const { i, property, value, family, shade, opacity, states, when } = slot
    const tag = made[i]!
    if (!slot.own) return "part"
    if (!ink.test(property) && !line.test(property) && property !== "bg") return "picture"
    const pale = value === "white" || shade > 0 && shade <= 300
    const mine = family !== undefined && family === main && shade >= 300
    if (property === "bg") {
      const outer = groundOf(tag.parent, states)
      const beside = pasted[i]!.tokens.map(classParts).filter(one => one.conditions.join(":") === when).map(({ name }) => name)
      const pair = isPanel(beside) ? undefined : greyTwins.get(`bg-${value}`)?.slice(3)
      if (pair && !(seeThrough(opacity) && outer !== "page")) return void put(slot, pair)
      if (pale && outer === "brand" && seeThrough(opacity)) return void put(slot, "brand-foreground")
      if (outer === "picture" && seeThrough(opacity)) return "picture"
      if (family !== main || !solid(slot) || outer !== "page" || !states.length && !whiteOn(i)) return reasonOf(slot)
      return void put(slot, "brand")
    }
    const outside = line.test(property) && property !== "divide"
    if (outside && mine && winning(tag, "bg", stateOf(tag, states))?.value === "brand") return void put(slot, "brand")
    const ground = groundOf(outside ? tag.parent : tag, states)
    if (ground === "picture") return ground
    if (ground === "open") return "area"
    if (ground === "brand") return pale ? void put(slot, "brand-foreground") : reasonOf(slot)
    if (mine) return void first(slot, "brand", false)
    if (outside || property === "divide") return !family && shade > 0 ? void put(slot, "border") : reasonOf(slot)
    const pair = greyTwins.get(`text-${value}`)?.slice(5)
    return pair ? void first(slot, pair, true) : reasonOf(slot)
  }

  const order = ({ property }: Slot) => property === "bg" ? 0 : ink.test(property) ? 1 : 2
  const base = slots.filter(({ states }) => !states.length)
  for (const slot of base.toSorted((a, b) => order(a) - order(b))) {
    const why = map(slot)
    if (why) keep(slot, why)
  }
  /** How far a state is from the one before it, in the mode where that is less. */
  const step = (tags: Tag[], slot: Slot) => Math.min(...[false, true].map(dark => apart(shown(tags, slot, [], dark), shown(tags, slot, slot.states, dark))))
  /** Whether a state may look like its base. Not when it is all that shows where the keyboard is. */
  const mayHide = ({ i, states }: Slot) => {
    const tokens = pasted[i]!.tokens.map(classParts)
    const lines = tokens.filter(({ conditions }) => conditions.some(one => focus.test(one))).map(({ name }) => name)
    return states.every(state => !focus.test(state) || !(/^focus(?:-visible)?$/.test(state) ? [pasted[i]!] : pasted).some(tag => tag.tokens.some(token => noOutline.test(classParts(token).name)))) ||
      lines.some(name => focusLine.test(name) || /^outline-[1-9]/.test(name) && !tokens.some(({ name }) => /^outline-(?:none|hidden)$/.test(name))) ||
      tokens.some(({ name }) => colourless.test(name)) && lines.some(name => /^border/.test(colourOf(name, site.light)?.property ?? ""))
  }
  /** The states that are a paler form of their base: its name, and what they can still take when nobody can read a text there. */
  const faded = new Map<Slot, { name: string; more: string[] }>()
  /** A filled place under the pointer takes its own name, as far as it shows. */
  const fade = (slot: Slot, name: string) => ["80", "70", "60"].some(share => { put(slot, name, share); return step(made, slot) >= step(pasted, slot) / 2 }) &&
    !!faded.set(slot, { name, more: mayHide(slot) ? ["90", ""] : ["90"] })
  /** Whether a state that shows in the paste still shows. */
  const shows = (group: Slot[]) => {
    const changing = group.filter(slot => step(pasted, slot) > 0)
    return !changing.length || changing.some(slot => step(made, slot) >= Math.min(2, step(pasted, slot)))
  }
  // What changes together under the pointer, or in another state, is decided together.
  const groups = [...Map.groupBy(slots.filter(({ states }) => states.length), ({ i, when }) => `${i} ${when}`).values()].map(group => {
    const lines = group.filter(({ states, property }) => line.test(property) && states.some(one => focus.test(one)))
    for (const slot of lines) put(slot, "ring")
    return group.filter(slot => !lines.includes(slot)).sort((a, b) => order(a) - order(b))
  })
  for (const others of groups) {
    const back = others.find(({ property, family }) => property === "bg" && family && family === main)
    const own = back && winning(made[back.i]!, "bg", stateOf(made[back.i]!, []))?.value === "brand"
    const under = base.find(slot => slot.open && others.some(({ i, property }) => slot.i === i && slot.property === property))
    let why: OpenReason | undefined = under && (under.open === "picture" ? "picture" : "state")
    why ??= others.map(slot => slot === back && own ? void put(slot, "brand", "80") : map(slot)).find(one => one)
    if (!why && !(back && own ? fade(back, "brand") : shows(others))) why = "state"
    if (why) for (const slot of others) keep(slot, why)
  }

  /** Classes that are open now. Tags with the same ones on the same ground have one row. */
  const placesOf = (which: Slot[]) => {
    const rows = new Map<string, number>()
    return pasted.flatMap((_tag, i) => {
      const mine = which.filter(slot => slot.i === i && slot.open)
      const key = `${mine.map(({ token }) => token).join(" ")} on ${groundOf(made[i]!.parent)}`
      if (mine.length && !rows.has(key)) rows.set(key, rows.size + 1)
      return mine.map(slot => ({ slot, row: rows.get(key)! }))
    })
  }
  // A link has two forms with one number.
  const told = (places: ReturnType<typeof placesOf>) => places.filter(({ slot: { i } }) => pasted.findIndex(({ n }) => n === pasted[i]!.n) === i)
    .map(({ slot: { i, token, open }, row }): OpenPlace => ({ row, tag: pasted[i]!.n, pasted: token, reason: open! }))

  /** The other states of an open filled place, each with its base: code makes them from the answer. */
  const shades = new Map(slots.filter(slot => slot.states.length && slot.open && fills(slot)).flatMap(slot => {
    const one = base.find(one => one.i === slot.i && one.open && fills(one) && one.family === slot.family)
    return one ? [[slot, one]] : []
  }))
  // What stands on a picture or a gradient keeps its colour: nobody could say whether another one can be read there.
  const places = placesOf(slots.filter(slot => slot.open !== "picture" && !shades.has(slot)))
  const [asked, decided] = [told(places), written(copy, pasted, made)]
  const { faults, names } = table ? readSiteTable(table, asked, css) : { faults: [] as RepairFault[], names: undefined }
  /** Each class that AI gave a name, with its row. */
  const answered = new Map(places.filter(({ slot, row }) => names?.has(`${row} ${slot.token}`)).map(({ slot, row }) => [slot, row]))
  const nameOf = (slot: Slot) => names!.get(`${answered.get(slot)} ${slot.token}`)!
  const shaded = [...shades].filter(([, one]) => answered.has(one))
  for (const slot of [...answered.keys(), ...shaded.map(([slot]) => slot)]) {
    slot.open = undefined
    for (const { i, at } of darkOf(slot)) made[i]!.tokens[at] = ""
  }
  for (const slot of answered.keys()) put(slot, nameOf(slot))
  for (const [slot, one] of shaded) if (!fade(slot, nameOf(one))) keep(slot, "state")
  for (const group of groups) {
    const row = group.map(slot => answered.get(slot)).find(one => one)
    if (!row || shows(group)) continue
    faults.push(repairFault(["state", `row ${row}`, `another colour than without ${group[0]!.when}:, in light and in dark`, group.map(({ i, at }) => made[i]!.tokens[at]).join(" ")]))
    for (const slot of group) keep(slot, "state")
  }

  /** The site name that a class has now. */
  const nameNow = ({ i, at, property }: Slot) => classParts(made[i]!.tokens[at]!).name.slice(property.length + 1).split("/")[0]!
  /** Whether a class has the colour that the site gives for texts on this background, and stands on it. */
  const pairOf = (slot: Slot, back: Slot) => {
    const name = nameNow(back)
    return back.property === "bg" && !!name && nameNow(slot) === `${name}-foreground` &&
      above(made[slot.i]!, tag => tag.tokens.some(token => ownName(token)?.split("/")[0] === `bg-${name}`)) === made[back.i]
  }
  /** What goes back together. A place is each class of one property on a tag, with its states and its dark classes.
   * What has the colour for texts on it goes with it. */
  const together = (start: Slot[]) => {
    const gone = new Set(start)
    for (const one of gone) for (const slot of all) {
      if (pasted[one.i]!.n === pasted[slot.i]!.n && one.property === slot.property || pairOf(slot, one)) gone.add(slot)
    }
    return [...gone]
  }
  const goBack = (start: Slot[], why: OpenReason) => {
    for (const slot of together(start)) {
      made[slot.i]!.tokens[slot.at] = slot.token
      if (!slot.dark) slot.open ??= why
    }
  }
  // A place never mixes a colour of the paste with one of the site: not in its base, in a state or at a width.
  goBack(slots.filter(({ open, own }) => open && own), "state")

  const floats = (tag: Tag) => tag.tokens.some(token => /^(?:absolute|fixed|sticky)$/.test(ownName(token) ?? ""))
  /** The tags that can give a text its colour or what lies behind it: those around it, and the parts that lie on one of those. */
  const around = (leaf: Tag) => {
    const chain: Tag[] = []
    above(leaf, tag => { chain.push(tag); return false })
    return [...chain, ...pasted.filter(tag => above(tag, one => floats(one) && !chain.includes(one) && chain.includes(one.parent!)))]
  }
  const slotsOf = (tag: Tag) => all.filter(({ i }) => pasted[i]!.n === tag.n)
  const given = (tag: Tag) => [...answered.keys()].some(({ i }) => pasted[i] === tag)
  /** The place that makes a contrast bad: the one that cures it when it goes back, what AI answered first. */
  const causeOf = ({ tag: leaf }: Contrast) => {
    const changed = around(pasted.find(({ n }) => n === leaf)!).filter(tag => slotsOf(tag).some(({ i, at, token }) => pasted[i] === tag && made[i]!.tokens[at] !== token))
      .sort((a, b) => Number(given(b)) - Number(given(a)))
    return changed.find(tag => {
      const gone = together(slotsOf(tag))
      const body = written(copy, pasted, made.map((one, i) => ({ ...one, tokens: one.tokens.map((token, at) => gone.find(slot => slot.i === i && slot.at === at)?.token ?? token) })))
      return !contrastsOf(body, copy, site).some(({ tag, says }) => tag === leaf && says === "bad")
    }) ?? changed[0]
  }

  /** Makes the paler states at a text less pale, each only as far as this contrast needs it. Returns whether that cures it. */
  const raise = ({ tag: leaf, mode }: Contrast) => {
    const near = around(pasted.find(({ n }) => n === leaf)!)
    const states = [...faded].filter(([slot, { more }]) => more.length && !slot.open && near.some(({ n }) => n === pasted[slot.i]!.n))
    if (!states.length) return false
    const cured = () => !contrastsOf(written(copy, pasted, made), copy, site).some(one => one.tag === leaf && one.mode === mode && one.says === "bad")
    const had = states.map(([{ i, at }]) => made[i]!.tokens[at]!)
    for (const [slot, { name, more }] of states) put(slot, name, more.at(-1)!)
    const can = cured()
    states.forEach(([slot, { name, more }], one) => {
      made[slot.i]!.tokens[slot.at] = had[one]!
      while (can && !cured()) put(slot, name, more.shift()!)
    })
    return can
  }

  for (let start = true; ;) {
    const body = written(copy, pasted, made)
    const contrasts = contrastsOf(body, copy, site)
    const bad = contrasts.filter(({ says }) => says === "bad")
    // A colour that this code made paler gives way before a whole place does, and before AI is told of a fault.
    if (bad.some(raise)) continue
    if (start) for (const one of bad) {
      const near = around(pasted.find(({ n }) => n === one.tag)!)
      const rows = new Set([...answered].filter(([{ i }]) => near.includes(pasted[i]!)).map(([, row]) => row))
      if (rows.size) faults.push(repairFault(["contrast", `row ${[...rows].join(" and ")}`, `${one.field ?? "the text"} is easy to read in ${one.mode}`, "too little contrast"]))
    }
    start = false
    const place = bad[0] && causeOf(bad[0])
    if (place) {
      goBack(slotsOf(place), "contrast")
      continue
    }
    const [other] = siteStyleFaults(copy, body, css)
    if (other) throw new Error(`The site version of a block is not its copy: ${other}`)
    return { body, open: told(placesOf(slots)), contrasts, asked, decided, faults }
  }
}
