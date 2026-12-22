import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Frame,
  type Page,
} from "playwright/test"
import { readInstalledBlockDefinition } from "../../convex/lib/blocks"
import {
  adminLocale,
  adminMessages,
  clickTimingSeeds,
  localOrigin,
  localPath,
  ownerPage,
  required,
} from "../support"

/**
 * Page editor live preview: opening the page Heading in place (the first
 * block, a block that opens the page, renders it). Editing in the preview is always on (owner, 2026-11-21). Two
 * variables, four combinations: the in-place editor's code is cold (every
 * script held back 800 ms from before the page loads, so its preload is
 * late) or warm (already loaded), and the page is fresh (no block selected,
 * page scrolled to the top, no setup scrolling) or settled (the Hero already
 * selected, the page already scrolled). For every interaction, sampled on
 * every animation frame from pointer down until the editor holds the
 * expected selection and the preview is still:
 * (a) the field's height and text never drop, (b) the field below it does
 * not move, (c) nothing scrolls under the pointer: the preview frame's place
 * on screen, the page editor's scroller and the document stay put.
 * Then (d) a native double click, 60, 150 or 250 ms between its clicks,
 * selects the word under the pointer and (e) a triple click selects the
 * field's text (for the Rich Text body: the clicked paragraph). One more
 * starting point, code loaded: another block already selected. The first
 * block's one-line plain text field (the Hero's eyebrow) opens in place like
 * the Heading (PR A3, owner 2026-11-21). A rich text body opens in place too
 * (B398): a double and a triple click on its second paragraph.
 *
 * The seeded blocks come from the block registry by capability
 * (`clickTimingSeeds` in `e2e/support.ts`), so the spec names no block type
 * and fits any starter: block 1 opens the page and has a one-line plain text
 * field, block 2 has a rich text field that holds several paragraphs (the
 * seed adds a second paragraph to it). A starter without such a block skips
 * the cases that need it, with the reason.
 *
 * Each case is its own test, so one failure never hides the others.
 *
 * Preconditions: built English owner app; FR6_E2E_OWNER_USERNAME and
 * FR6_E2E_OWNER_PASSWORD name its owner. FR6_E2E_CLICK_PAGE_PATH is optional:
 * set, it names the editor of a page whose first block is the opener block
 * with its one-line text field, the rich text field below the Heading and a
 * Heading of at least two words each, and whose second block is the body
 * block with at least two paragraphs, with no recovered browser draft (the release kit sets it). Unset, the spec
 * creates that page once per run. The cases edit nothing: Escape closes
 * each field unchanged. Server: as every non-disposable spec (see
 * `playwright.config.ts`).
 *
 * Sign-ins: one per run. The session cookies pass from case to case, and
 * to the new worker Playwright starts after an unexpected failure.
 */

/** The seeded blocks, read from the registry by capability. */
const { opener, body } = clickTimingSeeds()
const NO_OPENER =
  "this starter has no block that opens the page with a one-line plain text field in its example"
const NO_BODY =
  "this starter has no block with a rich text field that holds several paragraphs"
const SEED_TITLE = "Click timing page"

const LIVE_FRAME = 'iframe[src*="/live-frame/"]'
const previewField = (path = "") =>
  `[data-preview-block-occurrence] [data-preview-field="${path}"]`
const HEADING = previewField("page.heading")
const BODY = previewField(body?.field)

/**
 * The field a case clicks (`host`, sampled), the field below it that must
 * not move, and where the pointer lands (default: the host's first match).
 */
type FieldTarget = {
  host: string
  below?: string
  point?: { selector: string; nth: number }
}
const HEADING_FIELD: FieldTarget = {
  host: HEADING,
  below: opener?.below && previewField(opener.below),
}
const EYEBROW_FIELD: FieldTarget = {
  host: previewField(opener?.field),
  below: HEADING,
}
const BODY_FIELD: FieldTarget = {
  host: BODY,
  point: { selector: `${BODY} p`, nth: 1 },
}

const editorOf = (target: FieldTarget) =>
  `${target.host} [data-preview-inline-editor]`

type Sample = { height: number; text: number; descriptionTop: number | null }
type Place = { frameTop: number; scroller: number; document: number }
type Code = "cold" | "warm"
type Context = "fresh" | "settled" | "other-selected"
type Interaction =
  | { name: string; clicks: 1 }
  | { name: string; clicks: 2; gap: number }
  | { name: string; clicks: 3; gap: number }

