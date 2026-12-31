import { expect, test, type Locator, type Page } from "playwright/test"
import { api } from "../../convex/_generated/api"
import { installedBlockDefs } from "../../convex/lib/blocks"
import { adminMessages, adminTranslator, clientFor, ownerPage, type AdminLocale } from "../support"

/**
 * Editor keys (A2 owner order, 2026-12-01): standard text editing in a Hero
 * description and a Rich text body, in the form and in the live preview, with
 * the admin in English and in French. Enter starts a paragraph, Shift+Enter
 * breaks the line, Backspace at a paragraph start joins it to the one before,
 * Undo and Redo replay each step, and a pasted pair of paragraphs stays two
 * paragraphs; in the preview, a field copied, replaced and pasted back keeps its
 * paragraphs. A mouse click in the preview's Hero description opens it where
 * it hit: at the start or end of a paragraph, on an empty paragraph, after a
 * Shift+Enter break. A field emptied in the preview (select all, Backspace)
 * keeps its editor: new text lands in it and Undo restores the old text.
 * Each pass checks what the editor shows, then saves, reloads and
 * checks the stored value in the form.
 *
 * Preconditions: built owner app with the Hero and Rich text blocks;
 * FR6_E2E_OWNER_USERNAME / FR6_E2E_OWNER_PASSWORD sign in as its owner;
 * NEXT_PUBLIC_CONVEX_URL names its local backend. The spec creates one draft
 * Page per admin language and sets the owner's admin language.
 */

const CREATED_PAGE_URL = /\/admin\/pages\/(?!new\b)[^/?#]+(?:\?[^#]*)?$/

type Field = { type: "hero" | "rich-text"; path: string }
const FIELDS: Field[] = [
  { type: "hero", path: "primary.description" },
  { type: "rich-text", path: "primary.body" },
]
/** After the steps below: a line break in the second paragraph, then the pasted pair. */
const edited = (word: string) => [word, "\n betaOne", "Two"]

/** The editor's top-level blocks as text, a hard break as "\n", with their tags. */
function blocksOf(editor: Locator) {
  return editor.evaluate((root) =>
    Array.from(root.children).map((child) => {
      let text = ""
      const walker = document.createTreeWalker(child, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node.nodeType === Node.TEXT_NODE) text += (node as Text).data
        else if ((node as Element).tagName === "BR" && !(node as Element).classList.contains("ProseMirror-trailingBreak"))
          text += "\n"
      }
      return { tag: child.tagName, text }
    })
  )
}

async function expectBlocks(editor: Locator, texts: string[], tag: string) {
  await expect.poll(() => blocksOf(editor)).toEqual(texts.map((text) => ({ tag, text })))
}

/** Each step its own undo group (TipTap groups changes 500 ms apart). */
async function press(page: Page, key: string) {
  await page.keyboard.press(key)
  await page.waitForTimeout(700)
}

/** Pastes two paragraphs with a synthetic paste event, as a browser does. */
async function pasteTwoParagraphs(editor: Locator) {
  await editor.evaluate((element) => {
    const data = new DataTransfer()
    data.setData("text/html", "<p>One</p><p>Two</p>")
    data.setData("text/plain", "One\n\nTwo")
    element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }))
  })
}

/** Copies the whole field, replaces it and pastes it back (A2 review delta3):
 * the copied paragraphs must stay paragraphs. Synthetic clipboard events. */
async function copyReplacePasteBack(page: Page, editor: Locator) {
  type Copied = { copiedField?: DataTransfer }
  await page.keyboard.press("Control+a")
  await editor.evaluate((element) => {
    const data = new DataTransfer()
    element.dispatchEvent(new ClipboardEvent("copy", { clipboardData: data, bubbles: true, cancelable: true }))
    ;(window as Copied).copiedField = data
  })
  // Replace the field with one letter (an emptied optional field closes).
  await page.keyboard.type("x")
  await expect(editor).toHaveText("x")
  await page.keyboard.press("Control+a")
  await editor.evaluate((element) => {
    const data = (window as Copied).copiedField!
    element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }))
  })
}

/** The standard steps, from any content, in a focused editor. */
async function editTheStandardWay(page: Page, editor: Locator, tag: string, word: string) {
  await page.keyboard.press("Control+a")
  await page.keyboard.type(word)
  await press(page, "Enter")
  await page.keyboard.type(" beta")
  await page.waitForTimeout(700)
  await expectBlocks(editor, [word, " beta"], tag)
  await press(page, "Home")
  await press(page, "Backspace")
  await expectBlocks(editor, [`${word} beta`], tag)
  await press(page, "Enter")
  await expectBlocks(editor, [word, " beta"], tag)
  await press(page, "Shift+Enter")
  await expectBlocks(editor, [word, "\n beta"], tag)
  await press(page, "Control+z")
  await expectBlocks(editor, [word, " beta"], tag)
  await press(page, "Control+y")
  await expectBlocks(editor, [word, "\n beta"], tag)
  await page.keyboard.press("Control+End")
  // The editor takes the caret from the browser a moment after the key.
  await expect.poll(() => editor.evaluate((element) => {
    type EditorInstance = { state: { selection: { empty: boolean; to: number }; doc: { content: { size: number } } } }
    const instance = (element as HTMLElement & { editor?: EditorInstance }).editor
    return instance !== undefined && instance.state.selection.empty && instance.state.selection.to === instance.state.doc.content.size - 1
  })).toBe(true)
  await pasteTwoParagraphs(editor)
  await expectBlocks(editor, edited(word), tag)
}

