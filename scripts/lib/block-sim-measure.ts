/**
 * The size the click check compares before and after the preview editor opens.
 *
 * A block host keeps `getBoundingClientRect()`. An inline host (computed
 * `display: inline`) keeps its real bounding-box height, including blank lines,
 * but its width is the union of its non-whitespace word rectangles: an inline
 * box includes a space that hangs at a line end, and the editor keeps typed
 * spaces (`white-space: pre-wrap`), so a wrapping span grows by one space
 * although no word moved. Only width ignores that hanging space; the separate
 * whole-block word-position check also catches moves between existing lines.
 * Every non-whitespace token in every text node under the simulator root is
 * sampled by its first client rect, with its owning data-sim-field (or outside).
 * Nonzero element boxes outside the opened field and root dimensions are also
 * checked. Only explicitly marked toolbar/save chrome is excluded.
 *
 * Limits: changes of 1 CSS px or less; text with no client rect in both samples;
 * later fragments of a wrapped token; motion starting and ending between frame
 * samples (words/elements compare start/end, boxes also sample frames); pseudo-
 * element content; paint-only changes, clipping/occlusion and transparent text.
 * Resources get 8 s before sampling; a timeout rejects the control (a resource
 * never finished). Offscreen lazy images are excluded until in the viewport.
 * These are geometry checks, not a pixel/paint comparison.
 *
 * `measureFieldBox` runs in the page: `open` installs its source once per page
 * with `installFieldBox`. Nothing inside it may bind a function to a name
 * (tsx's `keepNames` would wrap it in a `__name` helper the page does not
 * have), which is why the self-test below runs under tsx in the real job.
 */
import type { Browser, Page } from "playwright"

export type FieldBox = { width: number; height: number }
export type FieldWord = {
  word: string
  left: number
  top: number
  field: string
}

/** A change above this many CSS pixels fails the check. */
export const FIELD_BOX_TOLERANCE_PX = 1

export const measureFieldBox = (host: Element): FieldBox => {
  if (getComputedStyle(host).display !== "inline") {
    const box = host.getBoundingClientRect()
    return { width: box.width, height: box.height }
  }
  const height = host.getBoundingClientRect().height
  let left = Infinity
  let right = -Infinity
  const range = document.createRange()
  const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    for (const word of (node as Text).data.matchAll(/\S+/g)) {
      range.setStart(node, word.index)
      range.setEnd(node, word.index + word[0].length)
      for (const rect of Array.from(range.getClientRects())) {
        left = Math.min(left, rect.left)
        right = Math.max(right, rect.right)
      }
    }
  }
  // No visible word: zero width, but blank lines still contribute real height.
  return { width: left === Infinity ? 0 : right - left, height }
}

/** First rect per non-whitespace word, for both block and inline hosts. */
export const measureFieldWords = (host: Element): FieldWord[] => {
  const words: FieldWord[] = []
  const range = document.createRange()
  const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const owner = node.parentElement!
    if (
      owner.closest((window as unknown as FieldBoxWindow).__fcgChromeSelector)
    )
      continue
    if (getComputedStyle(owner).visibility === "hidden") continue
    const field =
      owner.closest("[data-sim-field]")?.getAttribute("data-sim-field") ??
      "outside"
    for (const word of (node as Text).data.matchAll(/\S+/g)) {
      range.setStart(node, word.index)
      range.setEnd(node, word.index + word[0].length)
      const rect = range.getClientRects()[0]
      if (rect)
        words.push({ word: word[0], left: rect.left, top: rect.top, field })
    }
  }
  return words
}

/** Words for screen readers only, such as Tailwind's `sr-only`: the element or a box around it is cut off at one pixel. */
export const elementClipped = (host: Element): boolean => {
  for (let node: Element | null = host; node; node = node.parentElement) {
    const { width, height } = node.getBoundingClientRect()
    if (width > 0 && height > 0 && width <= 1 && height <= 1 && /hidden|clip/.test(getComputedStyle(node).overflow)) return true
  }
  return false
}