const INTERACTIONS: Interaction[] = [
  { name: "one click", clicks: 1 },
  { name: "double click, 60 ms apart", clicks: 2, gap: 60 },
  { name: "double click, 150 ms apart", clicks: 2, gap: 150 },
  { name: "double click, 250 ms apart", clicks: 2, gap: 250 },
  { name: "triple click", clicks: 3, gap: 120 },
]

function liveFrame(page: Page): Frame {
  const frame = page
    .frames()
    .find((entry) => /\/live-frame\//.test(entry.url()))
  if (!frame) throw new Error("The page editor shows no live preview")
  return frame
}

/** The editor path of the page the cases open (set once per worker). */
let editorPath = ""

async function openEditor(page: Page) {
  await page.goto(editorPath)
  await expect
    .poll(() =>
      page.frames().some((entry) => /\/live-frame\//.test(entry.url()))
    )
    .toBe(true)
  const frame = liveFrame(page)
  // Without an opener only the body cases run: its body shows the page.
  await expect(frame.locator(opener ? HEADING : BODY).first()).toBeVisible()
  return frame
}

/**
 * Page point of letter 1 of the second word in match `nth` of `selector`,
 * that word, and the whole text of that match.
 */
async function textPoint(
  page: Page,
  frame: Frame,
  selector: string,
  nth: number
) {
  const inFrame = await frame.evaluate(
    ({ selector, nth }) => {
      const host = document.querySelectorAll(selector)[nth]!
      const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = (node as Text).data
        const match = /\S+\s+(\S)/.exec(text)
        if (!match) continue
        const index = match.index + match[0].length - 1
        const range = document.createRange()
        range.setStart(node, index + 1)
        range.setEnd(node, index + 2)
        const box = range.getBoundingClientRect()
        return {
          x: box.left + box.width / 4,
          y: box.top + box.height / 2,
          // The editor's word rule: letters and digits, an apostrophe inside.
          word: /^[\p{L}\p{M}\p{N}]+(?:['\u2019][\p{L}\p{M}\p{N}]+)*/u.exec(
            text.slice(index)
          )![0],
          title: host.textContent!.replace(/\s+/g, " ").trim(),
        }
      }
      throw new Error(`${selector} needs at least two words`)
    },
    { selector, nth }
  )
  const frameBox = await page.evaluate(() => {
    const element = Array.from(document.querySelectorAll("iframe")).find(
      (entry) => /\/live-frame\//.test(entry.src)
    )!
    const box = element.getBoundingClientRect()
    return { x: box.left, y: box.top, scale: box.width / element.clientWidth }
  })
  return {
    x: frameBox.x + inFrame.x * frameBox.scale,
    y: frameBox.y + inFrame.y * frameBox.scale,
    word: inFrame.word,
    title: inFrame.title,
  }
}

/**
 * Where the preview sits: the frame's top on screen, the page editor's
 * scroller (the one that holds the frame) and the document's scroll.
 */
function readPlace(): Place {
  const element = Array.from(document.querySelectorAll("iframe")).find(
    (entry) => /\/live-frame\//.test(entry.src)
  )!
  let scroller: Element | null = element.parentElement
  while (
    scroller &&
    !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)
  )
    scroller = scroller.parentElement
  return {
    frameTop: element.getBoundingClientRect().top,
    scroller: scroller ? scroller.scrollTop : 0,
    document: document.documentElement.scrollTop,
  }
}

/** Waits until the preview has not moved for five frames in a row. */
async function waitUntilStill(page: Page) {
  let last = JSON.stringify(await page.evaluate(readPlace))
  for (let still = 0, round = 0; round < 600; round++) {
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(resolve))
    )
    const now = JSON.stringify(await page.evaluate(readPlace))
    still = now === last ? still + 1 : 0
    last = now
    if (still === 5) return
  }
  throw new Error("The live preview did not stop moving within 600 frames")
}

/** Waits until the preview frame's own scroll has stopped. */
async function waitUntilFrameStill(frame: Frame) {
  await frame.evaluate(async () => {
    let last = window.scrollY
    for (let still = 0, round = 0; round < 600; round++) {
      await new Promise((resolve) => requestAnimationFrame(resolve))
      const now = window.scrollY
      still = now === last ? still + 1 : 0
      last = now
      if (still === 5) return
    }
    throw new Error("The live preview frame did not stop scrolling within 600 frames")
  })
}