/** A spot in the preview's display of a field: the start or end of a word, or
 * the line of the field's nth line break (an empty line). */
type Spot = { word: string; at: "start" | "end" } | { line: number }

/** Clicks the spot with the mouse, as an owner does: on a letter's left half
 * for its start, its right half for its end, at the left of an empty line.
 * The live frame is drawn scaled down, so the spot is scaled to the page. */
async function clickSpot(host: Locator, spot: Spot) {
  const { x, y, width } = await host.evaluate((element, spot) => {
    const box = element.getBoundingClientRect()
    if ("line" in spot) {
      const line = element.querySelectorAll("br")[spot.line - 1]!.getBoundingClientRect()
      return { x: 4, y: line.top - box.top + line.height / 2, width: box.width }
    }
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    let node = walker.nextNode() as Text | null
    while (node && !node.data.includes(spot.word)) node = walker.nextNode() as Text | null
    if (!node) throw new Error(`The preview shows no ${spot.word}`)
    const index = node.data.indexOf(spot.word) + (spot.at === "start" ? 0 : spot.word.length - 1)
    const range = document.createRange()
    range.setStart(node, index)
    range.setEnd(node, index + 1)
    const letter = range.getBoundingClientRect()
    const quarter = letter.width / 4
    return {
      x: (spot.at === "start" ? letter.left + quarter : letter.right - quarter) - box.left,
      y: letter.top - box.top + letter.height / 2,
      width: box.width,
    }
  }, spot)
  const scale = (await host.boundingBox())!.width / width
  await host.click({ position: { x: x * scale, y: y * scale } })
}

/** Types paragraphs into a focused editor: Enter between them, Shift+Enter for "\n". */
async function typeParagraphs(page: Page, paragraphs: string[]) {
  for (const [index, paragraph] of paragraphs.entries()) {
    if (index) await page.keyboard.press("Enter")
    for (const [line, text] of paragraph.split("\n").entries()) {
      if (line) await page.keyboard.press("Shift+Enter")
      if (text) await page.keyboard.type(text)
    }
  }
}

function blockLabel(type: Field["type"], locale: AdminLocale) {
  return installedBlockDefs[type].labels[locale].label
}

/** Opens the block's form (one block row is open at a time) and returns the field's editor. */
async function formEditor(page: Page, field: Field, locale: AdminLocale) {
  const row = page.locator("button[aria-expanded]").filter({ hasText: blockLabel(field.type, locale) })
  if ((await row.getAttribute("aria-expanded")) !== "true") await row.click()
  const editor = page.locator(`[data-block-field-path="${field.path}"] [contenteditable="true"]`)
  await expect(editor).toBeVisible()
  return editor
}

async function save(page: Page, locale: AdminLocale) {
  const messages = adminMessages(locale)
  await page.getByRole("button", { name: messages.editor.page.save, exact: true }).click()
  await expect(page.getByText(messages.editor.pageSave.saved, { exact: true }).first()).toBeVisible()
  // A toast over the scaled preview takes the click; Playwright skips the admin-page hit check above a transformed iframe.
  // A toast that leaves by itself counts as gone. The pointer moves away first: Sonner keeps a hovered toast open.
  const toasts = page.locator("[data-sonner-toast]")
  const staying = page.locator('[data-sonner-toast][data-removed="false"]').first()
  await expect(async () => {
    await page.mouse.move(0, 0)
    if (await staying.count())
      await staying.getByRole("button", { name: messages.accessibility.closeToast }).click({ timeout: 1_000 })
    await expect(toasts).toHaveCount(0, { timeout: 1_000 })
  }, "no message stays over the preview after a save").toPass({ timeout: 20_000 })
}

async function expectStored(page: Page, locale: AdminLocale, word: string) {
  await page.reload()
  for (const field of FIELDS) await expectBlocks(await formEditor(page, field, locale), edited(word), "P")
}

// A missing control fails at once instead of at the long test timeout.
test.use({ actionTimeout: 20_000 })

