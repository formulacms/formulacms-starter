// Release 0.5.5 steps 5.3 and 7c: what a block cannot hold leaves the paste before AI reads it, and gets its name.
import { describe, expect, it } from "vitest"
import { joinOpacity } from "./old-opacity"
import { takeOut } from "./take-out"

const squeezed = (code: string) => code.replace(/\s+/g, " ").replace(/> </g, "><").trim()
/** What stays, after a check that it stays in its place, and the names of what went. Only a picture and `hidden` are new. */
function cut(paste: string) {
  const { code, lost } = takeOut(paste)
  expect(code).toHaveLength(paste.length)
  const old = code.replace(/<img [^>]*>/g, all => paste.includes(all) ? all : all.replace(/./g, " ")).replace(/hidden/g, (all, at) => paste.startsWith(all, at) ? all : "      ")
  for (const [i, char] of [...old].entries()) if (char.trim()) expect(char).toBe(paste[i])
  expect(code.split("\n")).toHaveLength(paste.split("\n").length)
  return [squeezed(code), lost.map(({ key }) => key)]
}

const title = '<h2 class="text-lg">Our tours</h2>'
const field = '<label for="mail">Mail</label><input id="mail" type="email">'

describe("what a block cannot hold", () => {
  it.each<[string, string, string, string[]]>([
    // The forms of real free sections, written new. The radio buttons of a table are no form of their own.
    ["a table with radio buttons beside a title, and its frame", `<section>\n${title}\n<div class="overflow-auto">\n<table><tbody><tr>\n<td><input name="plan" type="radio"></td></tr></tbody></table></div>\n<a href="#">Read more</a></section>`,
      `<section>${title}<a href="#">Read more</a></section>`, ["table"]],
    ["a form without an input that a block has, with all that is in it", `<section>${title}\n<form action="#"><label>Photo <input type="file"></label>\n<button>Send</button></form><p>No spam.</p></section>`,
      `<section>${title}<p>No spam.</p></section>`, ["form"]],
    // The only email input is required, and the result says so.
    ["the address of a form, which stays", `<section>${title}\n<form action="/send" method="post">${field}\n<button>Send</button></form><p>No spam.</p></section>`,
      `<section>${title}<form >${field}<button>Send</button></form><p>No spam.</p></section>`, ["input-required"]],
    ["a map that fills the back, and two loose fields with their labels", `<section class="relative">
<div class="absolute inset-0"><iframe src="https://maps.google.com/maps?q=Quebec" title="map"></iframe></div>
<div class="p-8">${title}<div class="mb-4"><label for="a">Mail</label>\n<input id="a"></div><div><label for="b">Message</label><textarea id="b"></textarea></div><button>Send</button></div></section>`,
      `<section class="relative"><div class="absolute inset-0"><img alt="map"></div><div class="p-8">${title}<button>Send</button></div></section>`, ["form", "form"]],
    ["a sound and another page", `<div>${title}<audio src="b.mp3"></audio><iframe src="https://example.com/"></iframe></div>`,
      `<div>${title}</div>`, ["audio", "embedded-page"]],
  ])("%s", (_name, paste, left, lost) => expect(cut(paste)).toEqual([left, lost]))

  it("a loose field takes its label and what only serves it, and nothing else", () => {
    // An eye button in the box of the field. The link to a new password is a content of its own.
    expect(cut(`<div><div class="flex"><label class="text-sm">Password</label><a href="#" class="text-xs">Forgot it?</a></div>
<div class="relative"><button class="absolute"><svg viewBox="0 0 24 24"><path d="M1 1h9"/></svg></button><input type="password"></div></div>`))
      .toEqual(['<div><div class="flex"><a href="#" class="text-xs">Forgot it?</a></div></div>', ["form"]])
    expect(cut(`<div>${title}<label>Address</label><div class="flex"><p class="px-3">https://</p><input type="text"></div></div>`)).toEqual([`<div>${title}</div>`, ["form"]])
    // Beside a button with words, a text, or a label for something else, only the field and its own label go.
    expect(cut(`<div class="flex"><div>${field}</div><button>Subscribe</button></div>`)).toEqual(['<div class="flex"><button>Subscribe</button></div>', ["form"]])
    expect(cut('<div><label>Plans</label><p>From 9 euros</p><input type="range"><p>a month</p></div>')).toEqual(["<div><label>Plans</label><p>From 9 euros</p><p>a month</p></div>", ["form"]])
    expect(cut('<label class="card"><h3>Send a file</h3><input type="file"></label>')).toEqual(['<label class="card"><h3>Send a file</h3></label>', ["form"]])
  })

  it("a map and a video become a picture of the same size, without their address and without a line in the list", () => {
    const map = (more: string) => `<section class="relative">\n<div class="absolute inset-0"><iframe\n  src="https://www.google.com/maps/embed?pb=!1m18!2sQuebec" ${more}></iframe></div>\n${title}</section>`
    const drawn = (img: string) => [`<section class="relative"><div class="absolute inset-0">${img}</div>${title}</section>`, []]
    expect(cut(map('width="100%" height="100%" class="absolute inset-0" style="filter: grayscale(1)" frameborder="0" title="map"')))
      .toEqual(drawn('<img class="absolute inset-0 w-full h-full" alt="map">'))
    // Its class comes before its attribute, as in a browser. A height alone holds for a page, not for a picture.
    expect(cut(map('width="100%" height="450" class="h-96"'))).toEqual(drawn('<img class="h-96 w-full" alt="">'))
    expect(cut(map('height="450"'))).toEqual(drawn('<img class="h-[450px]" alt="">'))
    expect(cut(`<div>${title}<video class="rounded-xl" width="640" height="360" controls poster="a.jpg"><source src="a.mp4"></video></div>`))
      .toEqual([`<div>${title}<img class="rounded-xl" width="640" height="360" alt=""></div>`, []])
    // A film in a closed window stays closed.
    expect(cut(`<div x-data="{ open: false }">${title}<iframe x-show="open" src="https://www.youtube.com/embed/x?list=map" title="Our &quot;tour&quot;"></iframe></div>`))
      .toEqual([`<div x-data="{ open: false }">${title}<img alt="Our &quot;tour&quot;" hidden></div>`, []])
  })

  it("a form in a closed window stays, and a second form goes and is named", () => {
    expect(cut(`<section>${title}<dialog class="p-4"><h3>Write to us</h3><form>${field}</form></dialog><dialog><form>${field}</form></dialog></section>`))
      .toEqual([`<section>${title}<dialog class="p-4"><h3>Write to us</h3><form>${field}</form></dialog></section>`, ["form", "input-required"]])
  })

  it("a paste without any such part stays as it is, empty boxes included", () => {
    const paste = `<section>${title}<div class="h-1 w-6"></div><button aria-label="Next"><svg viewBox="0 0 9 9"></svg></button><input type="hidden" value="1"></section>`
    expect(takeOut(paste)).toMatchObject({ code: paste, lost: [] })
  })
})