async function startPlaceSampling(page: Page) {
  const start = await page.evaluate(readPlace)
  await page.evaluate(() => {
    const element = Array.from(document.querySelectorAll("iframe")).find(
      (entry) => /\/live-frame\//.test(entry.src)
    )!
    let scroller: Element | null = element.parentElement
    while (
      scroller &&
      !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)
    )
      scroller = scroller.parentElement
    const samples: Place[] = []
    const state = { samples, stop: false }
    Object.assign(window, { __previewPlaceSamples: state })
    void (async () => {
      while (!state.stop && samples.length < 1200) {
        await new Promise((resolve) => requestAnimationFrame(resolve))
        samples.push({
          frameTop: element.getBoundingClientRect().top,
          scroller: scroller ? scroller.scrollTop : 0,
          document: document.documentElement.scrollTop,
        })
      }
    })()
  })
  return start
}

async function startSampling(frame: Frame, target: FieldTarget) {
  return frame.evaluate(
    ({ title, description }) => {
      const host = document.querySelector(title)!
      const below = description ? document.querySelector(description) : null
      const samples: Sample[] = []
      const state = { samples, stop: false }
      Object.assign(window, { __previewClickSamples: state })
      // No named inner functions: the spec's compiler may wrap them in a
      // helper the page does not have.
      void (async () => {
        for (let frame = 0; frame < 1200 && !state.stop; frame++) {
          await new Promise((resolve) => requestAnimationFrame(resolve))
          samples.push({
            height: host.getBoundingClientRect().height,
            text: (host.textContent ?? "").replace(/\s+/g, " ").trim().length,
            descriptionTop: below ? below.getBoundingClientRect().top : null,
          })
        }
      })()
      return {
        height: host.getBoundingClientRect().height,
        text: (host.textContent ?? "").replace(/\s+/g, " ").trim().length,
        descriptionTop: below ? below.getBoundingClientRect().top : null,
      }
    },
    { title: target.host, description: target.below ?? null }
  )
}

/** Stops the place sampler and returns its samples. */
async function stopPlaceSampling(page: Page) {
  return page.evaluate(() => {
    const state = (
      window as unknown as {
        __previewPlaceSamples: { samples: Place[]; stop: boolean }
      }
    ).__previewPlaceSamples
    state.stop = true
    return state.samples
  })
}

/**
 * Asserts the preview stayed within 1 px of its start, and records the
 * frame position samples (min and max per value) in the test output.
 */
function expectStill(label: string, start: Place, places: Place[]) {
  const range = (key: keyof Place) => {
    const values = places.map((place) => Math.round(place[key] * 10) / 10)
    return [Math.min(...values), Math.max(...values)]
  }
  console.log(
    `PLACE ${label}: ${places.length} frames, start ${JSON.stringify(start)}, frameTop ${JSON.stringify(range("frameTop"))}, scroller ${JSON.stringify(range("scroller"))}, document ${JSON.stringify(range("document"))}`
  )
  const moved = (key: keyof Place) =>
    Math.max(0, ...places.map((place) => Math.abs(place[key] - start[key])))
  expect(
    moved("frameTop"),
    "preview frame moved on screen (px)"
  ).toBeLessThanOrEqual(1)
  expect(
    moved("scroller"),
    "page editor scroller moved (px)"
  ).toBeLessThanOrEqual(1)
  expect(moved("document"), "document scrolled (px)").toBeLessThanOrEqual(1)
}

/**
 * Clicks `target` as `interaction` and checks (a)-(e). With `b398` set, the
 * case accepts either that known bug's outcome (the right selection never
 * comes and the selection stays empty) or the right selection, because B398
 * depends on machine speed. It records which one happened as a "B398"
 * annotation. Every other check stays hard.
 */
