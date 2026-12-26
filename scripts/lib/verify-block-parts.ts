import type { Browser, Page } from "playwright"
import { installFieldBox, type FieldBoxWindow } from "./block-sim-measure"

/**
 * Opens and closes every native part (`details`) under `root` as a visitor
 * does: a click, Enter and Space on its `summary`. Opening a part of a named
 * group must close the other one. What stands under the summary (text, pictures
 * and icons) must show when the part is open, and not when it is closed: a part
 * can open while its text stays transparent, or cut off in a box without height. `checkState` runs with all parts closed, and
 * once with each part open.
 */
export async function checkOpenParts(
  page: Page,
  root: string,
  checkState: (state: "closed" | "open") => Promise<void>
) {
  const failures: string[] = []
  const notes: string[] = []
  const parts = page.locator(`${root} details`)
  await page.evaluate(installFieldBox)
  await parts.evaluateAll((all) => {
    for (const part of all) (part as HTMLDetailsElement).open = false
  })
  await checkState("closed")
  for (let index = 0; index < (await parts.count()); index++) {
    const part = parts.nth(index)
    const where = `part ${index + 1} that opens and closes`
    await part.evaluate((node) => {
      for (let up = node.parentElement?.closest("details"); up; up = up.parentElement?.closest("details"))
        up.open = true
    })
    if (!(await part.isVisible())) {
      notes.push(`${where}: hidden, not checked.`)
      continue
    }
    const summary = part.locator(":scope > summary")
    for (const action of ["click", "Enter", "Space"])
      for (const open of [true, false]) {
        // Another part of the group stands open, so opening this one must close it.
        await part.evaluate((node, opening) => {
          const { name } = node as HTMLDetailsElement
          const other = [...document.querySelectorAll("details")].find((entry) => entry !== node && name && entry.name === name)
          if (other && opening && !other.contains(node) && !node.contains(other)) other.open = true
        }, open)
        try {
          if (action === "click") await summary.click({ timeout: 2_000 })
          else {
            await summary.focus({ timeout: 2_000 })
            await page.keyboard.press(action)
          }
          // At the latest when a transition ends.
          await page.waitForFunction(({ node, open }) => {
            const part = node as HTMLDetailsElement
            const drawn = [part, ...part.querySelectorAll("*")].filter((entry) =>
              !part.querySelector(":scope > summary")?.contains(entry) &&
              (entry.matches("img, svg, video") ||
                [...entry.childNodes].some((child) => child.nodeType === Node.TEXT_NODE && child.textContent!.trim())))
            return part.open === open && (!drawn.length || drawn.some((entry) => {
              // `display: contents` has no box of its own: the text stands in the box around it.
              let box = entry
              while (box !== part && getComputedStyle(box).display === "contents") box = box.parentElement!
              // An answer that a box around it cuts off: the class that gives this box its height when the part opens is gone.
              const own = box.getBoundingClientRect()
              for (let up = box.parentElement; up && up !== part && box !== part; up = up.parentElement) {
                const { top, bottom } = up.getBoundingClientRect()
                if (/^(?:hidden|clip)$/.test(getComputedStyle(up).overflowY) && Math.min(own.bottom, bottom) <= Math.max(own.top, top)) return false
              }
              return (box !== part || part.open) && (window as unknown as FieldBoxWindow).__fcgShows(box)
            }) === open)
          }, { node: await part.elementHandle(), open }, { timeout: 2_000 })
        } catch {
          const moved = (await part.evaluate((node) => (node as HTMLDetailsElement).open)) === open
          failures.push(moved
            ? `${where}: ${action} ${open ? "opens it, but nothing under its summary shows" : "closes it, but something under its summary still shows"}.`
            : `${where}: ${action} does not ${open ? "open" : "close"} it.`)
          await part.evaluate((node, open) => { (node as HTMLDetailsElement).open = open }, open)
          continue
        }
        if (!open) continue
        const group = await part.evaluate((node) => {
          const { name } = node as HTMLDetailsElement
          return name ? [...document.querySelectorAll("details")].filter((entry) => entry.name === name && entry.open).length : 1
        })
        if (group !== 1) failures.push(`${where}: ${action} leaves ${group} parts of its group open.`)
        if (action === "click") await checkState("open")
      }
  }
  return { failures: [...new Set(failures)], notes }
}

/** Proves the check in the browser that runs it: it passes a native group, and fails a part that a key does not open or whose text stays hidden. */
export async function selfTestOpenParts(browser: Browser): Promise<string[]> {
  const page = await browser.newPage()
  const run = async (html: string) => {
    const states: string[] = []
    await page.setContent(`<main>${html}</main>`)
    const { failures } = await checkOpenParts(page, "main", async (state) => { states.push(state) })
    return `${states.join(" ")} | ${failures.join(" ")}`
  }
  const part = (attributes = "", answer = "<p>Answer</p>") => `<details name="group"><summary ${attributes}>Question</summary>${answer}</details>`
  const hidden = ["click", "Enter", "Space"]
    .map((action) => `part 1 that opens and closes: ${action} opens it, but nothing under its summary shows.`).join(" ")
  const cases = [
    [part() + part(), "closed open open | "],
    [part(`onkeydown="if (event.key === 'Enter') event.preventDefault()"`),
      "closed open | part 1 that opens and closes: Enter does not open it. part 1 that opens and closes: Enter does not close it."],
    [part("", `<p style="opacity: 0">Answer</p>`), `closed | ${hidden}`],
    [part("", `<div style="padding: 9px"><p style="visibility: hidden">Answer</p></div>`), `closed | ${hidden}`],
    [part("", `<div style="max-height: 0; overflow: hidden"><p>Answer</p></div>`), `closed | ${hidden}`],
    [part("", `<div style="display: contents"><p>Answer</p></div>`), "closed open | "],
    [part("", `<div style="display: contents">Answer</div>`), "closed open | "],
  ]
  const problems: string[] = []
  try {
    for (const [html, expected] of cases) {
      const found = await run(html!)
      if (found !== expected) problems.push(`parts that open and close: expected "${expected}", found "${found}".`)
    }
  } finally {
    await page.close()
  }
  return problems
}