/** Whether a visitor sees the element: it has a box, and neither CSS visibility nor opacity nor a cut-off box hides it. */
export const elementShows = (host: Element): boolean => {
  const box = host.getBoundingClientRect()
  return (
    box.width > 0 &&
    box.height > 0 &&
    host.checkVisibility({
      visibilityProperty: true,
      opacityProperty: true,
    }) &&
    !(window as unknown as FieldBoxWindow).__fcgClipped(host)
  )
}

/** The first field with words on more than one line, scrolled until only its first line is on screen. An input is no text, however high it is. */
export const showFirstLine = ({ paths, closed }: { paths: readonly string[]; closed: string }): string | null => {
  for (const path of paths) {
    const host = document.querySelector<HTMLElement>(`[data-sim-field="${path}"]`)!
    if (host.matches("input,textarea,select") || host.closest(closed) || !(window as unknown as FieldBoxWindow).__fcgShows(host)) continue
    const line = parseFloat(getComputedStyle(host).lineHeight) || 24
    const box = host.getBoundingClientRect()
    if (box.height < line * 1.6) continue
    window.scrollTo(
      0,
      window.scrollY + box.top - (window.innerHeight - line * 1.5)
    )
    return path
  }
  return null
}

export type BlockElement = FieldBox & {
  key: string
  tag: string
  left: number
  top: number
}
export type BlockSample = {
  box: FieldBox
  words: FieldWord[]
  elements: BlockElement[]
}

// Only marked editor chrome; never exclude the editor's content itself.
export const EDITOR_CHROME_SELECTOR =
  "[data-preview-inline-toolbar], [data-preview-save-control]"

/** All real boxes outside the opened field, including its ancestors. */
export const measureBlock = (
  root: Element,
  openedField?: Element
): BlockSample => {
  const api = window as unknown as FieldBoxWindow
  const box = root.getBoundingClientRect()
  return {
    box: { width: box.width, height: box.height },
    words: api.__fcgFieldWords(root),
    elements: Array.from(root.querySelectorAll("*")).flatMap((element) => {
      if (
        openedField?.contains(element) ||
        element.closest(api.__fcgChromeSelector)
      )
        return []
      const rect = element.getBoundingClientRect()
      if (
        getComputedStyle(element).display === "contents" ||
        !rect.width ||
        !rect.height
      )
        return []
      const path: number[] = []
      for (
        let node: Element | null = element;
        node && node !== root;
        node = node.parentElement
      ) {
        path.unshift(
          Array.from(node.parentElement!.children)
            .filter((sibling) => !sibling.matches(api.__fcgChromeSelector))
            .indexOf(node)
        )
      }
      return [
        {
          key: path.join("/"),
          tag:
            element.tagName.toLowerCase() +
            (element.getAttribute("class")?.trim()
              ? "." + element.getAttribute("class")!.trim().replace(/\s+/g, ".")
              : ""),
          left: rect.left,
          top: rect.top,
          width: rect.width,
          height: rect.height,
        },
      ]
    }),
  }
}

export function blockElementFailures(
  before: BlockElement[],
  after: BlockElement[],
  where: string
): string[] {
  const current = new Map(after.map((element) => [element.key, element]))
  const problems: string[] = []
  if (before.length !== after.length)
    problems.push(
      `${where}: opening the editor changed outside-field boxes from ${before.length} to ${after.length}.`
    )
  for (const element of before) {
    const end = current.get(element.key)
    if (!end) {
      problems.push(
        `${where}: opening the editor removed the box ${element.tag}.`
      )
      continue
    }
    const delta = [
      end.left - element.left,
      end.top - element.top,
      end.width - element.width,
      end.height - element.height,
    ]
    if (delta.some((value) => Math.abs(value) > FIELD_BOX_TOLERANCE_PX))
      problems.push(
        `${where}: opening the editor moved or resized <${element.tag}> by ${delta.join(",")}px (left,top,width,height).`
      )
  }
  return problems
}