for (const locale of ["en", "fr"] as const) {
  test(`editor keys work the standard way in the form and the preview (admin ${locale})`, async ({ browser }) => {
    // Four editing passes, each step its own undo group, plus saves and reloads.
    test.setTimeout(10 * 60_000)
    const owner = await ownerPage(browser)
    const t = adminTranslator(locale)
    const messages = adminMessages(locale)
    await (await clientFor(owner)).mutation(api.cms.userPreferences.setAdminLocale, { locale })

    await test.step("a page with a Hero and a Rich text block", async () => {
      await owner.goto("/admin/pages/new?type=page")
      await expect(owner.locator("html")).toHaveAttribute("lang", locale)
      const type = messages.sidebar.contentType["page"].singular.toLowerCase()
      await owner.getByLabel(messages.pages.newForm.nameLabel).fill(`Editor keys ${locale} ${Date.now()}`)
      await owner.getByRole("button", { name: t("pages.newForm.create", { type }), exact: true }).click()
      await expect(owner).toHaveURL(CREATED_PAGE_URL)
      const addExample = (type: Field["type"]) =>
        owner.getByRole("button", { name: `${messages.editor.blockBuilder.sample} — ${blockLabel(type, locale)}`, exact: true }).click()
      await addExample("hero")
      await owner.getByRole("button", { name: messages.editor.blockBuilder.add, exact: true }).click()
      await addExample("rich-text")
      await save(owner, locale)
    })

    await test.step("form", async () => {
      for (const field of FIELDS) {
        const editor = await formEditor(owner, field, locale)
        await editor.click()
        await editTheStandardWay(owner, editor, "P", "Alpha")
      }
      await save(owner, locale)
      await expectStored(owner, locale, "Alpha")
    })

    await test.step("preview", async () => {
      for (const field of FIELDS) {
        const frame = owner.frameLocator('iframe[src*="/live-frame/"]')
        const host = frame.locator(`[data-preview-block-occurrence] [data-preview-field="${field.path}"]`).first()
        await host.click()
        const editor = host.locator("[data-preview-inline-editor]")
        await expect(editor).toBeFocused()
        // An inline description's paragraphs sit in its phrasing host as spans.
        const tag = field.type === "hero" ? "SPAN" : "P"
        await editTheStandardWay(owner, editor, tag, "Gamma")
        await copyReplacePasteBack(owner, editor)
        await expectBlocks(editor, edited("Gamma"), tag)
        await save(owner, locale)
      }
      await expectStored(owner, locale, "Gamma")
    })

    // A2 walk 4d X1: an emptied field keeps its open editor, focus and history.
    await test.step("preview select all, Backspace, type, undo", async () => {
      for (const field of FIELDS) {
        const host = owner.frameLocator('iframe[src*="/live-frame/"]')
          .locator(`[data-preview-block-occurrence] [data-preview-field="${field.path}"]`)
          .first()
        await host.click()
        const editor = host.locator("[data-preview-inline-editor]")
        await expect(editor).toBeFocused()
        const tag = field.type === "hero" ? "SPAN" : "P"
        await owner.keyboard.press("Control+a")
        await press(owner, "Backspace")
        await expect(editor).toBeFocused()
        await owner.keyboard.type("New")
        await owner.waitForTimeout(700)
        await expectBlocks(editor, ["New"], tag)
        await press(owner, "Control+z")
        await press(owner, "Control+z")
        await expectBlocks(editor, edited("Gamma"), tag)
        await owner.keyboard.press("Escape")
        await expect(editor).toHaveCount(0)
      }
    })

    // A2 review delta4: each click opens the closed description, so the
    // preview maps it (a click in an open editor is the browser's own).
    await test.step("preview clicks open the description where they hit", async () => {
      const [a, b] = locale === "en" ? ["One", "Two"] : ["Un été", "Deux"]
      const field = FIELDS[0]!
      const cases: Array<[string, string[], Spot, string[]]> = [
        ["the start of paragraph 2", [a, b], { word: b, at: "start" }, [a, `X${b}`]],
        ["the end of paragraph 1", [a, b], { word: a, at: "end" }, [`${a}X`, b]],
        ["the empty paragraph", [a, "", b], { line: 3 }, [a, "X", b]],
        ["the start of the paragraph after the empty one", [a, "", b], { word: b, at: "start" }, [a, "", `X${b}`]],
        ["the line after a final Shift+Enter", [`${a}\n`, b], { line: 2 }, [`${a}\nX`, b]],
      ]
      for (const [name, paragraphs, spot, expected] of cases)
        await test.step(name, async () => {
          const form = await formEditor(owner, field, locale)
          await form.click()
          await owner.keyboard.press("Control+a")
          await typeParagraphs(owner, paragraphs)
          await expectBlocks(form, paragraphs, "P")
          const host = owner.frameLocator('iframe[src*="/live-frame/"]')
            .locator(`[data-preview-block-occurrence] [data-preview-field="${field.path}"]`)
            .first()
          // The display: paragraphs two line breaks apart, a Shift+Enter one.
          const breaks = 2 * (paragraphs.length - 1) + paragraphs.join("").split("\n").length - 1
          await expect
            .poll(() => host.evaluate((element) => [element.textContent, element.querySelectorAll("br").length]))
            .toEqual([paragraphs.join("").replaceAll("\n", ""), breaks])
          await clickSpot(host, spot)
          const editor = host.locator("[data-preview-inline-editor]")
          await expect(editor).toBeFocused()
          await owner.keyboard.type("X")
          await expectBlocks(editor, expected, "SPAN")
          await owner.keyboard.press("Escape")
          await expect(editor).toHaveCount(0)
        })
    })
    await owner.context().close()
  })
}