describe("an opacity as Tailwind 3 wrote it", () => {
  const joined = (list: string) => {
    const result = joinOpacity(list)
    expect(result.list).toHaveLength(list.length)
    return [squeezed(result.list), result.unsure]
  }
  it("goes to its colour, of the same property and under the same conditions", () => {
    expect(joined("h-full bg-gray-800 bg-opacity-40 px-8 text-white")).toEqual(["h-full bg-gray-800/40 px-8 text-white", []])
    expect(joined("bg-black hover:bg-opacity-[.15] border-r-2 border-gray-700 border-opacity-50 hover:bg-white"))
      .toEqual(["bg-black border-r-2 border-gray-700/50 hover:bg-white/15", []])
    // The class check refuses a slash beside a bracket, so a colour in brackets takes the opacity in its digits.
    expect(joined("bg-[#1f2937] bg-opacity-50 text-[#FFF] text-opacity-80")).toEqual(["bg-[#1f293780] text-[#FFFFFFcc]", []])
  })
  it("behind a condition, changes the plain colour there, and a colour there starts again at full", () => {
    expect(joined("bg-black bg-opacity-50 hover:bg-opacity-75")).toEqual(["bg-black/50 hover:bg-black/75", []])
    expect(joined("bg-black bg-opacity-50 hover:bg-white")).toEqual(["bg-black/50 hover:bg-white", []])
    expect(joined("hover:bg-white bg-opacity-50")).toEqual(["hover:bg-white bg-opacity-50", []])
    expect(joined("border-t-white focus:border-opacity-20!")).toEqual(["border-t-white focus:border-t-white/20!", []])
    // The new class is longer than the old one. The room comes from the pair.
    expect(joined("bg-indigo-600 group-hover:bg-opacity-5 bg-opacity-50")).toEqual(["bg-indigo-600/50 group-hover:bg-indigo-600/5", []])
    expect(joined("bg-indigo-600 group-hover:bg-opacity-5")).toEqual(["bg-indigo-600 group-hover:bg-opacity-5", ["indigo-600"]])
  })
  it("stays, and the colour is named, when its colour is not certain", () => {
    // A real pasted tooltip, and two conditions that can both be true.
    expect(joined("bg-white dark:bg-gray-900 group-hover:bg-opacity-0")).toEqual(["bg-white dark:bg-gray-900 group-hover:bg-opacity-0", ["white", "gray-900"]])
    expect(joined("bg-black hover:bg-opacity-75 focus:bg-opacity-50")).toEqual(["bg-black hover:bg-opacity-75 focus:bg-opacity-50", ["black", "black"]])
    // The opacity speaks of a decoration, which has no colour of its own; and a colour that keeps its own opacity.
    expect(joined("bg-black before:bg-opacity-50")).toEqual(["bg-black before:bg-opacity-50", ["black"]])
    expect(joined("bg-black hover:bg-transparent hover:bg-opacity-50")).toEqual(["bg-black hover:bg-transparent hover:bg-opacity-50", ["black"]])
    expect(joined("border-t-red-500 border-b-blue-500 border-opacity-50")).toEqual(["border-t-red-500 border-b-blue-500 border-opacity-50", ["red-500", "blue-500"]])
    // It does nothing there, also not in Tailwind 3.
    expect(joined("text-white bg-opacity-50")).toEqual(["text-white bg-opacity-50", []])
  })
  it("in a paste, each colour has its place", () => {
    const paste = '<section class="bg-black bg-opacity-40">\n<p class=\'text-white before:text-opacity-80\'>Sale</p></section>'
    expect(takeOut(paste)).toMatchObject({ code: paste.replace("bg-black bg-opacity-40", list => "bg-black/40".padEnd(list.length)), lost: [{ key: "colour", value: "white", at: paste.indexOf("text-white") }] })
  })
})