/** Same sampler as the click check; exact equality, three animation frames apart. */
export async function blockIsStill(
  page: Page,
  selector: string
): Promise<boolean> {
  // Bound resource waiting too: an image/font that never completes cannot hang CI.
  const ready = await page
    .waitForFunction(
      () =>
        document.fonts.status === "loaded" &&
        Array.from(document.images).every((image) => {
          const rect = image.getBoundingClientRect()
          return (
            image.complete ||
            (image.loading === "lazy" &&
              (rect.top >= innerHeight ||
                rect.bottom <= 0 ||
                rect.left >= innerWidth ||
                rect.right <= 0))
          )
        }),
      undefined,
      { timeout: 8_000 }
    )
    .then(
      () => true,
      () => false
    )
  if (!ready) return false
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  for (let attempt = 0; attempt < 6; attempt++) {
    const still = await page.evaluate(async (selector) => {
      const root = document.querySelector(selector)!
      const measure = (window as unknown as FieldBoxWindow).__fcgBlock
      const before = measure(root)
      for (let frame = 0; frame < 3; frame++)
        await new Promise((resolve) => requestAnimationFrame(resolve))
      return JSON.stringify(before) === JSON.stringify(measure(root))
    }, selector)
    if (still) return true
  }
  return false
}

/** Page scripts have no tsx helpers; evaluate them as a string. */
export const installFieldBox = `window.__fcgChromeSelector = ${JSON.stringify(EDITOR_CHROME_SELECTOR)}; window.__fcgFieldBox = ${measureFieldBox.toString()}; window.__fcgFieldWords = ${measureFieldWords.toString()}; window.__fcgBlock = ${measureBlock.toString()}; window.__fcgClipped = ${elementClipped.toString()}; window.__fcgShows = ${elementShows.toString()}`

export type FieldBoxWindow = {
  __fcgChromeSelector: string
  __fcgBlock: typeof measureBlock
  __fcgFieldBox: typeof measureFieldBox
  __fcgFieldWords: typeof measureFieldWords
  __fcgClipped: typeof elementClipped
  __fcgShows: typeof elementShows
}

export function fieldWordFailures(
  before: FieldWord[],
  after: FieldWord[],
  where: string,
  openedField?: string
): string[] {
  if (before.length !== after.length)
    return [
      `${where}: opening the editor changed the words from ${before.length} to ${after.length}.`,
    ]
  return before.flatMap((word, index) => {
    if (word.word !== after[index]!.word || word.field !== after[index]!.field)
      return [
        `${where}: opening the editor changed word ${index + 1} or its owning field.`,
      ]
    const dx = after[index]!.left - word.left
    const dy = after[index]!.top - word.top
    return Math.abs(dx) > FIELD_BOX_TOLERANCE_PX ||
      Math.abs(dy) > FIELD_BOX_TOLERANCE_PX
      ? [
          `${where} (${word.field === openedField ? "inside the field" : `outside the field: ${word.field}`}): opening the editor moved the word "${word.word}" by ${dx},${dy}px.`,
        ]
      : []
  })
}

export function fieldBoxChanged(before: FieldBox, after: FieldBox) {
  return (
    Math.abs(after.width - before.width) > FIELD_BOX_TOLERANCE_PX ||
    Math.abs(after.height - before.height) > FIELD_BOX_TOLERANCE_PX
  )
}