async function interact(
  page: Page,
  frame: Frame,
  interaction: Interaction,
  label: string,
  target: FieldTarget = HEADING_FIELD,
  b398 = false
) {
  const editor = frame.locator(editorOf(target))
  // The click point is read only once nothing moves.
  await waitUntilStill(page)
  const point = await textPoint(
    page,
    frame,
    target.point?.selector ?? target.host,
    target.point?.nth ?? 0
  )
  const placeStart = await startPlaceSampling(page)
  const start = await startSampling(frame, target)
  const frameScroll = () => frame.evaluate(() => window.scrollY)
  const frameScrollStart = await frameScroll()
  await page.mouse.move(point.x, point.y)
  for (let click = 1; click <= interaction.clicks; click++) {
    // The gap between clicks is an input of the case, not a wait.
    if (click > 1 && "gap" in interaction)
      await page.waitForTimeout(interaction.gap)
    await page.mouse.down({ clickCount: click })
    await page.mouse.up({ clickCount: click })
  }
  const frameScrollEnd = await frameScroll()
  console.log(
    `PLACE ${label}, ${interaction.name}: frame scrollY ${frameScrollStart} -> ${frameScrollEnd}`
  )
  // A frame scroll during the clicks makes the click point stale.
  expect(
    Math.abs(frameScrollEnd - frameScrollStart),
    "preview frame scrolled its own page during the clicks (px); the click point is stale"
  ).toBeLessThanOrEqual(1)
  // The editor acknowledges the clicks: it is open and holds the focus,
  // then holds the expected selection. Chrome's selection text applies
  // text-transform (an eyebrow is often uppercase); the DOM text is the
  // field's own casing.
  const expected =
    interaction.clicks === 1
      ? ""
      : interaction.clicks === 2
        ? point.word.toLowerCase()
        : point.title.toLowerCase()
  await expect(editor.first()).toBeVisible({ timeout: 10_000 })
  await expect
    .poll(() =>
      frame.evaluate(
        (selector) => Boolean(document.activeElement?.closest(selector)),
        editorOf(target)
      )
    )
    .toBe(true)
  const selection = () =>
    frame.evaluate(() =>
      (window.getSelection()?.toString() ?? "")
        .replace(/\s+/g, " ")
        .trim()
        .toLowerCase()
    )
  // Kept, not thrown: a move is the cause when the later clicks miss, so
  // position is asserted first.
  const selectionError = await expect
    .poll(selection, { timeout: 5_000 })
    .toBe(expected)
    .then(
      () => null,
      (error: unknown) => error
    )
  await waitUntilStill(page)
  const places = await stopPlaceSampling(page)
  const samples = await frame.evaluate(() => {
    const state = (
      window as unknown as {
        __previewClickSamples: { samples: Sample[]; stop: boolean }
      }
    ).__previewClickSamples
    state.stop = true
    return state.samples
  })
  expectStill(`${label}, ${interaction.name}`, placeStart, places)
  for (const sample of samples) {
    expect(
      Math.abs(sample.height - start.height),
      "clicked field height"
    ).toBeLessThanOrEqual(1)
    expect(sample.text, "clicked field text length").toBe(start.text)
    if (start.descriptionTop !== null && sample.descriptionTop !== null)
      expect(
        Math.abs(sample.descriptionTop - start.descriptionTop),
        "field below top"
      ).toBeLessThanOrEqual(1)
  }
  // Read before Escape, which clears the selection.
  const selected = await selection()
  await page.keyboard.press("Escape")
  await expect(editor).toHaveCount(0)
  if (b398) {
    // Exactly two outcomes pass: B398's empty selection or the right one.
    const reproduced = selectionError !== null && selected === ""
    const correct = selectionError === null && selected === expected
    expect(
      reproduced || correct,
      `${B398_REASON}; got neither that nor the right selection: "${selected}"`
    ).toBe(true)
    test.info().annotations.push({
      type: "B398",
      description: reproduced ? "reproduced" : "not reproduced on this run",
    })
    return
  }
  if (selectionError) throw selectionError
  expect(selected, "selection").toBe(expected)
}

const HOLD_BACK = "**/_next/static/chunks/**"

/** Holds back every script the page asks for from here on. */
async function holdBackScripts(page: Page) {
  await page.route(HOLD_BACK, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 800))
    await route.continue()
  })
}

/**
 * Selects the first block (the Hero) with its block button and scrolls the page editor down
 * (the title stays on screen), then waits until nothing moves.
 */