describe("a part that a script opens and closes", () => {
  // The menu of a real hero of a free library, with a line break in its tag.
  const menu = "absolute inset-x-0 z-20 w-full px-6 bg-white lg:relative lg:opacity-100 lg:translate-x-0"
  const hero = (data: string, classes = menu, first = "translate-x-0 opacity-100 ", more = "") => `<section class="bg-white">
<nav x-data="${data}" class="container p-6">
<div x-cloak${more} :class="[isOpen
  ? '${first}' : 'opacity-0 -translate-x-full']" class="${classes}"><a href="#">Home</a></div></nav>
<h2 class="text-3xl">Our tours</h2></section>`
  /** The classes of the menu, after a check that every tag and every line break around it stays in its place. */
  const look = (paste: string) => {
    const { code } = takeOut(paste)
    const [from, to] = [paste.indexOf("<div"), paste.indexOf('><a href="#"')]
    expect([code.length, code.slice(0, from + 4), code.slice(to)]).toEqual([paste.length, paste.slice(0, from + 4), paste.slice(to)])
    expect(code.split("\n")).toHaveLength(paste.split("\n").length)
    return squeezed(code.slice(from, to))
  }
  it("looks as the page looks before any click", () => {
    expect(look(hero("{ isOpen: false }"))).toBe(`<div x-cloak class="${menu} opacity-0 -translate-x-full"`)
    expect(look(hero("{ isOpen: true }"))).toBe(`<div x-cloak class="${menu} translate-x-0 opacity-100"`)
  })
  const icon = (show: string) => `<svg x-show="${show}" viewBox="0 0 9 9"><title>Menu</title><path d="M1 1h9"/></svg>`
  const button = (icons: string) => `<div x-data="{ isOpen: false }"><button type="button" aria-label="toggle menu">${icons}</button></div>`
  /** The tag as it stands when it is closed before any click. */
  const closed = (code: string) => code.replace(/x-show="[^"]*"/, "hidden")
  it("a menu button keeps both icons, and the one that a click shows is hidden", () => {
    expect(cut(button(`${icon("!isOpen")}\n${icon("isOpen")}`))).toEqual([button(icon("!isOpen") + closed(icon("isOpen"))), []])
    // `hidden` once, also where the paste has it.
    expect(cut(`<div x-data="{ open: false }">${title}<p x-show="open" hidden>Yes</p></div>`)).toEqual([`<div x-data="{ open: false }">${title}<p hidden>Yes</p></div>`, []])
  })
  it("a colour choice keeps every tick, and only that of the chosen colour shows", () => {
    const colour = (name: string, selected: boolean, tick: string) =>
      `<div x-data="{ selected: ${selected} }"><button aria-label="${name}" class="size-8 rounded-full bg-${name.toLowerCase()}-500">${tick}</button></div>`
    expect(cut(`<div class="flex">${colour("Red", false, icon("selected"))}${colour("Blue", true, icon("selected"))}</div>`))
      .toEqual([`<div class="flex">${colour("Red", false, closed(icon("selected")))}${colour("Blue", true, icon("selected"))}</div>`, []])
    // A box that only a form fills goes with it, as everywhere.
    expect(cut(`<section x-data="{ open: false }">${title}<div class="p-4"><div x-show="open"><form><input type="file"></form></div></div></section>`))
      .toEqual([`<section x-data="{ open: false }">${title}</section>`, ["form"]])
  })
  it("a question and the answer that it opens become one native part, and each line keeps its number (Landwind)", () => {
    // The form of a real page of a free library: each question is a button in a heading, and the first answer is open.
    const asked = (n: number, open: boolean, more = "") => `<h3 id="ask-${n}">
<button type="button" class="flex w-full" data-target="#answer-${n}" aria-expanded="${open}" aria-controls="answer-${n}">
<span>Question ${n}?</span>
${icon("other")}</button>
</h3>
<div id="answer-${n}" class="${open ? "" : "hidden"}" aria-labelledby="ask-${n}"><p>Answer ${n}</p>${more}</div>`
    const drawn = (n: number, open: boolean, more = "") => `<details${open ? " open" : ""}><summary class="flex w-full"><h3>Question ${n}?</h3>${icon("other")}</summary><div><p>Answer ${n}</p>${more}</div></details>`
    const paste = `<section>${title}\n${asked(1, true)}\n${asked(2, false, asked(3, false))}\n<p>Write to us</p></section>`
    const { code, lost } = takeOut(paste)
    expect(squeezed(code.replace(/\s+(?=>|<)/g, ""))).toBe(`<section>${title}${drawn(1, true)}${drawn(2, false, drawn(3, false))}<p>Write to us</p></section>`)
    expect([code.length, lost]).toEqual([paste.length, []])
    for (const words of ["Question 1", "Answer 1", "Question 2", "Answer 2", "Question 3", "Answer 3", "Write"]) {
      const line = (text: string) => text.slice(0, text.indexOf(words)).split("\n").length
      expect([words, line(code)]).toEqual([words, line(paste)])
    }
  })
  it("a question whose classes hold an opacity of Tailwind 3 becomes one native part with the joined colours, and the text keeps its length", () => {
    const paste = `<section>${title}
<button aria-controls="p" aria-expanded="false" class="bg-black bg-opacity-50 hover:bg-opacity-75">Hours</button>
<div id="p" class="hidden border-t border-white border-opacity-20"><p class="text-white text-opacity-80">Every day</p></div>
<p class="bg-black bg-opacity-40">Write to us</p></section>`
    const { code, lost } = takeOut(paste)
    expect(squeezed(code).replace(/ +(?=["<])/g, "")).toBe(`<section>${title}<details><summary class="bg-black/50 hover:bg-black/75">Hours</summary>` +
      '<div class="border-t border-white/20"><p class="text-white/80">Every day</p></div></details><p class="bg-black/40">Write to us</p></section>')
    expect([code.length, code.split("\n").length, code.indexOf("Write"), lost]).toEqual([paste.length, paste.split("\n").length, paste.indexOf("Write"), []])
  })
  it("a button and a panel that are no proven pair, or a menu, tabs, a filter or a panel over the page, stay as they are", () => {
    const pair = (button = "", panel = "", inside = "<p>Every day</p>", expanded = "false") => `<section>${title}<button aria-controls="p" aria-expanded="${expanded}" ${button}>Hours</button><div id="p" ${panel}>${inside}</div></section>`
    expect(takeOut(pair("", "hidden")).code).toContain("<details><summary>Hours</summary><div><p>Every day</p></div></details>")
    for (const paste of [
      pair("", "hidden").replace("aria-controls", "data-controls"), pair("", ""), pair('role="tab"', "hidden"), pair("", 'hidden class="absolute mt-2"'), pair("", 'class="hidden lg:flex"'), pair("", "popover"),
      pair("", "hidden", '<a href="#">Home</a><a href="#">Tours</a>'), pair("", "hidden").replace(/section/g, "nav"),
      // Two buttons for one panel, as the tabs of a real inbox have, and a panel at another place.
      pair("", "hidden").replace(title, '<button aria-controls="p">Note</button>'), pair("", "hidden").replace('<div id="p"', '<p>Open daily</p><div id="p"'),
    ]) expect(takeOut(paste).code).toBe(paste)
    expect(takeOut(pair("", "hidden", '<label>Boats <input type="checkbox"></label><p>All</p>')).code).not.toContain("<details")
  })
  it("an answer that a switch of the paste opens is a native part, and a panel without words stays, closed", () => {
    const question = (asked: string, answer: string, open = false) => `<div x-data="{ open: ${open} }"><button @click="open = !open">${asked}</button><div x-show="open" class="p-4">${answer}</div></div>`
    const part = (asked: string, answer: string, open = false) => `<div x-data="{ open: ${open} }"><details${open ? " open" : ""}><summary>${asked}</summary><div class="p-4">${answer}</div></details></div>`
    expect(squeezed(takeOut(`<section>${title}${question("Do you ship?", "<p>Yes, every day.</p>", true)}${question("Can I return it?", "<p>Within 30 days.</p>")}</section>`).code.replace(/ +(?=<)/g, "")))
      .toBe(`<section>${title}${part("Do you ship?", "<p>Yes, every day.</p>", true)}${part("Can I return it?", "<p>Within 30 days.</p>")}</section>`)
    const shop = question("The shop", '<img src="a.png" alt="">')
    expect(cut(shop)).toEqual([shop.replaceAll('x-show="open"', "hidden"), []])
    expect(cut(`<div x-data="{ open: false }">${title}<form x-show="open"></form></div>`)).toEqual([`<div x-data="{ open: false }">${title}</div>`, ["form"]])
  })
  it("a panel that is open at the start, or perhaps open, stays", () => {
    for (const data of ["{ isOpen: true }", "menu()", "{ isOpen: false }\" x-init=\"isOpen = true"]) {
      const paste = `<div x-data="${data}">${title}<div x-show="isOpen" class="border"><p>Every day</p></div></div>`
      expect(takeOut(paste)).toMatchObject({ code: paste, lost: [] })
    }
  })
  it("an opacity of Tailwind 3 in either list goes to its colour", () => {
    expect(look(hero("{ isOpen: true }", "p-4 bg-black", "bg-opacity-50 block"))).toBe('<div x-cloak class="p-4 bg-black/50 block"')
  })
  it("stays letter for letter when its start is not certain", () => {
    const wide = "{ isOpen: false }\" x-init=\"isOpen = window.innerWidth >= 1024"
    for (const paste of [hero(wide), hero("menu()"), hero("{ isOpen: false }", menu, "block", ' x-data="menu()"')]) expect(takeOut(paste).code).toBe(paste)
  })
})

describe("a tab or a button that is selected or pressed at the start", () => {
  // The class lists of real tabs, filters and code samples of a free library.
  /** The class lists, after a check that every tag and every line break stays in its place. */
  const lists = (paste: string) => {
    const { code, lost } = takeOut(paste)
    expect([code.length, code.replace(/[^\r\n]/g, ""), lost]).toEqual([paste.length, paste.replace(/[^\r\n]/g, ""), []])
    expect([...code.matchAll(/<\/?\w+/g)].map(({ index }) => index)).toEqual([...paste.matchAll(/<\/?\w+/g)].map(({ index }) => index))
    return [...code.matchAll(/class="([^"]*)"/g)].map(([, list]) => squeezed(list!))
  }
  const tab = (selected: boolean, classes: string, inside = "General") => `<button type="button" role="tab" aria-selected="${selected}" class="${classes}">\n${inside}</button>`
  it("the selected tab has its look without the condition, and the others lose nothing that shows", () => {
    const classes = "rounded-md px-3 text-sm\r\n text-gray-600 hover:text-gray-900\r\n aria-selected:bg-gray-100 aria-selected:text-gray-900"
    expect(lists(`<div>${tab(true, classes)}${tab(false, classes)}</div>`))
      .toEqual(["rounded-md px-3 text-sm hover:text-gray-900 bg-gray-100 text-gray-900", "rounded-md px-3 text-sm text-gray-600 hover:text-gray-900"])
  })
  it("the look of the selected tab wins under the pointer too, and in dark, as on the page", () => {
    // White words on the light ground of `hover:` could not be read.
    const classes = "text-gray-600 ring-1 ring-gray-300 hover:bg-gray-50 aria-selected:bg-indigo-600 aria-selected:text-white aria-selected:ring-indigo-600 dark:text-gray-300 dark:hover:bg-gray-800 dark:aria-selected:bg-indigo-300 dark:aria-selected:text-gray-900"
    expect(lists(`<div>${tab(true, classes)}</div>`)).toEqual(["ring-1 hover:bg-indigo-600 bg-indigo-600 text-white ring-indigo-600 dark:hover:bg-indigo-300 dark:bg-indigo-300 dark:text-gray-900"])
    // A look that the pressed button has only under the pointer stays there.
    expect(lists(`<button aria-pressed="true" class="text-gray-600 hover:bg-gray-100 aria-pressed:bg-gray-900 aria-pressed:text-white aria-pressed:hover:bg-gray-700">Open</button>`))
      .toEqual(["bg-gray-900 text-white hover:bg-gray-700"])
  })
  it.each([
    ["a link of the site has a colour under the pointer, so the tab says its own", "text-gray-600 hover:text-gray-900 aria-selected:text-indigo-600", "hover:text-indigo-600 text-indigo-600"],
    ["the keyboard", "focus:text-gray-900 active:text-gray-950 aria-selected:text-indigo-600", "focus:text-indigo-600 active:text-indigo-600 text-indigo-600"],
    ["both on a wide screen", "text-gray-600 sm:hover:text-gray-900 sm:aria-selected:text-indigo-600", "text-gray-600 sm:hover:text-indigo-600 sm:text-indigo-600"],
    ["light and dark", "hover:text-gray-900 aria-selected:text-indigo-600 dark:hover:text-white dark:aria-selected:text-indigo-300", "hover:text-indigo-600 text-indigo-600 dark:hover:text-indigo-300 dark:text-indigo-300"],
    ["colours in brackets", "hover:text-[#111827] aria-selected:text-[#4f46e5]", "hover:text-[#4f46e5] text-[#4f46e5]"],
    ["two classes under one winner", "hover:px-4 hover:py-3 aria-selected:p-2", "hover:p-2 p-2"],
    // `hover:text-red-500` would win over the green of a wide screen, and over the blue of dark.
    ["another width has a winner of its own", "aria-selected:text-red-500 sm:aria-selected:text-green-500 hover:text-blue-500", "text-red-500 sm:text-green-500"],
    ["dark has a winner of its own", "aria-selected:text-red-500 dark:aria-selected:text-blue-300 hover:text-gray-900", "text-red-500 dark:text-blue-300"],
    ["no place for the longer class", "hover:p-1 aria-selected:p-[calc(1rem+2px)]", "p-[calc(1rem+2px)]"],
  ])("under the pointer of the selected tab: %s", (_case, classes, start) => {
    expect(lists(`<div>${tab(true, classes)}</div>`)).toEqual([start])
  })
  it("a look for a tab that is not selected stays on such a tab only", () => {
    const classes = "border-b-2 aria-selected:border-sky-400 aria-selected:text-white aria-[selected=false]:border-transparent aria-[selected=false]:text-gray-400 aria-[selected=false]:hover:text-gray-200"
    expect(lists(`<div>${tab(true, classes)}${tab(false, classes)}</div>`)).toEqual(["border-b-2 border-sky-400 text-white", "border-b-2 border-transparent text-gray-400 hover:text-gray-200"])
  })
  it("the count in a tab takes the look of its tab, also of one with a name", () => {
    const badge = (name: string) => `<span class="bg-gray-100 text-xs text-gray-700 group-aria-selected${name}:bg-indigo-100 group-aria-selected${name}:text-indigo-700">12</span>`
    const [chosen, other] = ["text-xs bg-indigo-100 text-indigo-700", "bg-gray-100 text-xs text-gray-700"]
    expect(lists(`<div>${tab(true, "group flex", badge(""))}${tab(false, "group flex", badge(""))}</div>`)).toEqual(["group flex", chosen, "group flex", other])
    expect(lists(`<div>${tab(true, "group/tab flex", badge("/tab"))}</div>`)).toEqual(["group/tab flex", chosen])
  })
  it("a button that a script presses has the look of the start, with the classes that the script gives it", () => {
    const button = (data: string, pressed: string) => `<div x-data="${data}"><button :aria-pressed="${pressed}" :class="monthly ? 'bg-white shadow-sm' : 'bg-transparent'" class="text-gray-600 aria-pressed:bg-indigo-600 aria-pressed:text-white">Monthly</button></div>`
    for (const pressed of ["monthly", "monthly ? 'true' : 'false'"]) {
      expect(lists(button("{ monthly: true }", pressed))).toEqual(["bg-indigo-600 text-white shadow-sm"])
      expect(lists(button("{ monthly: false }", pressed))).toEqual(["text-gray-600 bg-transparent"])
    }
    // Nothing proves the start here.
    expect(lists(button("{ monthly: true }", "plan === 'monthly'"))).toEqual(["text-gray-600 aria-pressed:bg-indigo-600 aria-pressed:text-white bg-white shadow-sm"])
  })
  it("a look that depends on a field beside it, on the open page or on an open part stays as it is written", () => {
    const paste = `<nav><a href="/" aria-current="page" class="text-gray-600 aria-[current=page]:text-gray-900">Home</a>
<button aria-expanded="false" aria-selected="true" class="text-gray-600 aria-expanded:bg-gray-100 peer-aria-selected:text-gray-900">More</button></nav>`
    expect(takeOut(paste).code).toBe(paste)
  })
})