/** Real Chromium fixtures run by main(), using the very same installed samplers. */
export async function selfTestFieldBox(browser: Browser): Promise<string[]> {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
  })
  const problems: string[] = []
  try {
    const page = await context.newPage()
    const read = () =>
      page.evaluate(() => {
        const api = window as unknown as FieldBoxWindow
        const root = document.getElementById("root")!
        const host = document.getElementById("host")!
        const rect = host.getBoundingClientRect()
        return {
          field: api.__fcgFieldBox(host),
          raw: { width: rect.width, height: rect.height },
          block: api.__fcgBlock(root, host),
        }
      })
    await page.route("https://block-sim.test/delayed.svg", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 500))
      await route.fulfill({
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120"/>',
      })
    })
    const fixtures = [
      {
        name: "hanging space",
        expected: false,
        html: `<span id="host" data-sim-field="a">Most teams are set up in an afternoon. Import your pages, invite one editor and publish when you are ready.</span>`,
        setup: `const host = document.getElementById('host'); const text = host.firstChild; const prefix = text.data.split(' ').slice(0,5).join(' '); const range = document.createRange(); range.setStart(text,0); range.setEnd(text,prefix.length); const fit = range.getBoundingClientRect().width; range.setStart(text,prefix.length); range.setEnd(text,prefix.length+1); document.getElementById('root').style.width = (fit+range.getBoundingClientRect().width/2)+'px'`,
        change: `document.getElementById('host').style.whiteSpace='pre-wrap'`,
      },
      {
        name: "reflow",
        expected: true,
        html: `<div id="host" data-sim-field="a">Most teams are set up in an afternoon. Import your pages and publish when ready.</div>`,
        setup: `document.getElementById('root').style.width='220px'`,
        change: `document.getElementById('root').style.width='160px'`,
      },
      {
        name: "same-box word move",
        expected: true,
        html: `<div id="host" data-sim-field="a" style="width:9.5ch;white-space:pre-wrap">aaaa bbbb c</div>`,
        change: `document.getElementById('host').style.whiteSpace='break-spaces'`,
      },
      {
        name: "trailing break",
        expected: true,
        html: `<span id="host" data-sim-field="a" style="white-space:pre-wrap"><span style="display:block">Help<br></span></span>`,
        change: `document.getElementById('host').firstElementChild.append(document.createElement('br'))`,
      },
      {
        name: "adjacent field",
        expected: true,
        html: `<span id="host" data-sim-field="a">Help  </span><span data-sim-field="b">More</span>`,
        change: `document.getElementById('host').style.whiteSpace='pre-wrap'`,
      },
      {
        name: "outside text",
        expected: true,
        html: `<span id="host" data-sim-field="a">Help  </span>More`,
        change: `document.getElementById('host').style.whiteSpace='pre-wrap'`,
      },
      {
        name: "icon",
        expected: true,
        html: `<span id="host" data-sim-field="a">Help  </span><i class="icon" style="display:inline-block;width:16px;height:16px"></i>`,
        change: `document.getElementById('host').style.whiteSpace='pre-wrap'`,
      },
      {
        name: "pill resize",
        expected: true,
        html: `<span class="pill" style="display:inline-flex"><span id="host" data-sim-field="a">Help</span><i style="display:inline-block;width:16px;height:16px"></i></span>`,
        change: `document.getElementById('host').style.paddingRight='8px'`,
      },
      {
        name: "root resize",
        expected: true,
        html: `<span id="host" data-sim-field="a">Help</span>`,
        change: `document.getElementById('root').style.width='380px'`,
      },
      {
        name: "marked chrome",
        expected: false,
        html: `<span id="host" data-sim-field="a">Help</span>`,
        change: `document.getElementById('root').insertAdjacentHTML('beforeend','<span data-preview-inline-toolbar style="position:fixed;top:0">Bold</span><span data-preview-save-control style="position:fixed;top:0">Save</span>')`,
      },
      {
        name: "delayed image with offscreen lazy image",
        expected: false,
        html: `<img id="delayed"><div id="host" data-sim-field="a">Help</div><img loading="lazy" src="https://block-sim.test/lazy.svg" style="position:absolute;top:20000px">`,
        setup: `document.getElementById('delayed').src='https://block-sim.test/delayed.svg'`,
        // A no-op click interval spans the pending image's completion.
        change: `document.getElementById('delayed').decode().then(() => new Promise(requestAnimationFrame))`,
      },
    ]
    for (const fixture of fixtures) {
      await page.setContent(
        `<!doctype html><body style="margin:0;font:16px/24px monospace"><div id="root" style="width:390px">${fixture.html}</div></body>`
      )
      await page.evaluate(installFieldBox)
      if (fixture.setup) await page.evaluate(fixture.setup)
      if (!(await blockIsStill(page, "#root")))
        problems.push(`${fixture.name}: static no-click control failed.`)
      if (
        fixture.name.startsWith("delayed image") &&
        (await page
          .locator('img[loading="lazy"]')
          .evaluate((image) => (image as HTMLImageElement).complete))
      )
        problems.push("offscreen lazy image: fixture must remain incomplete.")
      const before = await read()
      await page.evaluate(fixture.change)
      const after = await read()
      const words = fieldWordFailures(
        before.block.words,
        after.block.words,
        fixture.name,
        "a"
      )
      const elements = blockElementFailures(
        before.block.elements,
        after.block.elements,
        fixture.name
      )
      const field = fieldBoxChanged(before.field, after.field)
      const root = fieldBoxChanged(before.block.box, after.block.box)
      const failed = field || root || words.length > 0 || elements.length > 0
      if (failed !== fixture.expected)
        problems.push(
          `${fixture.name}: expected ${fixture.expected ? "FAIL" : "PASS"}, got ${failed ? "FAIL" : "PASS"}.`
        )
      // Witnesses prove the intended defect, rather than a different check rescuing it.
      if (
        fixture.name === "hanging space" &&
        !fieldBoxChanged(before.raw, after.raw)
      )
        problems.push(
          "hanging space: fixture has no hanging-space width to ignore."
        )
      if (fixture.name === "reflow" && (!field || !words.length))
        problems.push("reflow: extra line/word movement was not detected.")
      if (fixture.name === "same-box word move" && (field || !words.length))
        problems.push(
          "same-box word move: unchanged box must still detect word movement."
        )
      if (
        fixture.name === "trailing break" &&
        (!field || words.length || before.field.width !== after.field.width)
      )
        problems.push(
          "trailing break: real height must grow with words and width unchanged."
        )
      if (
        (fixture.name === "adjacent field" ||
          fixture.name === "outside text") &&
        (field ||
          !words.some(
            (message) =>
              message.includes('"More"') && message.includes("outside")
          ))
      )
        problems.push(
          `${fixture.name}: sibling word movement outside the opened field was not detected.`
        )
      if (
        (fixture.name === "icon" || fixture.name === "pill resize") &&
        (words.length || !elements.length)
      )
        problems.push(
          `${fixture.name}: non-text geometry must fail without any word moving.`
        )
      if (fixture.name === "root resize" && !root)
        problems.push("root resize: real root dimensions were not detected.")
      console.log(
        `self-test: ${fixture.name}: ${failed ? "FAIL (expected)" : "PASS"}`
      )
    }
    // A form as sites have it: the label for screen readers only, and a dropdown higher than two lines of text.
    await page.setContent(`<!doctype html><body style="font:16px/24px monospace">
      <label style="position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap"><span data-sim-field="clipped">Email address</span></label>
      <select data-sim-field="list" style="height:48px"><option value="">-</option></select>
      <p data-sim-field="short">Seats</p><p data-sim-field="long" style="width:12ch">Your ticket is sent here.</p></body>`)
    await page.evaluate(installFieldBox)
    const shown = await page.evaluate(() => Array.from(document.querySelectorAll("[data-sim-field]")).filter((host) => (window as unknown as FieldBoxWindow).__fcgShows(host)).map((host) => host.getAttribute("data-sim-field")).join())
    if (shown !== "list,short,long") problems.push(`screen reader label: expected list,short,long to show, got ${shown}.`)
    const wrapped = await page.evaluate(showFirstLine, { paths: ["clipped", "list", "short", "long"], closed: "[hidden]" })
    if (wrapped !== "long") problems.push(`wrapped text: expected long, got ${wrapped}.`)
    if (shown === "list,short,long" && wrapped === "long") console.log("self-test: screen reader label and high dropdown: PASS")
    // The same no-click control must reject ongoing motion rather than blame the click.
    await page.setContent('<div id="root"><span id="host">Help</span></div>')
    await page.evaluate(installFieldBox)
    if (!(await blockIsStill(page, "#root")))
      problems.push("static no-click control: expected PASS.")
    await page.evaluate(
      `document.getElementById('host').animate([{marginLeft:'0px'},{marginLeft:'100px'}],{duration:1000,iterations:Infinity})`
    )
    if (await blockIsStill(page, "#root"))
      problems.push("moving no-click control: expected rejection.")
    console.log(
      "self-test: static no-click control: PASS; moving no-click control: rejected"
    )
    return problems
  } finally {
    await context.close()
  }
}