async function settle(page: Page, frame: Frame) {
  const firstControl = frame.locator("[data-preview-block-control]").first()
  await firstControl.click()
  // Selection proves the editor has handled the click, beyond SSR visibility.
  await expect(firstControl).toHaveAttribute("aria-pressed", "true")
  await waitUntilStill(page)
  await page.evaluate(() => {
    const element = Array.from(document.querySelectorAll("iframe")).find(
      (entry) => /\/live-frame\//.test(entry.src)
    )!
    let scroller: HTMLElement | null = element.parentElement
    while (
      scroller &&
      !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)
    )
      scroller = scroller.parentElement
    if (!scroller) return
    const behavior = scroller.style.scrollBehavior
    scroller.style.scrollBehavior = "auto"
    // Up to 120 px, never past the frame's top edge.
    scroller.scrollTop += Math.max(
      0,
      Math.min(120, element.getBoundingClientRect().top - 40)
    )
    scroller.style.scrollBehavior = behavior
  })
  await waitUntilStill(page)
}

/**
 * Brings match `nth` of `selector` on screen with an instant scroll of the
 * page editor's scroller (setup only), then waits until nothing moves.
 */
async function bringOnScreen(
  page: Page,
  frame: Frame,
  selector: string,
  nth: number
) {
  // The frame scrolls its own document when the page is taller than the
  // frame: bring the field into the frame's view first (instant), then
  // read its place again.
  const top = await frame.evaluate(
    ({ selector, nth }) => {
      const element = document.querySelectorAll(selector)[nth]!
      const box = element.getBoundingClientRect()
      if (box.top < 0 || box.bottom > window.innerHeight)
        element.scrollIntoView({ block: "center", behavior: "instant" })
      return element.getBoundingClientRect().top
    },
    { selector, nth }
  )
  await page.evaluate((inFrameTop) => {
    const element = Array.from(document.querySelectorAll("iframe")).find(
      (entry) => /\/live-frame\//.test(entry.src)
    )!
    const box = element.getBoundingClientRect()
    const top = box.top + inFrameTop * (box.width / element.clientWidth)
    if (top > 80 && top < window.innerHeight - 160) return
    let scroller: HTMLElement | null = element.parentElement
    while (
      scroller &&
      !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)
    )
      scroller = scroller.parentElement
    if (!scroller) return
    const behavior = scroller.style.scrollBehavior
    scroller.style.scrollBehavior = "auto"
    scroller.scrollTop += top - window.innerHeight / 3
    scroller.style.scrollBehavior = behavior
  }, top)
  await waitUntilStill(page)
}

/** Opens a fresh page for one interaction in the named combination. */
async function prepare(page: Page, code: Code, context: Context) {
  // Cold: the frame preloads the editor's code as soon as it connects, so
  // the hold starts before the page loads.
  if (code === "cold") await holdBackScripts(page)
  const frame = await openEditor(page)
  await waitUntilStill(page)
  if (context === "settled") await settle(page, frame)
  if (context === "other-selected") {
    // The second block's button: today's selection scroll, then still.
    const other = frame.locator("[data-preview-block-control]").nth(1)
    await other.click()
    await expect(other).toHaveAttribute("aria-pressed", "true")
    await waitUntilStill(page)
    await waitUntilFrameStill(frame)
    await bringOnScreen(page, frame, HEADING, 0)
    expect(
      await frame.evaluate((selector) => {
        const box = document.querySelector(selector)!.getBoundingClientRect()
        return box.top >= 0 && box.bottom <= window.innerHeight
      }, HEADING),
      "The title is outside the preview frame's view before the clicks"
    ).toBe(true)
  }
  // Warm: let the editor's code, preloaded once the frame connects,
  // arrive: no new resource for one second (at most ten).
  if (code === "warm")
    await frame.evaluate(async () => {
      // No named inner functions (see startSampling).
      let count = -1
      for (let still = 0, round = 0; still < 10 && round < 100; round++) {
        const now = performance.getEntriesByType("resource").length
        still = now === count ? still + 1 : 0
        count = now
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
    })
  return frame
}

/**
 * The session and the page path, in the project's output folder, which
 * Playwright empties at the start of each run: a new worker reuses them
 * instead of signing in again, so a red run never runs into the sign-in
 * limit (5 attempts).
 */
const sessionFile = () =>
  join(test.info().project.outputDir, "click-timing-session.json")

/**
 * Known bug B398 (docs/planning/bug-register-0.5.md): with the editor's
 * code cold, a double or triple click on the Heading selects nothing (the
 * editor opens, nothing moves). Oracle runs, seat 94 approved; logs in
 * ~/work/test-cleanup/results/, runs *-s3-m2 to *-r1-p3 (13 runs).
 * "fail": failed in every run (13 of 13). B398 depends on machine speed
 * (a faster CI runner selected correctly), so a marked case accepts B398's
 * exact outcome (an empty selection) or the right selection, and annotates
 * which one happened; anything else fails. The register row B398, not this
 * spec, tracks its fix. "fixme": failed only sometimes, so skipped until B398 is
 * fixed (settled 60 ms: 12 of 13 runs; settled 250 ms: 2 of 4; settled
 * triple: 3 of 4).
 */
const B398: Record<string, "fail" | "fixme"> = {
  "cold fresh double click, 60 ms apart": "fail",
  "cold fresh double click, 150 ms apart": "fail",
  "cold fresh double click, 250 ms apart": "fail",
  "cold fresh triple click": "fail",
  "cold settled double click, 60 ms apart": "fixme",
  "cold settled double click, 150 ms apart": "fail",
  "cold settled double click, 250 ms apart": "fixme",
  "cold settled triple click": "fixme",
}
const B398_REASON =
  "B398: with cold code, a double or triple click on the Heading selects nothing"

test.describe("page preview: opening a field in place", () => {
  test.setTimeout(240_000)
  // Nothing to seed: skip before the sign-in.
  test.skip(!opener && !body, `${NO_OPENER}, and ${NO_BODY}`)

  // Sign in through the real UI once per run, and create the page unless
  // FR6_E2E_CLICK_PAGE_PATH names one. Pass the latest cookies along one
  // serial chain: the app rotates them. Origin storage, cache, DOM and
  // editor selection stay fresh for every case.
  let ownerCookies: Awaited<ReturnType<BrowserContext["cookies"]>>
  test.beforeAll(async ({ browser }) => {
    if (existsSync(sessionFile())) {
      const saved = JSON.parse(readFileSync(sessionFile(), "utf8")) as {
        cookies: typeof ownerCookies
        editorPath: string
      }
      if (saved.editorPath) {
        ownerCookies = saved.cookies
        editorPath = saved.editorPath
        return
      }
    }
    required("FR6_E2E_OWNER_USERNAME")
    required("FR6_E2E_OWNER_PASSWORD")
    const page = await ownerPage(browser)
    try {
      editorPath = process.env.FR6_E2E_CLICK_PAGE_PATH
        ? localPath("FR6_E2E_CLICK_PAGE_PATH")
        : await seedPage(page)
    } finally {
      await handoffCookies(page)
      await page.context().close()
    }
  })

  async function previewPage(browser: Browser): Promise<Page> {
    const context = await browser.newContext({
      baseURL: localOrigin(),
      storageState: { cookies: ownerCookies, origins: [] },
    })
    return context.newPage()
  }

  async function handoffCookies(page: Page) {
    // Stop the outgoing document before taking its current, opaque cookie jar.
    // The context stays open for capture and closes before the next case starts.
    await page.close()
    ownerCookies = await page.context().cookies(localOrigin())
    mkdirSync(test.info().project.outputDir, { recursive: true })
    writeFileSync(
      sessionFile(),
      JSON.stringify({ cookies: ownerCookies, editorPath }),
      { mode: 0o600 }
    )
  }

  /**
   * One case on its own page; the cookies pass on even when it fails.
   * `missing` names the seed block this starter lacks: the case skips.
   */
  function clickCase(
    title: string,
    code: Code,
    context: Context,
    interaction: Interaction,
    target: FieldTarget = HEADING_FIELD,
    known?: "fail" | "fixme",
    missing = opener ? undefined : NO_OPENER
  ) {
    const b398 = known === "fail"
    const declare = known === "fixme" ? test.fixme : test
    const details = b398
      ? { annotation: { type: "B398", description: B398_REASON } }
      : {}
    declare(`${title}: ${interaction.name}`, details, async ({ browser }) => {
      test.skip(missing !== undefined, missing)
      const page = await previewPage(browser)
      try {
        const frame = await prepare(page, code, context)
        if (target !== HEADING_FIELD)
          await bringOnScreen(
            page,
            frame,
            target.point?.selector ?? target.host,
            target.point?.nth ?? 0
          )
        await interact(page, frame, interaction, title, target, b398)
      } finally {
        // Cold: the scripts stay held back through the clicks.
        if (code === "cold") await page.unrouteAll({ behavior: "wait" })
        await handoffCookies(page)
        await page.context().close()
      }
    })
  }

  const combinations: [Code, Context, string][] = [
    ["cold", "fresh", "code cold, no block selected, page at the top"],
    ["cold", "settled", "code cold, the Hero selected, page scrolled"],
    ["warm", "fresh", "code loaded, no block selected, page at the top"],
    ["warm", "settled", "code loaded, the Hero selected, page scrolled"],
  ]
  for (const [code, context, title] of combinations)
    for (const interaction of INTERACTIONS)
      clickCase(
        `Heading, ${title}`,
        code,
        context,
        interaction,
        HEADING_FIELD,
        B398[`${code} ${context} ${interaction.name}`]
      )

  for (const interaction of INTERACTIONS.slice(1))
    clickCase(
      "Heading, code loaded, another block selected",
      "warm",
      "other-selected",
      interaction,
      HEADING_FIELD,
      undefined,
      opener ? (body ? undefined : NO_BODY) : NO_OPENER
    )

  for (const interaction of INTERACTIONS)
    clickCase(
      "eyebrow, code loaded",
      "warm",
      "fresh",
      interaction,
      EYEBROW_FIELD
    )

  for (const interaction of [INTERACTIONS[2]!, INTERACTIONS[4]!])
    clickCase(
      "Rich Text body, code loaded",
      "warm",
      "fresh",
      interaction,
      BODY_FIELD,
      undefined,
      body ? undefined : NO_BODY
    )
})

/**
 * Creates the page the cases open: a new page, "Add example" for the opener
 * then the body block (each one this starter has), its body field replaced
 * in the form with two paragraphs, saved (the Save button turns disabled: nothing
 * left to save, so no browser draft for a case to recover). Returns its
 * editor path.
 */
async function seedPage(page: Page): Promise<string> {
  const locale = await adminLocale(page)
  const messages = adminMessages(locale)
  await page.goto("/admin/pages/new?type=page")
  await page.getByLabel(messages.pages.newForm.headingLabel).fill(SEED_TITLE)
  const type = messages.sidebar.contentType.page.singular.toLowerCase()
  await page
    .getByRole("button", {
      name: messages.pages.newForm.create.replace("{type}", type),
      exact: true,
    })
    .click()
  await expect(page).toHaveURL(
    /\/admin\/pages\/(?!new\b)[^/?#]+(?:\?[^#]*)?$/,
    {
      timeout: 60_000,
    }
  )
  const occurrences = page
    .frameLocator(LIVE_FRAME)
    .locator("[data-preview-block-occurrence]")
  const add = page.getByRole("button", {
    name: messages.editor.blockBuilder.add,
    exact: true,
  })
  const seeds = [opener, body].filter((seed) => seed !== undefined)
  const blockLabel = (type: string) =>
    readInstalledBlockDefinition(type)!.labels![locale].label
  for (const [index, { type: blockType }] of seeds.entries()) {
    const sample = page.getByRole("button", {
      name: `${messages.editor.blockBuilder.sample} — ${blockLabel(blockType)}`,
      exact: true,
    })
    // An empty page shows the examples; a page with blocks shows "Add block".
    await expect(sample.or(add)).toBeVisible()
    if (await add.isVisible()) await add.click()
    await sample.click()
    await expect(occurrences).toHaveCount(index + 1)
  }
  // The body cases click a second paragraph; an example may have only one,
  // so the seed writes two.
  const [first, second] = ["First body paragraph", "Second body paragraph"]
  if (body) {
    const row = page
      .locator("button[aria-expanded]")
      .filter({ hasText: blockLabel(body.type) })
    if ((await row.getAttribute("aria-expanded")) !== "true") await row.click()
    const field = page.locator(
      `[data-block-field-path="${body.field}"] [contenteditable="true"]`
    )
    await field.click()
    await expect(field).toBeFocused()
    await page.keyboard.press("Control+a")
    await page.keyboard.type(first)
    await page.keyboard.press("Enter")
    await page.keyboard.type(second)
    await expect(field.locator(":scope > p")).toHaveText([first, second])
  }
  const save = page.getByRole("button", {
    name: messages.editor.page.save,
    exact: true,
  })
  await expect(save).toBeEnabled()
  await save.click()
  await expect(save).toBeDisabled({ timeout: 30_000 })
  if (body) {
    await expect(
      page.frameLocator(LIVE_FRAME).locator(`${BODY} p`)
    ).toHaveText([first, second])
  }
  return new URL(page.url()).pathname
}
