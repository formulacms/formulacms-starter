import { articleType, bannerType, formType } from "@/test-utils/screen-blocks"
vi.mock("@/components/blocks/block-registry", async (importOriginal) =>
  (await import("@/test-utils/screen-blocks")).withScreenRenderers(await importOriginal()))
import { blockProfileAny, blockProfile } from "@/test-utils/block-profile"
import { useLayoutEffect, useState } from "react"
import { act, fireEvent, screen, waitFor } from "@testing-library/react"
import { render } from "@/test-utils/admin-i18n"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  INSTALLED_BLOCK_TYPES,
  REGISTERED_BLOCK_TYPES,
  blockDefs,
  readBlockDefinition,
  type Block,
} from "@/convex/lib/blocks"
import { EMPTY_SENTENCE, group, list, richText } from "@/convex/lib/blocks/primitives"
import { createSampleBlock } from "@/lib/blocks/sample"
import { pastedIconFile, pastedIconValue } from "@/convex/lib/blocks/pastedIcon"
import { BLOCK_METADATA, type BlockMetadata } from "@/lib/blocks/builder"
import { getFunctionName } from "convex/server"
import { PageSaveRefusedError } from "@/components/admin/page-editor/lib/page-save-refused-error"
import type { FieldGenerate } from "./fields/field-editor"
import { BlockBuilder } from "./block-builder"
import { PageLivePreviewCanvas } from "./page-live-preview-canvas"
import { applyPageField } from "./page-editor/lib/page-inline-draft"
import { EditorView } from "@tiptap/pm/view"
import { readBlockPresentationCatalog } from "@/convex/lib/blocks/presentations"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"

const mocks = vi.hoisted(() => ({
  confirm: vi.fn(),
  prompt: vi.fn(),
  error: vi.fn(),
  savePastedIcons: vi.fn(),
  sampleIcons: { current: undefined as unknown },
  installedTypes: null as string[] | null,
  metadata: null as Record<string, BlockMetadata> | null,
  formGate: "on" as "on" | "off" | "loading" | "error" | "needs_setup",
  editorUpdates: new Map<string, (next: Block) => void>(),
  states: {} as Record<string, "ready" | "waiting" | "failed">,
  asked: true,
  registrationQuery: {
    current: null as null | { status: "pending" } | { status: "error"; error: Error } | { status: "success"; data: { installedTypes: string[] } },
  },
  archivedTypesQuery: {
    current: { status: "success", data: [] } as
      | { status: "pending" }
      | { status: "error"; error: Error }
      | { status: "success"; data: string[] },
  },
}))

vi.mock("@/lib/blocks/sample", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/blocks/sample")>()
  return { ...actual, createSampleBlock: (...input: Parameters<typeof actual.createSampleBlock>) => {
    const block = actual.createSampleBlock(...input)
    return mocks.sampleIcons.current ? { ...block, primary: { ...("primary" in block ? block.primary : {}), icons: mocks.sampleIcons.current } } : block
  } }
})

vi.mock("./admin-module-state-provider", () => ({
  useBlockModuleAvailability: () => ({ form: mocks.formGate === "on" }),
  useModuleGate: () => ({ state: mocks.formGate }),
}))

vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { withScreenBlocks } = await import("@/test-utils/screen-blocks")
  const actual = withScreenBlocks(await importOriginal<typeof import("@/convex/lib/blocks")>())
  return {
    ...actual,
    get INSTALLED_BLOCK_TYPES() {
      return mocks.installedTypes ?? actual.INSTALLED_BLOCK_TYPES
    },
    // The shared active-list filter over the profile this test installs.
    activeBlockTypes: (archived: readonly string[]) =>
      (mocks.installedTypes ?? actual.INSTALLED_BLOCK_TYPES).filter(
        (type) => !archived.includes(type)
      ),
  }
})

vi.mock("@/lib/blocks/builder", async (importOriginal) => {
  const { withScreenMetadata } = await import("@/test-utils/screen-blocks")
  const actual = withScreenMetadata(await importOriginal<typeof import("@/lib/blocks/builder")>())
  return {
    ...actual,
    get BLOCK_METADATA() {
      return mocks.metadata ?? actual.BLOCK_METADATA
    },
    readBlockMetadata(type: string) {
      const metadata: Readonly<Partial<Record<string, BlockMetadata>>> =
        mocks.metadata ?? actual.BLOCK_METADATA
      return metadata[type]
    },
  }
})

vi.mock("./blocks/block-states", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./blocks/block-states")>()),
  useBlockStates: () => ({ states: mocks.states, asked: mocks.asked }),
}))
vi.mock("convex/react", () => ({
  useAction: () => mocks.savePastedIcons,
  useQuery: vi.fn(() => []),
  useQuery_experimental: vi.fn(({ query }) =>
    getFunctionName(query) === "cms/blocks:getPresentationCatalog"
      ? (mocks.registrationQuery.current ??= { status: "success", data: { installedTypes: [...INSTALLED_BLOCK_TYPES] } })
      : mocks.archivedTypesQuery.current
  ),
}))

vi.mock("@/components/providers/confirm-provider", () => ({
  useConfirm: () => mocks.confirm,
  usePrompt: () => mocks.prompt,
}))

vi.mock("sonner", () => ({ toast: { error: mocks.error } }))

vi.mock("./block-editor", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./block-editor")>()
  return {
    ...actual,
    BlockEditor: (props: Parameters<typeof actual.BlockEditor>[0]) => {
      mocks.editorUpdates.set(props.block.id, props.onChange)
      return <actual.BlockEditor {...props} />
    },
  }
})

function sampleBlock(type: Block["type"], id: string): Block {
  return {
    ...createSampleBlock(type),
    id,
  }
}

function renderBuilder({
  title = "About us",
  locale = "en",
  blocks = [],
  pickerOpen = false,
  onChange = vi.fn(),
  onPickerOpenChange = vi.fn(),
  selectedBlockId,
  focusedFieldTarget,
  focusedFirstControlTarget,
  onSelectedBlockIdChange = vi.fn(),
  archiveStateVerificationFailure = false,
  generate,
}: {
  title?: string
  locale?: "en" | "fr"
  blocks?: Block[]
  pickerOpen?: boolean
  onChange?: (next: Block[]) => void
  onPickerOpenChange?: (open: boolean) => void
  selectedBlockId?: string | null
  focusedFieldTarget?: {
    blockId: string
    fieldPath: string
    nonce: number
    textOffset?: number
    clickCount?: 2 | 3
  } | null
  focusedFirstControlTarget?: { blockId: string; nonce: number } | null
  onSelectedBlockIdChange?: (blockId: string | null) => void
  archiveStateVerificationFailure?: boolean
  generate?: FieldGenerate
} = {}) {
  return {
    onChange,
    onPickerOpenChange,
    onSelectedBlockIdChange,
    ...render(
      <BlockBuilder
        title={title}
        blocks={blocks}
        onChange={onChange}
        currentLocale={locale}
        pickerOpen={pickerOpen}
        onPickerOpenChange={onPickerOpenChange}
        selectedBlockId={selectedBlockId}
        focusedFieldTarget={focusedFieldTarget}
        focusedFirstControlTarget={focusedFirstControlTarget}
        onSelectedBlockIdChange={onSelectedBlockIdChange}
        archiveStateVerificationFailure={archiveStateVerificationFailure}
        generate={generate}
      />,
      { locale }
    ),
  }
}

function draggableRow(label: string): HTMLElement {
  const row = screen.getByText(label).closest("[draggable='true']")
  expect(row).toBeInstanceOf(HTMLElement)
  return row as HTMLElement
}

// Reuse the existing act-wrapped real focus and explicit button-click pattern.
// Each fireEvent flushes separately, so focus can rerender before the click.
function clickBlockControl(target: HTMLElement, pointer: "mouse" | "touch") {
  fireEvent.pointerDown(target, { pointerType: pointer })
  // The order of a browser: a touch sends its mouse events when the finger is up.
  if (pointer === "touch") fireEvent.pointerUp(target, { pointerType: pointer })
  fireEvent.mouseDown(target)
  act(() => target.focus())
  if (pointer === "mouse") fireEvent.pointerUp(target, { pointerType: pointer })
  fireEvent.mouseUp(target)
  fireEvent.click(target)
}

function pressDisclosureKey(target: HTMLElement, key: "Enter" | " ") {
  // jsdom does not synthesize native button activation from keyboard events.
  fireEvent.keyDown(target, { key })
  if (key === "Enter") fireEvent.click(target)
  fireEvent.keyUp(target, { key })
  if (key === " ") fireEvent.click(target)
}

function renderControlledDisclosures() {
  const blocks = [
    sampleBlock(bannerType, "one"),
    sampleBlock(bannerType, "two"),
  ]
  const onSelect = vi.fn()
  const onChange = vi.fn()
  function ControlledBuilder() {
    const [selected, setSelected] = useState<string | null>(null)
    return (
      <BlockBuilder
        blocks={blocks}
        currentLocale="en"
        onChange={onChange}
        pickerOpen={false}
        onPickerOpenChange={vi.fn()}
        selectedBlockId={selected}
        onSelectedBlockIdChange={(id) => {
          onSelect(id)
          setSelected(id)
        }}
      />
    )
  }
  const view = render(<ControlledBuilder />)
  const toggles = screen.getAllByRole("button", { expanded: false })
  return { ...view, toggles, onSelect, onChange }
}

// jsdom has no text geometry; the editor asks for it when it gets the focus.
Object.defineProperties(Range.prototype, {
  getClientRects: { configurable: true, value: () => [new DOMRect()] },
  getBoundingClientRect: { configurable: true, value: () => new DOMRect() },
})

describe("BlockBuilder block list editing", () => {
  it("Escape dismisses an empty-page picker, restores the Add opener and can reopen", blockProfile([]), () => {
    function Host() {
      const [open, setOpen] = useState(false)
      return <BlockBuilder title="Draft" blocks={[]} onChange={vi.fn()} currentLocale="en" pickerOpen={open} onPickerOpenChange={setOpen} />
    }
    render(<Host />)
    expect(screen.getByText(en.editor.blockBuilder.chooseType)).toBeVisible()
    fireEvent.keyDown(document.activeElement!, { key: "Escape" })
    expect(screen.queryByText(en.editor.blockBuilder.chooseType)).not.toBeInTheDocument()
    const add = screen.getByRole("button", { name: en.editor.blockBuilder.add })
    expect(add).toHaveFocus()
    fireEvent.click(add)
    expect(screen.getByText(en.editor.blockBuilder.chooseType)).toBeVisible()
  })

  it("respects an already-handled Escape inside the picker", blockProfile([]), () => {
    const { onPickerOpenChange } = renderBuilder()
    const focused = document.activeElement!
    focused.addEventListener("keydown", (event) => event.preventDefault(), { once: true })
    fireEvent.keyDown(focused, { key: "Escape" })
    expect(onPickerOpenChange).not.toHaveBeenCalled()
    expect(screen.getByText(en.editor.blockBuilder.chooseType)).toBeVisible()
  })

  it.each(["en", "fr"] as const)(
    "a block is added, moved and dragged like every block (%s)",
    blockProfile([]),
    (locale) => {
      const copy = { en, fr }[locale].editor.blockBuilder
      const label = (type: typeof bannerType | typeof articleType) => readBlockDefinition(type)!.labels![locale].label
      const [hero, body] = [sampleBlock(bannerType, bannerType), sampleBlock(articleType, "body")]
      const view = renderBuilder({ locale, blocks: [hero, body], pickerOpen: true })
      const next = () => vi.mocked(view.onChange).mock.lastCall![0]

      fireEvent.click(screen.getByRole("button", { name: `${copy.sample} — ${label(bannerType)}` }))
      expect(next().map(({ type }) => type)).toEqual([bannerType, articleType, bannerType])
      expect(next().slice(0, 2)).toEqual([hero, body])

      fireEvent.click(screen.getByRole("button", { name: `${locale === "fr" ? "Descendre" : "Move"} ${label(bannerType)} 1${locale === "fr" ? "" : " down"}` }))
      expect(next()).toEqual([body, hero])

      const rows = view.container.querySelectorAll("[draggable='true']")
      fireEvent.dragStart(rows[0])
      fireEvent.dragEnter(rows[1])
      fireEvent.drop(rows[1])
      expect(view.onChange).toHaveBeenCalledTimes(3)
      expect(next()).toEqual([body, hero])
    }
  )

  describe("a block with the icons of a pasted section", () => {
    const drawn = (d: string) => pastedIconValue(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9" width="9" height="9" fill="currentColor"><path d="${d}"/></svg>`)!
    const [cap, tick] = [drawn("M1 1h7v7z"), drawn("M2 2h5v5z")]
    const file = (n: string) => ({ storageId: n, url: `https://cms.example.com/api/storage/${n}`, width: 9, height: 9, textColour: true })
    type Icons = { primary: { icons: unknown } }
    const start = (locale: "en" | "fr" = "en") => {
      mocks.sampleIcons.current = [cap, tick, cap]
      const view = renderBuilder({ locale, pickerOpen: true })
      const { sample } = { en, fr }[locale].editor.blockBuilder
      const add = screen.getByRole("button", { name: `${sample} — ${readBlockDefinition(bannerType)!.labels![locale].label}` })
      const added = () => vi.mocked(view.onChange).mock.calls.map(([blocks]) => blocks.map((block: unknown) => (block as Icons).primary.icons))
      return { add, added, view }
    }
    afterEach(() => { mocks.sampleIcons.current = undefined })

    it.each(["en", "fr"] as const)("each drawing is saved once, and the page holds the files, also after a second press (%s)", blockProfile([]), async (locale) => {
      let answer!: (files: unknown) => void
      mocks.savePastedIcons.mockReset().mockReturnValue(new Promise((resolve) => { answer = resolve }))
      const { add, added } = start(locale)
      fireEvent.click(add)
      expect(add).toBeDisabled()
      fireEvent.click(add)
      expect(mocks.savePastedIcons.mock.calls).toEqual([[{ files: [cap, tick].map(pastedIconFile) }]])
      expect(added()).toEqual([])
      await act(async () => answer([file("a"), file("b")]))
      expect(added()).toEqual([[[file("a"), file("b"), file("a")]]])
      expect(add).toBeEnabled()
    })

    it("a block whose icons are saved after the editor went to another language is not added there", blockProfile([]), async () => {
      let answer!: (files: unknown) => void
      mocks.savePastedIcons.mockReset().mockReturnValue(new Promise((resolve) => { answer = resolve }))
      const { add, added, view } = start()
      fireEvent.click(add)
      view.rerender(<BlockBuilder title="About us" blocks={[]} onChange={view.onChange} currentLocale="fr" pickerOpen onPickerOpenChange={view.onPickerOpenChange} />)
      await act(async () => answer([file("a"), file("b")]))
      expect(added()).toEqual([])
      expect(mocks.error).toHaveBeenCalledWith(en.editor.blockBuilder.changedDuringEdit)
    })

    // Without a connection the files wait until it is back, so the first answer comes after all else.
    it.each(["Cancel", "Escape", "the page editor"])("a picker closed by %s while the files are saved adds nothing, and Add works again at once", blockProfile([]), async (way) => {
      const answers: ((files: unknown) => void)[] = []
      mocks.savePastedIcons.mockReset().mockImplementation(() => new Promise((resolve) => { answers.push(resolve) }))
      mocks.sampleIcons.current = [cap, tick, cap]
      const onChange = vi.fn()
      const page = createSampleBlock(bannerType)
      function Page() {
        const [open, setOpen] = useState(true)
        return <>
          <button type="button" onClick={() => setOpen(false)}>Other panel</button>
          <BlockBuilder title="About us" blocks={[page]} onChange={onChange} currentLocale="en" pickerOpen={open} onPickerOpenChange={setOpen} />
        </>
      }
      render(<Page />)
      const sample = () => screen.getByRole("button", { name: `${en.editor.blockBuilder.sample} — ${readBlockDefinition(bannerType)!.labels!.en.label}` })
      fireEvent.click(sample())
      if (way === "Escape") fireEvent.keyDown(document.activeElement!, { key: "Escape" })
      else fireEvent.click(screen.getByRole("button", { name: way === "Cancel" ? en.editor.blockBuilder.cancel : "Other panel" }))
      expect(screen.queryByText(en.editor.blockBuilder.chooseType)).toBeNull()
      fireEvent.click(screen.getByRole("button", { name: en.editor.blockBuilder.add }))
      expect(sample()).toBeEnabled()
      fireEvent.click(sample())
      expect(answers).toHaveLength(2)
      await act(async () => answers[0]!([file("a"), file("b")]))
      expect(onChange).not.toHaveBeenCalled()
      expect(sample()).toBeDisabled()
      await act(async () => answers[1]!([file("c"), file("d")]))
      expect(onChange).toHaveBeenCalledTimes(1)
      expect((onChange.mock.calls[0]![0] as Icons[])[1]!.primary.icons).toEqual([file("c"), file("d"), file("c")])
    })

    it("a failed upload still adds the block, with empty icons and a message", blockProfile([]), async () => {
      vi.spyOn(console, "error").mockImplementationOnce(() => {})
      mocks.savePastedIcons.mockReset().mockRejectedValue(new Error("offline"))
      const { add, added } = start()
      await act(async () => fireEvent.click(add))
      expect(added()).toEqual([[["", "", ""]]])
      expect(mocks.error).toHaveBeenCalledWith("Upload failed")
    })
  })

  it.each(["mouse", "touch"] as const)(
    "R4 toggles a controlled disclosure once per %s gesture",
    blockProfile([]),
    (pointer) => {
      const {
        toggles: [first, second],
      } = renderControlledDisclosures()
      const click = (target: HTMLElement) => clickBlockControl(target, pointer)
      expect(first).toHaveAttribute("aria-expanded", "false")
      click(first)
      expect(first).toHaveAttribute("aria-expanded", "true")
      click(first)
      expect(first).toHaveAttribute("aria-expanded", "false")
      click(second)
      expect(second).toHaveAttribute("aria-expanded", "true")
      click(first)
      expect(first).toHaveAttribute("aria-expanded", "true")
      expect(second).toHaveAttribute("aria-expanded", "false")
      click(first)
      expect(first).toHaveAttribute("aria-expanded", "false")
    }
  )

  it(
    "R4 keeps keyboard focus opening and Enter/Space toggling",
    blockProfile([]),
    () => {
      const {
        toggles: [first],
        onSelect,
      } = renderControlledDisclosures()
      act(() => first.focus())
      expect(first).toHaveFocus()
      expect(onSelect).toHaveBeenLastCalledWith("one")
      expect(first).toHaveAttribute("aria-expanded", "true")
      pressDisclosureKey(first, "Enter")
      expect(first).toHaveAttribute("aria-expanded", "false")
      pressDisclosureKey(first, " ")
      expect(first).toHaveAttribute("aria-expanded", "true")
      pressDisclosureKey(first, " ")
      expect(first).toHaveAttribute("aria-expanded", "false")
    }
  )

  it(
    "R4 pointer reorder leaves collapsed selection alone",
    blockProfile([]),
    () => {
      const { toggles, onSelect, onChange } = renderControlledDisclosures()
      clickBlockControl(
        screen.getByRole("button", { name: "Move Banner 1 down" }),
        "mouse"
      )
      expect(onSelect).not.toHaveBeenCalled()
      expect(onChange).toHaveBeenCalledOnce()
      for (const toggle of toggles)
        expect(toggle).toHaveAttribute("aria-expanded", "false")
    }
  )

  it.each(["focus", "click"] as const)(
    "selects from a row control on %s without scrolling the row", blockProfile([]),
    (event) => {
      const block = sampleBlock(bannerType, "row-selected")
      const onSelectedBlockIdChange = vi.fn()
      const scrollIntoView = vi.fn()
      const original = Object.getOwnPropertyDescriptor(
        Element.prototype,
        "scrollIntoView"
      )
      Object.defineProperty(Element.prototype, "scrollIntoView", {
        configurable: true,
        value: scrollIntoView,
      })
      Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView")
      function ControlledBuilder() {
        const [selected, setSelected] = useState<string | null>(null)
        return (
          <BlockBuilder
            blocks={[block]}
            currentLocale="en"
            onChange={vi.fn()}
            pickerOpen={false}
            onPickerOpenChange={vi.fn()}
            selectedBlockId={selected}
            onSelectedBlockIdChange={(id) => {
              onSelectedBlockIdChange(id)
              setSelected(id)
            }}
          />
        )
      }
      try {
        const view = render(<ControlledBuilder />)
        const button = screen.getByTitle("Remove block")
        if (event === "focus") act(() => button.focus())
        else fireEvent.click(button)
        expect(onSelectedBlockIdChange).toHaveBeenCalledWith(block.id)
        const row = view.container.querySelector("[tabindex='-1']")!
        expect(row).toHaveClass("border-primary/60")
        expect(scrollIntoView).not.toHaveBeenCalled()
      } finally {
        if (original)
          Object.defineProperty(Element.prototype, "scrollIntoView", original)
        else Reflect.deleteProperty(Element.prototype, "scrollIntoView")
      }
    }
  )

  it("scrolls a new selection supplied by the parent after a row selection", blockProfile([]), () => {
    const first = sampleBlock(bannerType, "row-selected")
    const second = sampleBlock(articleType, "parent-selected")
    const view = renderBuilder({ blocks: [first, second] })
    const scrollIntoView = vi.mocked(HTMLElement.prototype.scrollIntoView)
    fireEvent.focus(screen.getAllByTitle("Remove block")[0])
    function select(id: string | null) {
      view.rerender(
        <BlockBuilder
          blocks={[first, second]}
          currentLocale="en"
          onChange={view.onChange}
          pickerOpen={false}
          onPickerOpenChange={view.onPickerOpenChange}
          selectedBlockId={id}
          onSelectedBlockIdChange={view.onSelectedBlockIdChange}
        />
      )
    }
    select(first.id)
    scrollIntoView.mockClear()
    select(second.id)
    expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: "nearest" })
    expect(scrollIntoView.mock.instances[0]).toBe(
      view.container.querySelectorAll("[tabindex='-1']")[1]
    )
    scrollIntoView.mockClear()
    select(first.id)
    expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: "nearest" })
  })

  it.each(["en", "fr"] as const)(
    "reports a removal refusal before confirmation in %s", blockProfile([]),
    (locale) => {
      const first = sampleBlock(bannerType, "duplicate")
      const second = sampleBlock(articleType, "duplicate")
      const onChange = vi.fn()
      renderBuilder({ blocks: [first, second], locale, onChange })
      // Keep the unrepaired parent input to exercise the existing identity guard.
      onChange.mockClear()
      fireEvent.click(
        screen.getAllByTitle(locale === "fr" ? "Supprimer le bloc" : "Remove block")[0]
      )
      expect(mocks.confirm).not.toHaveBeenCalled()
      expect(onChange).not.toHaveBeenCalled()
      expect(mocks.error).toHaveBeenCalledWith(
        locale === "fr"
          ? "Ce bloc n’a pas pu être supprimé. Vérifiez-le avant de réessayer."
          : "This block couldn't be removed. Review it before trying again."
      )
    }
  )

  async function focusFirstEnabledControl(ariaDisabledCombobox = false) {
    const block = sampleBlock(bannerType, "focus-target")
    const scrollIntoView = vi.fn()
    const original = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "scrollIntoView"
    )
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      writable: true,
      value: scrollIntoView,
    })
    try {
      const view = renderBuilder({
        blocks: [block],
        selectedBlockId: block.id,
        focusedFirstControlTarget: { blockId: block.id, nonce: 1 },
      })
      const row = view.container.querySelector<HTMLElement>("[tabindex='-1']")!
      // Supply the focus obstacle directly; Hero has no presentation selector.
      const disabledCombobox = document.createElement("button")
      disabledCombobox.type = "button"
      disabledCombobox.setAttribute("role", "combobox")
      disabledCombobox.disabled = true
      row.prepend(disabledCombobox)
      expect(disabledCombobox).toBeDisabled()

      if (ariaDisabledCombobox) {
        const customCombobox = document.createElement("button")
        customCombobox.type = "button"
        customCombobox.setAttribute("role", "combobox")
        customCombobox.setAttribute("aria-disabled", "true")
        customCombobox.tabIndex = 0
        view.rerender(
          <BlockBuilder
            blocks={[block]}
            currentLocale="en"
            onChange={view.onChange}
            pickerOpen={false}
            onPickerOpenChange={view.onPickerOpenChange}
            selectedBlockId={block.id}
            focusedFirstControlTarget={{ blockId: block.id, nonce: 2 }}
          />
        )
        row.prepend(customCombobox)
        expect(customCombobox).toHaveAttribute("aria-disabled", "true")
      }

      await act(async () => {
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => resolve())
        )
      })
      const enabledControl = row.querySelector<HTMLElement>(
        "input:not([type='hidden']):not(:disabled):not([disabled]):not([aria-disabled='true']), textarea:not(:disabled):not([disabled]):not([aria-disabled='true']), select:not(:disabled):not([disabled]):not([aria-disabled='true']), [contenteditable='true']:not([disabled]):not([aria-disabled='true']), [role='combobox']:not(:disabled):not([disabled]):not([aria-disabled='true'])"
      )!
      expect(enabledControl.tagName).toBe("INPUT")
      expect(enabledControl).toHaveAttribute("aria-label", "Eyebrow")
      expect(document.activeElement).toBe(enabledControl)
      // Focused in place: no centring scroll; one, if needed, waits for the
      // click sequence.
      expect(scrollIntoView).not.toHaveBeenCalledWith({ block: "center" })
      expect(
        scrollIntoView.mock.calls.every(
          ([options]) =>
            !Object.prototype.hasOwnProperty.call(options, "behavior")
        )
      ).toBe(true)
    } finally {
      if (original)
        Object.defineProperty(HTMLElement.prototype, "scrollIntoView", original)
      else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView")
    }
  }

  it("focuses the first enabled control after a native disabled combobox", blockProfile([]), async () => {
    await focusFirstEnabledControl()
  })

  it("skips an aria-disabled custom combobox before the first enabled field", blockProfile([]), async () => {
    await focusFirstEnabledControl(true)
  })

  it("focuses the exact primary-list rich-text control selected from preview", blockProfile([]), async () => {
    const originalDef = blockDefs[bannerType]
    const syntheticPrimary = group({
      ...originalDef.primary.config.fields,
      features: list(group({ title: richText({ profile: "inline" }) })),
    })
    const block = sampleBlock(bannerType, "primary-list-focus")
    Reflect.set(block.primary, "features", [{ title: "{}" }])
    const originalElementRects = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "getClientRects"
    )
    const originalElementRect = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "getBoundingClientRect"
    )
    const originalRangeRects = Object.getOwnPropertyDescriptor(
      Range.prototype,
      "getClientRects"
    )
    const originalRangeRect = Object.getOwnPropertyDescriptor(
      Range.prototype,
      "getBoundingClientRect"
    )
    Object.defineProperty(HTMLElement.prototype, "getClientRects", {
      configurable: true,
      value: () => [new DOMRect()],
    })
    Object.defineProperty(HTMLElement.prototype, "getBoundingClientRect", {
      configurable: true,
      value: () => new DOMRect(),
    })
    Object.defineProperty(Range.prototype, "getClientRects", {
      configurable: true,
      value: () => [new DOMRect()],
    })
    Object.defineProperty(Range.prototype, "getBoundingClientRect", {
      configurable: true,
      value: () => new DOMRect(),
    })
    Reflect.set(blockDefs, bannerType, {
      ...originalDef,
      primary: syntheticPrimary,
    })
    let view: ReturnType<typeof renderBuilder> | undefined
    try {
      view = renderBuilder({
        blocks: [block],
        selectedBlockId: block.id,
        focusedFieldTarget: {
          blockId: block.id,
          fieldPath: "primary.features.0.title",
          nonce: 1,
        },
      })
      const field = view.container.querySelector<HTMLElement>(
        '[data-block-field-path="primary.features.0.title"]'
      )
      if (!field) throw new Error("Expected the exact primary-list form field")
      // The editor loads lazily; allow for a slow load under suite load.
      await waitFor(
        () => {
          expect(document.activeElement).not.toBe(document.body)
          expect(field.contains(document.activeElement)).toBe(true)
        },
        { timeout: 15_000 }
      )
    } finally {
      view?.unmount()
      Reflect.set(blockDefs, bannerType, originalDef)
      if (originalElementRects)
        Object.defineProperty(
          HTMLElement.prototype,
          "getClientRects",
          originalElementRects
        )
      else Reflect.deleteProperty(HTMLElement.prototype, "getClientRects")
      if (originalElementRect)
        Object.defineProperty(
          HTMLElement.prototype,
          "getBoundingClientRect",
          originalElementRect
        )
      else
        Reflect.deleteProperty(HTMLElement.prototype, "getBoundingClientRect")
      if (originalRangeRects)
        Object.defineProperty(
          Range.prototype,
          "getClientRects",
          originalRangeRects
        )
      else Reflect.deleteProperty(Range.prototype, "getClientRects")
      if (originalRangeRect)
        Object.defineProperty(
          Range.prototype,
          "getBoundingClientRect",
          originalRangeRect
        )
      else Reflect.deleteProperty(Range.prototype, "getBoundingClientRect")
    }
  })

  it("scrolls a selected block without a preview click marker, never forcing smooth motion", blockProfile([]), async () => {
    const block = sampleBlock(bannerType, "scroll-target")
    const scrollIntoView = vi.fn()
    const original = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "scrollIntoView"
    )
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      writable: true,
      value: scrollIntoView,
    })
    try {
      const view = renderBuilder({
        blocks: [block],
        selectedBlockId: block.id,
        focusedFieldTarget: {
          blockId: block.id,
          fieldPath: "primary.eyebrow",
          nonce: 1,
        },
      })
      await act(async () => {
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => resolve())
        )
      })
      expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest" })
      // A preview field is not centred at once; it comes into view after
      // the clicks, and only when it cannot be seen (see below).
      expect(scrollIntoView).not.toHaveBeenCalledWith({ block: "center" })
      expect(
        scrollIntoView.mock.calls.every(
          ([options]) =>
            !Object.prototype.hasOwnProperty.call(options, "behavior")
        )
      ).toBe(true)
      expect(
        view.container.querySelector(
          '[data-block-field-path="primary.eyebrow"]'
        )
      ).not.toBeNull()
    } finally {
      if (original)
        Object.defineProperty(HTMLElement.prototype, "scrollIntoView", original)
      else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView")
    }
  })
  // A2 walk 1: "Edit text" on a sample link lands on its address, not on the
  // link-type select; a Media link lands on its media button.
  it.each([
    ["primary.eyebrowLink", "INPUT", "https://example.com/story"],
    ["items.0.link", "INPUT", "https://example.com/tour"],
    ["items.1.link", "BUTTON", undefined],
  ] as const)("focuses the %s link's own control (%s), also after a Save", blockProfile([]), async (fieldPath, tag, url) => {
    const sample = sampleBlock(bannerType, "link-target")
    const block = fieldPath === "items.1.link" && sample.type === bannerType
      ? { ...sample, items: [sample.items[0]!, { ...sample.items[1]!, link: { type: "media" as const, url: "/media/guide.pdf" } }] }
      : sample
    const frame = () => act(async () => {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    })
    const check = () => {
      const focused = document.activeElement as HTMLInputElement
      expect(focused.closest(`[data-block-field-path="${fieldPath}"]`)).not.toBeNull()
      expect(focused.tagName).toBe(tag)
      if (url) expect(focused.value).toBe(url)
    }
    const first = renderBuilder({ blocks: [block], selectedBlockId: block.id, focusedFieldTarget: { blockId: block.id, fieldPath, nonce: 1 } })
    await frame()
    check()
    first.unmount()
    // After a Save the form shows the saved copy and the next Edit text arrives.
    renderBuilder({ blocks: [structuredClone(block)], selectedBlockId: block.id, focusedFieldTarget: { blockId: block.id, fieldPath, nonce: 2 } })
    await frame()
    check()
  })
  it("puts a plain-text field caret on the letter clicked in the preview", async () => {
    const block = sampleBlock(bannerType, "caret-target")
    renderBuilder({
      blocks: [block],
      selectedBlockId: block.id,
      focusedFieldTarget: {
        blockId: block.id,
        fieldPath: "primary.eyebrow",
        nonce: 1,
        // One implicit block, then three letters.
        textOffset: 4,
      },
    })
    await act(async () => {
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => resolve())
      )
    })
    const input = document.activeElement as HTMLInputElement
    expect(input.closest('[data-block-field-path="primary.eyebrow"]')).not.toBeNull()
    expect([input.selectionStart, input.selectionEnd]).toEqual([3, 3])
  })
  it.each([
    [2, "word"],
    [3, "field"],
  ] as const)(
    "selects the %s-click %s in a plain-text field, through the shared click rule",
    async (clickCount, expected) => {
      const block = sampleBlock(bannerType, "caret-target")
      renderBuilder({
        blocks: [block],
        selectedBlockId: block.id,
        focusedFieldTarget: {
          blockId: block.id,
          fieldPath: "primary.eyebrow",
          nonce: 1,
          textOffset: 4,
          clickCount,
        },
      })
      await act(async () => {
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => resolve())
        )
      })
      const input = document.activeElement as HTMLInputElement
      const value = input.value
      const selected = value.slice(input.selectionStart!, input.selectionEnd!)
      // Letter 4 of "What's new": the apostrophe stays inside the word.
      expect(value).toBe("What's new")
      expect(selected).toBe(expected === "field" ? value : "What's")
    }
  )
  beforeEach(() => {
    mocks.confirm.mockReset()
    mocks.prompt.mockReset()
    mocks.error.mockReset()
    mocks.editorUpdates.clear()
    mocks.confirm.mockResolvedValue(true)
    mocks.prompt.mockResolvedValue(null)
    mocks.installedTypes = null
    mocks.registrationQuery.current = null
    mocks.states = {}
    mocks.asked = true
    mocks.metadata = null
    mocks.formGate = "on"
    mocks.archivedTypesQuery.current = { status: "success", data: [] }
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: vi.fn(),
    })
  })

  it.each(["en", "fr"] as const)(
    "new: appends a pending block through current callbacks with decorative icons in %s", blockProfile([]),
    async (locale) => {
      let resolve!: (block: Block) => void
      const generate: FieldGenerate = {
        run: vi.fn(),
        runRefine: vi.fn(),
        runBlock: vi.fn(() => new Promise<Block>((done) => (resolve = done))),
      }
      const first = sampleBlock(articleType, "block_a")
      const other = sampleBlock(articleType, "block_b")
      const view = renderBuilder({
        locale,
        blocks: [first, other],
        pickerOpen: true,
        generate,
      })
      const starterName =
        locale === "fr"
          ? "Contenu initial — Bandeau"
          : "Starter — Banner"
      const starterButton = screen.getByRole("button", { name: starterName })
      expect(starterButton.querySelector("svg")).toHaveAttribute(
        "aria-hidden",
        "true"
      )
      fireEvent.click(starterButton)
      expect(starterButton.querySelector("svg")).toHaveAttribute(
        "aria-hidden",
        "true"
      )
      expect(starterButton).toBeDisabled()
      expect(generate.runBlock).toHaveBeenCalledTimes(1)
      const type = vi.mocked(generate.runBlock).mock.calls[0][0]
      const generated = sampleBlock(type, "generated")
      const edited = { ...first, enabled: false }
      const newSibling = sampleBlock(articleType, "block_c")
      const onChange = vi.fn()
      const onPickerOpenChange = vi.fn()
      const onSelectedBlockIdChange = vi.fn()
      view.rerender(
        <BlockBuilder
          blocks={[newSibling, edited]}
          currentLocale={locale}
          generate={generate}
          onChange={onChange}
          pickerOpen
          onPickerOpenChange={onPickerOpenChange}
          onSelectedBlockIdChange={onSelectedBlockIdChange}
        />
      )
      await act(async () => resolve(generated))
      expect(onChange).toHaveBeenCalledExactlyOnceWith([
        newSibling,
        edited,
        generated,
      ])
      expect(view.onChange).not.toHaveBeenCalled()
      expect(onSelectedBlockIdChange).toHaveBeenCalledExactlyOnceWith(
        generated.id
      )
      expect(view.onSelectedBlockIdChange).not.toHaveBeenCalled()
      expect(onPickerOpenChange).toHaveBeenCalledExactlyOnceWith(false)
      expect(view.onPickerOpenChange).not.toHaveBeenCalled()
      expect(mocks.error).not.toHaveBeenCalled()
      const restoredStarter = screen.getByRole("button", { name: starterName })
      expect(restoredStarter).toBeEnabled()
      expect(restoredStarter.querySelector("svg")).toHaveAttribute(
        "aria-hidden",
        "true"
      )
    }
  )

  it.each([
    ["a refused Save stays quiet", new PageSaveRefusedError(), 0],
    ["another failure still reports", new Error("route down"), 1],
  ])(
    "new: starter generation: %s", blockProfileAny(INSTALLED_BLOCK_TYPES),
    async (_name, failure, toasts) => {
      vi.spyOn(console, "error").mockImplementation(() => {})
      const generate: FieldGenerate = {
        run: vi.fn(),
        runRefine: vi.fn(),
        runBlock: vi.fn(async () => {
          throw failure
        }),
      }
      renderBuilder({
        blocks: [sampleBlock(articleType, "block_a")],
        pickerOpen: true,
        generate,
      })
      fireEvent.click(screen.getAllByRole("button", { name: /^Starter/ })[0])
      await waitFor(() => expect(generate.runBlock).toHaveBeenCalledTimes(1))
      await act(async () => {})
      expect(mocks.error).toHaveBeenCalledTimes(toasts)
    }
  )

  it.each([
    ["a refused Save stays quiet", new PageSaveRefusedError(), 0],
    ["another failure still reports", new Error("route down"), 1],
  ])(
    "new: whole-block Write: %s", blockProfileAny(INSTALLED_BLOCK_TYPES),
    async (_name, failure, toasts) => {
      vi.spyOn(console, "error").mockImplementation(() => {})
      mocks.prompt.mockResolvedValue("a brief")
      const generate: FieldGenerate = {
        run: vi.fn(),
        runRefine: vi.fn(),
        runBlock: vi.fn(async () => {
          throw failure
        }),
      }
      const block = sampleBlock(bannerType, "block_a")
      renderBuilder({ blocks: [block], selectedBlockId: block.id, generate })
      fireEvent.click(await screen.findByTitle("Write this block with AI"))
      await waitFor(() => expect(generate.runBlock).toHaveBeenCalledTimes(1))
      await act(async () => {})
      expect(mocks.error).toHaveBeenCalledTimes(toasts)
    }
  )

  it.each([
    "locale",
    "unmounted",
    "archived",
    "pending",
    "error",
    "generation-off",
    "registration",
    "not-ready",
    "other-page",
  ])(
    "new: refuses a pending starter after its %s context changes", blockProfileAny(INSTALLED_BLOCK_TYPES),
    async (change) => {
      let resolve!: (block: Block) => void
      const generate: FieldGenerate = {
        run: vi.fn(),
        runRefine: vi.fn(),
        runBlock: vi.fn(() => new Promise<Block>((done) => (resolve = done))),
      }
      const first = sampleBlock(articleType, "block_a")
      const view = renderBuilder({
        blocks: [first],
        pickerOpen: true,
        generate,
      })
      fireEvent.click(screen.getAllByRole("button", { name: /^Starter/ })[0])
      expect(generate.runBlock).toHaveBeenCalledTimes(1)
      const type = vi.mocked(generate.runBlock).mock.calls[0][0]
      if (change === "archived")
        mocks.archivedTypesQuery.current = { status: "success", data: [type] }
      if (change === "pending")
        mocks.archivedTypesQuery.current = { status: "pending" }
      if (change === "error")
        mocks.archivedTypesQuery.current = {
          status: "error",
          error: new Error("Unavailable"),
        }
      if (change === "not-ready") mocks.states = { [type]: "waiting" }
      if (change === "registration")
        mocks.registrationQuery.current = { status: "success", data: { installedTypes: [] } }
      if (change === "unmounted") view.unmount()
      else
        view.rerender(
          <BlockBuilder
            blocks={[first]}
            pageId={change === "other-page" ? "page-2" : undefined}
            currentLocale={change === "locale" ? "fr" : "en"}
            generate={change === "generation-off" ? undefined : generate}
            onChange={view.onChange}
            pickerOpen
            onPickerOpenChange={view.onPickerOpenChange}
            onSelectedBlockIdChange={view.onSelectedBlockIdChange}
          />
        )
      await act(async () => resolve(sampleBlock(type, "generated")))
      expect(view.onChange).not.toHaveBeenCalled()
      expect(view.onSelectedBlockIdChange).not.toHaveBeenCalled()
      expect(view.onPickerOpenChange).not.toHaveBeenCalled()
      if (change === "unmounted") expect(mocks.error).not.toHaveBeenCalled()
      else
        expect(mocks.error).toHaveBeenCalledExactlyOnceWith(
          change === "registration" ? en.blocks.ready.failed
            : change === "not-ready" ? en.blocks.ready.waiting
            : "This block changed. Review it before trying again."
        )
    }
  )

  it.each(["en", "fr"] as const)(
    "shows the current title and localized installed choices in %s", blockProfileAny(INSTALLED_BLOCK_TYPES),
    (locale) => {
      const title = locale === "fr" ? "À propos" : "About us"
      const { container, rerender, onChange, onPickerOpenChange } =
        renderBuilder({
          locale,
          title,
        })
      expect(screen.getByRole("heading", { name: title })).toBeVisible()
      expect(
        screen.getByText(
          locale === "fr"
            ? "Choisir le contenu à ajouter"
            : "Choose content to add"
        )
      ).toBeVisible()
      const actions = screen.getAllByRole("button", {
        name: locale === "fr" ? /^Ajouter l’exemple — / : /^Add example — /,
      })
      expect(actions).toHaveLength(INSTALLED_BLOCK_TYPES.length)
      const decorativeIcons = container.querySelectorAll("svg")
      expect(decorativeIcons).toHaveLength(INSTALLED_BLOCK_TYPES.length * 2)
      for (const icon of decorativeIcons)
        expect(icon).toHaveAttribute("aria-hidden", "true")
      for (const action of actions)
        expect(action).toHaveTextContent(
          locale === "fr" ? "Ajouter l’exemple" : "Add example"
        )
      expect(
        screen.queryByRole("button", {
          name: locale === "fr" ? "Annuler" : "Cancel",
        })
      ).toBeNull()
      expect(screen.queryByText(/CTA Band|Search/)).toBeNull()
      rerender(
        <BlockBuilder
          title={`${title} 2`}
          blocks={[]}
          currentLocale={locale}
          onChange={onChange}
          pickerOpen={false}
          onPickerOpenChange={onPickerOpenChange}
        />
      )
      expect(screen.getByRole("heading", { name: `${title} 2` })).toBeVisible()
    }
  )

  it.each([true, false])("picker follows descriptor metadata on a copied block (required %s)", blockProfile([]), (required) => {
    const original = blockDefs[bannerType]
    Reflect.set(blockDefs, bannerType, { ...original, ...(required ? { requiresModule: "form" } : {}) })
    mocks.installedTypes = [bannerType]
    mocks.formGate = "off"
    try {
      renderBuilder({})
      const action = screen.queryByRole("button", { name: /^Add example — / })
      if (required) expect(action).toBeNull()
      else expect(action).toBeVisible()
    } finally {
      Reflect.set(blockDefs, bannerType, original)
    }
  })

  it.each(["en", "fr"] as const)(
    "retains editable contact content and shows only the confirmed Form-off note in %s",
    blockProfile([]),
    (locale) => {
      const block = sampleBlock(formType, "saved-contact")
      const blocks = [block]
      const before = JSON.stringify(blocks)
      let currentBlocks = blocks
      const onChange = vi.fn((next: Block[]) => { currentBlocks = next })
      const props = {
        blocks, currentLocale: locale, onChange, selectedBlockId: block.id,
        pickerOpen: false, onPickerOpenChange: vi.fn(),
      }
      const view = render(<BlockBuilder {...props} />, { locale })
      const note = locale === "fr" ? "Le module Formulaire est désactivé" : "Form module is off"
      // Keep the same mounted editor and an unsaved authored value through every state.
      const editor = view.container.querySelector('[data-block-disclosure]')!
      const submitLabel = screen.getByDisplayValue("Send it")
      fireEvent.change(submitLabel, { target: { value: "Personalized submit" } })
      view.rerender(<BlockBuilder {...props} blocks={currentBlocks} />)
      const edited = JSON.stringify(currentBlocks)
      onChange.mockClear()
      for (const state of ["off", "loading", "error", "needs_setup", "on", "off", "on"] as const) {
        mocks.formGate = state
        view.rerender(<BlockBuilder {...props} blocks={currentBlocks} />)
        if (state === "off") {
          expect(screen.getByText(note)).toHaveClass("text-muted-foreground")
        } else {
          expect(screen.queryByText(note)).toBeNull()
        }
        expect(view.container.querySelector('[data-block-disclosure]')).toBe(editor)
        expect(submitLabel).toBeVisible()
        expect(submitLabel).toHaveValue("Personalized submit")
        expect(onChange).not.toHaveBeenCalled()
        expect(JSON.stringify(blocks)).toBe(before)
        expect(JSON.stringify(currentBlocks)).toBe(edited)
      }
      // The note remains visible when the retained row is collapsed or disabled.
      mocks.formGate = "off"
      view.rerender(<BlockBuilder {...props} blocks={[{ ...currentBlocks[0], enabled: false }]} selectedBlockId={null} />)
      expect(screen.getByText(note)).toBeVisible()
    }
  )

  it.each(
    (["en", "fr"] as const).flatMap((locale) =>
      (["on", "off", "loading", "error", "needs_setup"] as const).map((gate) => [locale, gate] as const)
    )
  )(
    "contact-form picker in %s follows Form %s", blockProfile([]),
    (locale, gate) => {
      mocks.formGate = gate
      mocks.installedTypes = [formType]
      const onChange = vi.fn()
      renderBuilder({ locale, onChange })

      const action = screen.queryByRole("button", {
        name: locale === "fr" ? /^Ajouter l’exemple — Formulaire$/ : /^Add example — Form$/,
      })
      if (gate === "on") {
        expect(action).toBeVisible()
        fireEvent.click(action!)
        expect(onChange).toHaveBeenCalledWith([
          expect.objectContaining({ type: formType }),
        ])
        // Every copy text, outcome texts included, follows the tab language.
        const added = onChange.mock.calls[0][0][0] as { primary: Record<string, unknown> }
        expect(added.primary).toMatchObject(locale === "fr"
          ? { submitLabel: "Envoyer", thankYouMessage: "Bien reçu." }
          : { submitLabel: "Send it", thankYouMessage: "It arrived." })
      } else {
        expect(action).toBeNull()
        expect(screen.queryByRole("button", {
          name: locale === "fr" ? /^Ajouter l’exemple — / : /^Add example — /,
        })).toBeNull()
        expect(onChange).not.toHaveBeenCalled()
      }
    }
  )

  it.each(["on", "off"] as const)("the picker of a menu panel offers what the picker of a page offers, in the same groups (Form %s)", blockProfile([]), (gate) => {
    mocks.formGate = gate
    mocks.installedTypes = [articleType, bannerType, formType]
    mocks.archivedTypesQuery.current = { status: "success", data: [bannerType] }
    const offered = (inMenu: boolean) => {
      const view = render(<BlockBuilder inMenu={inMenu} blocks={[]} onChange={vi.fn()} currentLocale="en" pickerOpen onPickerOpenChange={vi.fn()} />)
      const names = screen.getAllByRole("button", { name: /^Add example — / }).map((button) => button.getAttribute("aria-label") ?? button.textContent)
      // The groups and the words in their order. An empty page has no Cancel.
      const words = view.container.textContent?.replace("Cancel", "")
      view.unmount()
      return { names, words }
    }
    expect(offered(true)).toEqual(offered(false))
    expect(offered(true).names).toHaveLength(gate === "on" ? 2 : 1)
  })

  it.each(["en", "fr"] as const)(
    "shows only the title and approved sentence when all installed types are archived in %s", blockProfile([]),
    (locale) => {
      mocks.archivedTypesQuery.current = {
        status: "success",
        data: [...INSTALLED_BLOCK_TYPES],
      }
      renderBuilder({ locale })
      expect(screen.getByRole("heading", { name: "About us" })).toBeVisible()
      expect(
        screen.getByText(
          locale === "fr"
            ? "Rien à ajouter pour le moment."
            : "Nothing is available to add yet."
        )
      ).toBeVisible()
      expect(screen.queryByRole("button")).toBeNull()
      expect(
        screen.queryByText(
          locale === "fr"
            ? "Choisir le contenu à ajouter"
            : "Choose content to add"
        )
      ).toBeNull()
      expect(document.querySelector("img")).toBeNull()
    }
  )

  it.each(["en", "fr"] as const)(
    "supports an empty installed profile in %s without changing registry data", blockProfile([]),
    (locale) => {
      const registered = [...REGISTERED_BLOCK_TYPES]
      expect(registered).toContain(bannerType)
      mocks.installedTypes = []
      renderBuilder({ locale })
      expect(
        screen.getByText(
          locale === "fr"
            ? "Rien à ajouter pour le moment."
            : "Nothing is available to add yet."
        )
      ).toBeVisible()
      expect(screen.queryByRole("button")).toBeNull()
      expect(REGISTERED_BLOCK_TYPES).toEqual(registered)
    }
  )

  it.each(["en", "fr"] as const)(
    "keeps pending and failed archive reads distinct from a confirmed empty profile in %s", blockProfile([]),
    (locale) => {
      mocks.installedTypes = []
      mocks.archivedTypesQuery.current = { status: "pending" }
      const view = renderBuilder({ locale })
      expect(screen.getByRole("status")).toBeVisible()
      expect(
        screen.queryByText(
          locale === "fr"
            ? "Rien à ajouter pour le moment."
            : "Nothing is available to add yet."
        )
      ).toBeNull()
      mocks.archivedTypesQuery.current = {
        status: "error",
        error: new Error("Unavailable"),
      }
      view.rerender(
        <BlockBuilder
          title="About us"
          blocks={[]}
          currentLocale={locale}
          onChange={view.onChange}
          pickerOpen={false}
          onPickerOpenChange={view.onPickerOpenChange}
        />
      )
      expect(screen.getByRole("alert")).toBeVisible()
      expect(screen.queryByRole("status")).toBeNull()
      expect(
        screen.queryByText(
          locale === "fr"
            ? "Rien à ajouter pour le moment."
            : "Nothing is available to add yet."
        )
      ).toBeNull()
    }
  )

  it.each(["en", "fr"] as const)(
    "supports the currently registered range and nonempty picker close action in %s", blockProfile([]),
    (locale) => {
      mocks.metadata = Object.fromEntries(
        REGISTERED_BLOCK_TYPES.map((type) => [
          type,
          {
            ...BLOCK_METADATA[bannerType]!,
            label: type,
            group: "misc",
          },
        ])
      )
      mocks.installedTypes = [...REGISTERED_BLOCK_TYPES]
      const view = renderBuilder({
        locale,
        blocks: [sampleBlock(bannerType, "existing")],
        pickerOpen: true,
      })
      expect(
        screen.getAllByRole("button", {
          name: locale === "fr" ? /^Ajouter l’exemple — / : /^Add example — /,
        })
      ).toHaveLength(REGISTERED_BLOCK_TYPES.length)
      fireEvent.click(
        screen.getByRole("button", {
          name: locale === "fr" ? "Annuler" : "Cancel",
        })
      )
      expect(view.onPickerOpenChange).toHaveBeenCalledWith(false)
    }
  )

  it.each(["en", "fr"] as const)(
    "FCR-1 waits for the served validator, then offers the new type without remounting in %s",
    blockProfile([]),
    (locale) => {
      mocks.installedTypes = [bannerType, articleType]
      mocks.registrationQuery.current = { status: "success", data: { installedTypes: [articleType] } }
      mocks.states = { [bannerType]: "waiting" }
      const copy = (locale === "fr" ? fr : en).editor.blockBuilder
      const onChange = vi.fn()
      const props = { blocks: [], currentLocale: locale, pickerOpen: true, onChange, onPickerOpenChange: vi.fn() }
      const view = render(<BlockBuilder {...props} />, { locale })
      expect(screen.queryByRole("button", { name: `${copy.sample} — Banner` })).toBeNull()
      const existing = screen.getByRole("button", { name: new RegExp(`^${copy.sample} — `) })
      expect(existing).toBeEnabled()
      const pending = (locale === "fr" ? fr : en).blocks.ready.waiting
      expect(screen.getByText(pending)).toBeVisible()
      // A push that never succeeds remains actionable; no invented timeout or polling.
      view.rerender(<BlockBuilder {...props} />)
      expect(screen.getByText(pending)).toBeVisible()
      expect(onChange).not.toHaveBeenCalled()
      fireEvent.click(existing)
      expect(onChange).toHaveBeenLastCalledWith([expect.objectContaining({ type: articleType })])
      onChange.mockClear()
      mocks.registrationQuery.current = { status: "success", data: { installedTypes: [bannerType, articleType] } }
      mocks.states = {}
      view.rerender(<BlockBuilder {...props} />)
      expect(screen.queryByText(pending)).toBeNull()
      expect(onChange).not.toHaveBeenCalled()
      const newActions = screen.getAllByRole("button", { name: new RegExp(`^${copy.sample} — `) })
      expect(newActions).toHaveLength(2)
      fireEvent.click(newActions.find((button) => button !== existing)!)
      expect(onChange).toHaveBeenLastCalledWith([expect.objectContaining({ type: bannerType })])
    }
  )

  it("offers nothing before the first answer of Convex, and keeps its last answer after a failure", blockProfile([]), () => {
    mocks.installedTypes = [bannerType, articleType]
    mocks.registrationQuery.current = { status: "pending" }
    const props = { blocks: [], currentLocale: "en", pickerOpen: true, onChange: vi.fn(), onPickerOpenChange: vi.fn() }
    const view = render(<BlockBuilder {...props} />)
    const choices = () => screen.queryAllByRole("button", { name: /^Add example/ })
    expect(choices()).toHaveLength(0)
    expect(screen.getByText("Checking available block types…")).toBeVisible()
    mocks.registrationQuery.current = { status: "error", error: new Error("Offline") }
    view.rerender(<BlockBuilder {...props} />)
    expect(choices()).toHaveLength(0)
    expect(screen.getByRole("alert")).toHaveTextContent(en.editor.blockBuilder.typesUnavailable)
    mocks.registrationQuery.current = { status: "success", data: { installedTypes: [articleType] } }
    view.rerender(<BlockBuilder {...props} />)
    expect(choices()).toHaveLength(1)
    mocks.registrationQuery.current = { status: "error", error: new Error("Offline") }
    view.rerender(<BlockBuilder {...props} />)
    expect(choices()).toHaveLength(1)
    expect(screen.queryByText(en.editor.blockBuilder.typesUnavailable)).toBeNull()
  })

  it("offers nothing before the first answer of the block states", blockProfile([]), () => {
    mocks.installedTypes = [bannerType, articleType]
    mocks.registrationQuery.current = { status: "success", data: { installedTypes: [bannerType, articleType] } }
    mocks.asked = false
    const props = { blocks: [], currentLocale: "en", pickerOpen: true, onChange: vi.fn(), onPickerOpenChange: vi.fn() }
    const view = render(<BlockBuilder {...props} />)
    const choices = () => screen.queryAllByRole("button", { name: /^Add example/ })
    expect(choices()).toHaveLength(0)
    expect(screen.getByText("Checking available block types…")).toBeVisible()
    expect(screen.queryByRole("alert")).toBeNull()
    // Asked and not known: the list of Convex alone decides.
    mocks.asked = true
    view.rerender(<BlockBuilder {...props} />)
    expect(choices()).toHaveLength(2)
    expect(screen.queryByText("Checking available block types…")).toBeNull()
  })

  it("offers what Convex has when the block states are not known, and says nothing of the others", blockProfile([]), () => {
    mocks.installedTypes = [bannerType, articleType]
    mocks.registrationQuery.current = { status: "success", data: { installedTypes: [articleType] } }
    render(<BlockBuilder blocks={[]} currentLocale="en" pickerOpen onChange={vi.fn()} onPickerOpenChange={vi.fn()} />)
    expect(screen.getAllByRole("button", { name: /^Add example/ })).toHaveLength(1)
    expect(screen.queryByText(en.blocks.ready.waiting)).toBeNull()
    expect(screen.queryByText(en.blocks.ready.failed)).toBeNull()
  })

  it("does not offer a block that the server calls not ready, and says its state", blockProfile([]), () => {
    mocks.installedTypes = [bannerType, articleType]
    const props = { blocks: [], currentLocale: "en", pickerOpen: true, onChange: vi.fn(), onPickerOpenChange: vi.fn() }
    mocks.states = { [bannerType]: "waiting", [articleType]: "ready" }
    const view = render(<BlockBuilder {...props} />)
    const choices = () => screen.getAllByRole("button", { name: /^Add example/ })
    expect(choices()).toHaveLength(1)
    expect(screen.getByText(en.blocks.ready.waiting)).toBeVisible()
    mocks.states = { [bannerType]: "failed", [articleType]: "ready" }
    view.rerender(<BlockBuilder {...props} />)
    expect(choices()).toHaveLength(1)
    expect(screen.getByRole("alert")).toHaveTextContent(en.blocks.ready.failed)
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled()
    mocks.states = { [bannerType]: "ready", [articleType]: "ready" }
    view.rerender(<BlockBuilder {...props} />)
    expect(choices()).toHaveLength(2)
    expect(props.onChange).not.toHaveBeenCalled()
  })

  it.each([false, true])(
    "FCR-1/3 keeps stored blocks editable and existing choices available during registration (Multilingual %s)",
    blockProfile([]),
    (multilingual) => {
      mocks.installedTypes = [bannerType, articleType]
      mocks.registrationQuery.current = { status: "success", data: { installedTypes: [articleType] } }
      mocks.states = { [bannerType]: "waiting" }
      const block = sampleBlock(articleType, "stored-block")
      const props = {
        blocks: [block],
        currentLocale: multilingual ? "fr" : "en",
        otherLocales: multilingual ? ["en"] : [],
        sourceBlocks: multilingual ? [sampleBlock(articleType, "source-block")] : undefined,
        pickerOpen: true,
        onPickerOpenChange: vi.fn(),
        onChange: vi.fn(),
      }
      const view = render(<BlockBuilder {...props} />)
      const choices = () => screen.getAllByRole("button", { name: /^Add example/ })
      expect(screen.getByText(en.blocks.ready.waiting)).toBeVisible()
      expect(choices()).toHaveLength(1)
      expect(choices()[0]).not.toHaveAccessibleName(/Banner/)
      fireEvent.click(screen.getByTitle("Disable block"))
      expect(props.onChange).toHaveBeenCalledWith([expect.objectContaining({ id: block.id, enabled: false })])

      mocks.registrationQuery.current = { status: "pending" }
      view.rerender(<BlockBuilder {...props} />)
      expect(choices()).toHaveLength(1)
      fireEvent.click(choices()[0])
      expect(props.onChange).toHaveBeenLastCalledWith([block, expect.objectContaining({ type: articleType })])

      mocks.registrationQuery.current = { status: "success", data: { installedTypes: [articleType, bannerType] } }
      mocks.states = {}
      view.rerender(<BlockBuilder {...props} />)
      expect(screen.queryByRole("alert")).toBeNull()
      expect(choices()).toHaveLength(2)
    }
  )

  it("keeps block types unavailable while archive state is loading", blockProfile([]), () => {
    mocks.archivedTypesQuery.current = { status: "pending" }

    renderBuilder({ pickerOpen: true })

    expect(screen.getByText("Checking available block types…")).toBeVisible()
    expect(screen.queryByRole("button", { name: /^Add example/ })).toBeNull()
  })

  it("fails closed when archive state cannot be checked", blockProfile([]), () => {
    mocks.archivedTypesQuery.current = {
      status: "error",
      error: new Error("Unavailable"),
    }

    renderBuilder({ pickerOpen: true })

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Block types couldn't be checked. Adding is unavailable until we can confirm which types are active."
    )
    expect(screen.queryByRole("button", { name: /^Add example/ })).toBeNull()
  })

  it("renders the same closed failure state for the local browser fixture", blockProfile([]), () => {
    renderBuilder({
      pickerOpen: true,
      archiveStateVerificationFailure: true,
    })

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Block types couldn't be checked. Adding is unavailable until we can confirm which types are active."
    )
    expect(screen.queryByRole("button", { name: /^Add example/ })).toBeNull()
  })

  it("keeps an archived instance editable and removable without offering its type", blockProfile([]), async () => {
    mocks.archivedTypesQuery.current = {
      status: "success",
      data: [bannerType],
    }
    const archived = sampleBlock(bannerType, "block_a")
    const onChange = vi.fn()

    renderBuilder({ blocks: [archived], pickerOpen: true, onChange })

    expect(screen.getAllByText("Banner")).toHaveLength(1)

    fireEvent.click(screen.getByTitle("Disable block"))
    expect(onChange).toHaveBeenCalledWith([
      expect.objectContaining({ id: "block_a", enabled: false }),
    ])

    fireEvent.click(screen.getByTitle("Remove block"))
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith([]))
  })

  it.each(["en", "fr"] as const)(
    "offers examples immediately and ends the empty state after the first addition in %s", blockProfileAny(INSTALLED_BLOCK_TYPES),
    (locale) => {
      const onChange = vi.fn()
      const onPickerOpenChange = vi.fn()
      const onSelectedBlockIdChange = vi.fn()
      const view = renderBuilder({
        locale,
        onChange,
        onPickerOpenChange,
        onSelectedBlockIdChange,
      })

      expect(screen.getByRole("heading", { name: "About us" })).toBeVisible()
      expect(
        screen.queryByRole("button", {
          name: locale === "fr" ? "Ajouter un bloc" : "Add block",
        })
      ).toBeNull()
      expect(
        screen.queryByRole("button", {
          name: locale === "fr" ? "Annuler" : "Cancel",
        })
      ).toBeNull()
      fireEvent.click(
        screen.getAllByRole("button", {
          name: locale === "fr" ? /^Ajouter l’exemple/ : /^Add example/,
        })[0]
      )

      expect(onChange).toHaveBeenCalledWith([
        expect.objectContaining({
          id: expect.any(String),
          type: expect.any(String),
        }),
      ])
      expect(onSelectedBlockIdChange).toHaveBeenCalledWith(expect.any(String))
      expect(onPickerOpenChange).toHaveBeenLastCalledWith(false)
      const added = onChange.mock.calls[0][0] as Block[]
      // The example starts in the tab's language (each shipped block has French sample copy).
      expect(added[0].primary).toEqual(
        createSampleBlock(added[0].type, { locale }).primary
      )
      if (locale === "fr")
        expect(added[0].primary).not.toEqual(createSampleBlock(added[0].type).primary)
      view.rerender(
        <BlockBuilder
          title="About us"
          blocks={added}
          onChange={onChange}
          currentLocale={locale}
          pickerOpen={false}
          onPickerOpenChange={onPickerOpenChange}
        />
      )
      expect(screen.queryByRole("heading", { name: "About us" })).toBeNull()
      expect(
        screen.queryByText(
          locale === "fr"
            ? "Choisir le contenu à ajouter"
            : "Choose content to add"
        )
      ).toBeNull()
      fireEvent.click(
        screen.getByRole("button", {
          name: locale === "fr" ? "Ajouter un bloc" : "Add block",
        })
      )
      expect(onPickerOpenChange).toHaveBeenLastCalledWith(true)
    }
  )

  it("a block with a consent starts without its sentence, except in the main language of the site", blockProfile([]), () => {
    const def = blockDefs[articleType] as { inputs?: object }
    def.inputs = { terms: { kind: "consent" } }
    try {
      const added = (defaultLocale: string) => {
        mocks.installedTypes = [articleType]
        const onChange = vi.fn(), view = render(<BlockBuilder title="About us" blocks={[]} onChange={onChange} currentLocale="fr" defaultLocale={defaultLocale} pickerOpen onPickerOpenChange={vi.fn()} />)
        fireEvent.click(screen.getAllByRole("button", { name: /^Add example/ })[0]!)
        view.unmount()
        return (onChange.mock.calls[0]![0] as Block[])[0]!.primary
      }
      expect(added("fr")).not.toHaveProperty("termsLabel")
      expect(added("en")).toMatchObject({ termsLabel: EMPTY_SENTENCE })
    } finally { delete def.inputs }
  })

  it("identifies the block and locale before removing it from the draft", blockProfile([]), async () => {
    const first = sampleBlock(bannerType, "block_a")
    const second = sampleBlock(articleType, "block_b")
    const onChange = vi.fn()

    renderBuilder({ blocks: [first, second], onChange })

    fireEvent.click(screen.getAllByTitle("Remove block")[0])

    await waitFor(() => {
      expect(mocks.confirm).toHaveBeenCalledWith({
        title: "Remove Banner from EN?",
        description:
          "The removal will be saved to this Page's Working Draft when you save.",
        confirmText: "Remove",
        destructive: true,
      })
      expect(onChange).toHaveBeenCalledWith([second])
    })
  })

  it("keeps the blocks in order when a list row of one block is dropped on another block", blockProfile([]), () => {
    const { onChange } = renderBuilder({
      blocks: [
        sampleBlock(bannerType, "block_a"),
        sampleBlock(articleType, "block_b"),
        sampleBlock(articleType, "block_c"),
      ],
      selectedBlockId: "block_a",
    })
    const row = screen
      .getAllByRole("combobox", { name: "Button 1 variant" })[0]
      .closest<HTMLElement>("[draggable='true']")!
    const target = draggableRow("3")

    fireEvent.dragStart(row)
    fireEvent.dragEnter(target)
    fireEvent.drop(target)
    fireEvent.dragEnd(row)

    expect(onChange).not.toHaveBeenCalled()
  })

  it("removes the confirmed ID from the latest list while preserving newer siblings", blockProfile([]), async () => {
    let resolve!: (confirmed: boolean) => void
    mocks.confirm.mockImplementation(
      () =>
        new Promise<boolean>((done) => {
          resolve = done
        })
    )
    const first = sampleBlock(bannerType, "block_a")
    const second = sampleBlock(articleType, "block_b")
    const third = sampleBlock(bannerType, "block_c")
    const onSelectedBlockIdChange = vi.fn()
    const view = renderBuilder({
      blocks: [first, second],
      selectedBlockId: "block_a",
      onSelectedBlockIdChange,
    })
    fireEvent.click(screen.getAllByTitle("Remove block")[0])
    view.rerender(
      <BlockBuilder
        blocks={[third, second, first]}
        currentLocale="en"
        onChange={view.onChange}
        pickerOpen={false}
        onPickerOpenChange={view.onPickerOpenChange}
        selectedBlockId="block_b"
        onSelectedBlockIdChange={view.onSelectedBlockIdChange}
      />
    )
    onSelectedBlockIdChange.mockClear()
    await act(async () => resolve(true))
    expect(view.onChange).toHaveBeenCalledWith([third, second])
    expect(view.onSelectedBlockIdChange).not.toHaveBeenCalled()
  })

  for (const profileRow of ["locale", "field", "type", "removed", "unmounted"]) {
    it.each([profileRow])(
      "refuses a pending removal after its %s context changes", blockProfile([]),
      async (change) => {
        let resolve!: (confirmed: boolean) => void
        mocks.confirm.mockImplementation(
          () =>
            new Promise<boolean>((done) => {
              resolve = done
            })
        )
        const original = sampleBlock(bannerType, "block_a")
        const other = sampleBlock(articleType, "block_b")
        const view = renderBuilder({ blocks: [original, other] })
        fireEvent.click(screen.getAllByTitle("Remove block")[0])
        const next =
          change === "field"
            ? { ...original, enabled: false }
            : change === "type"
              ? sampleBlock(articleType, original.id)
              : original
        if (change === "unmounted") view.unmount()
        else
          view.rerender(
            <BlockBuilder
              blocks={change === "removed" ? [other] : [next, other]}
              currentLocale={change === "locale" ? "fr" : "en"}
              onChange={view.onChange}
              pickerOpen={false}
              onPickerOpenChange={view.onPickerOpenChange}
            />
          )
        await act(async () => resolve(true))
        expect(view.onChange).not.toHaveBeenCalled()
        expect(mocks.error).toHaveBeenCalledWith(
          change === "unmounted"
            ? "This block couldn't be removed. Review it before trying again."
            : "This block changed. Review it before trying again."
        )
      }
    )
  }

  it.each(["locale", "order", "content"])(
    "refuses stale drag indices after %s changes during the drag", blockProfile([]),
    (change) => {
      const first = sampleBlock(bannerType, "block_a")
      const second = sampleBlock(articleType, "block_b")
      const third = sampleBlock(articleType, "block_c")
      const view = renderBuilder({ blocks: [first, second, third] })
      fireEvent.dragStart(draggableRow("Banner"))
      const next =
        change === "order"
          ? [second, first, third]
          : change === "content"
            ? [first, { ...second, enabled: false }, third]
            : [first, second, third]
      view.rerender(
        <BlockBuilder
          blocks={next}
          currentLocale={change === "locale" ? "fr" : "en"}
          onChange={view.onChange}
          pickerOpen={false}
          onPickerOpenChange={view.onPickerOpenChange}
        />
      )
      fireEvent.drop(view.container.querySelectorAll('[draggable="true"]')[2])
      expect(view.onChange).not.toHaveBeenCalled()
    }
  )

  it("applies an async form result to the same occurrence after sibling reorder", blockProfile([]), () => {
    const first = sampleBlock(bannerType, "block_a")
    const second = sampleBlock(articleType, "block_b")
    const view = renderBuilder({
      blocks: [first, second],
      selectedBlockId: first.id,
    })
    const pending = mocks.editorUpdates.get(first.id)!
    view.rerender(
      <BlockBuilder
        blocks={[second, first]}
        currentLocale="en"
        onChange={view.onChange}
        pickerOpen={false}
        selectedBlockId={first.id}
        onPickerOpenChange={view.onPickerOpenChange}
      />
    )
    act(() => pending({ ...first, enabled: false }))
    expect(view.onChange).toHaveBeenCalledWith([
      second,
      { ...first, enabled: false },
    ])
  })

  it.each(["locale", "content"])(
    "refuses an async form result after %s changes", blockProfile([]),
    (change) => {
      const first = sampleBlock(bannerType, "block_a")
      const view = renderBuilder({ blocks: [first], selectedBlockId: first.id })
      const pending = mocks.editorUpdates.get(first.id)!
      view.rerender(
        <BlockBuilder
          blocks={[change === "content" ? { ...first, enabled: false } : first]}
          currentLocale={change === "locale" ? "fr" : "en"}
          onChange={view.onChange}
          pickerOpen={false}
          selectedBlockId={first.id}
          onPickerOpenChange={view.onPickerOpenChange}
        />
      )
      act(() => pending(first))
      expect(view.onChange).not.toHaveBeenCalled()
    }
  )

  it("NEW accepts an edit fired in the commit window, before passive effects flush (fix 2, rank 5)", blockProfile([]), () => {
    const first = sampleBlock(bannerType, "block_a")
    const applied = { ...first, enabled: false }
    const onChange = vi.fn()
    let fire: (() => void) | null = null
    // Runs in the layout phase of the commit, i.e. after the new render's
    // callbacks exist but before BlockBuilder's passive effects have flushed:
    // the window in which TipTap's onUpdate can fire with options assigned
    // during render.
    function CommitWindowProbe() {
      useLayoutEffect(() => {
        const pending = fire
        fire = null
        pending?.()
      })
      return null
    }
    function Harness({ blocks }: { blocks: Block[] }) {
      return (
        <>
          <BlockBuilder
            blocks={blocks}
            currentLocale="en"
            onChange={onChange}
            pickerOpen={false}
            selectedBlockId={first.id}
            onPickerOpenChange={vi.fn()}
          />
          <CommitWindowProbe />
        </>
      )
    }
    const view = render(<Harness blocks={[first]} />, { locale: "en" })
    // The parent applied the previous keystroke; the next one fires during
    // the commit that carries it.
    fire = () => mocks.editorUpdates.get(first.id)!({ ...applied, enabled: true })
    view.rerender(<Harness blocks={[applied]} />)
    expect(mocks.error).not.toHaveBeenCalled()
    expect(onChange).toHaveBeenCalledWith([{ ...applied, enabled: true }])
  })

  it("repairs duplicate legacy IDs on entry and keeps rows independently selectable", blockProfile([]), async () => {
    const first = sampleBlock(bannerType, "duplicate")
    const second = sampleBlock(bannerType, "duplicate")
    const onChange = vi.fn()
    const onSelectedBlockIdChange = vi.fn()

    renderBuilder({
      blocks: [first, second],
      onChange,
      onSelectedBlockIdChange,
    })

    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1))
    const repaired = onChange.mock.calls[0][0] as Block[]
    expect(repaired[0].id).toBe("duplicate")
    expect(repaired[1].id).not.toBe("duplicate")
    expect(new Set(repaired.map((block) => block.id)).size).toBe(2)

    const rows = screen.getAllByText("Banner").map((label) => {
      const row = label.closest(".rounded-lg.border.bg-card")
      expect(row).toBeInstanceOf(HTMLElement)
      return row as HTMLElement
    })
    fireEvent.click(rows[0])
    const firstSelection = onSelectedBlockIdChange.mock.calls.at(-1)?.[0]
    fireEvent.click(rows[1])
    const secondSelection = onSelectedBlockIdChange.mock.calls.at(-1)?.[0]
    expect(firstSelection).toBe("duplicate")
    expect(secondSelection).not.toBe(firstSelection)
  })
})

it(
  "joins the real selector to one occurrence draft and preserves its peer on a catalog choice",
  blockProfile([]),
  async () => {
    const live = await readBlockPresentationCatalog()
    const entry = live.entries.find(
      (entry) => entry.type === bannerType && entry.id === "default"
    )!
    const catalog = {
      ...live,
      entries: [
        ...live.entries,
        { ...entry, id: "test-style", label: "Test style" },
      ],
    }
    const first = sampleBlock(bannerType, "hero-first")
    const second = sampleBlock(bannerType, "hero-second")
    const before = JSON.stringify([first, second])
    const onChange = vi.fn()
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: vi.fn(),
    })
    render(
      <BlockBuilder
        title="Home"
        pageId="page-home"
        contentEpoch={1}
        blocks={[first, second]}
        currentLocale="en"
        otherLocales={["fr"]}
        onChange={onChange}
        pickerOpen={false}
        onPickerOpenChange={vi.fn()}
        selectedBlockId={second.id}
        presentationCatalog={catalog}
      />
    )
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Presentation" }), {
      key: "ArrowDown",
    })
    fireEvent.click(await screen.findByRole("option", { name: "Test style" }))
    expect(onChange).toHaveBeenCalledExactlyOnceWith([
      first,
      { ...second, presentationIdV1: "test-style" },
    ])
    expect(onChange.mock.calls[0][0][0]).toBe(first)
    expect(JSON.stringify([first, second])).toBe(before)
  }
)


it("F2 resets the editable subtree only on locale change, keeping data IDs", blockProfile([]), () => {
  const block = sampleBlock(bannerType, "same-id")
  const props = { blocks: [block], onChange: vi.fn(), pickerOpen: false, onPickerOpenChange: vi.fn(), selectedBlockId: block.id }
  const view = render(<BlockBuilder {...props} currentLocale="en" />)
  const before = view.container.querySelector("[tabindex='-1']")
  view.rerender(<BlockBuilder {...props} currentLocale="en" />)
  expect(view.container.querySelector("[tabindex='-1']")).toBe(before)
  view.rerender(<BlockBuilder {...props} currentLocale="fr" />)
  expect(view.container.querySelector("[tabindex='-1']")).not.toBe(before)
  expect(block.id).toBe("same-id")
})

it("R9/R10 disclosures identify stable regions and section-specific actions", blockProfile([]), () => {
  const view = renderBuilder({ blocks: [sampleBlock(bannerType, "one"), sampleBlock(bannerType, "two")] })
  const remove = view.getAllByTitle("Remove block")
  expect(remove[0]).toHaveAccessibleName("Remove Banner 1")
  expect(remove[1]).toHaveAccessibleName("Remove Banner 2")
  expect(view.getByRole("button", { name: "Disable Banner 1" })).toHaveAttribute("title", "Disable block")
  const toggle = view.getAllByRole("button", { name: /Banner.*1/ }).find((button) => button.hasAttribute("aria-controls"))!
  expect(toggle).toBeDefined()
  expect(toggle).toHaveAttribute("aria-expanded", "false")
  const id = toggle.getAttribute("aria-controls")!
  expect(document.getElementById(id)).toBeInTheDocument()
  fireEvent.click(toggle)
  expect(toggle).toHaveAttribute("aria-expanded", "true")
  expect(toggle).toHaveAttribute("aria-controls", id)
})

describe("native drag press intent", () => {
  let originalScroll: PropertyDescriptor | undefined
  beforeEach(() => {
    originalScroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView")
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: vi.fn() })
  })
  afterEach(() => {
    if (originalScroll) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", originalScroll)
    else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView")
  })
  function setup(selectedId: string | null = null) {
    const onSelect = vi.fn()
    const onChange = vi.fn()
    function Host() {
      const [blocks, setBlocks] = useState(["one", "two", "three"].map((id) => sampleBlock(articleType, id)))
      const [selected, setSelected] = useState(selectedId)
      return <BlockBuilder blocks={blocks} currentLocale="en" pickerOpen={false}
        onPickerOpenChange={vi.fn()} selectedBlockId={selected}
        onSelectedBlockIdChange={(id) => { onSelect(id); setSelected(id) }}
        onChange={(next) => { onChange(next); setBlocks(next) }} />
    }
    const view = render(<Host />)
    const headers = () => Array.from(view.container.querySelectorAll<HTMLElement>('[draggable="true"]'))
    const expanded = () => Object.fromEntries(Array.from(view.container.querySelectorAll('[data-block-disclosure]')).map((button) => [button.getAttribute("aria-controls"), button.getAttribute("aria-expanded")]))
    const scroll = vi.mocked(HTMLElement.prototype.scrollIntoView)
    scroll.mockClear()
    onSelect.mockClear()
    return { ...view, headers, expanded, scroll, onSelect, onChange }
  }

  function press(header: HTMLElement, surface: "header" | "grip" | "grip child") {
    const grip = header.querySelector("svg")!
    const target = surface === "header" ? header : surface === "grip" ? grip : grip.firstElementChild!
    expect(fireEvent.pointerDown(target, { button: 0, pointerType: "mouse", isPrimary: true })).toBe(true)
    expect(fireEvent.mouseDown(target, { button: 0 })).toBe(true)
    // The browser focuses the ancestor row, not necessarily the pressed SVG.
    act(() => header.parentElement!.focus())
  }

  for (const surface of ["header", "grip", "grip child"] as const) {
    for (const selected of [null, "two"]) {
      it.each(["down", "up"] as const)(`${surface}, selected ${selected}: press → row focus → %s drop and back`, blockProfile([]), (direction) => {
        const view = setup(selected)
        const before = view.expanded()
        function move(from: number, to: number, expected: string[]) {
          const source = view.headers()[from]
          const target = view.headers()[to]
          press(source, surface)
          expect(view.onSelect).not.toHaveBeenCalled()
          expect(view.expanded()).toEqual(before)
          fireEvent.dragStart(source)
          // Native drag activation cancels the pointer stream.
          fireEvent.pointerCancel(source)
          fireEvent.dragEnter(target)
          fireEvent.dragOver(target)
          fireEvent.drop(target)
          fireEvent.dragEnd(source)
          expect(view.onChange).toHaveBeenLastCalledWith(expect.any(Array))
          expect(view.onChange.mock.lastCall![0].map((block: Block) => block.id)).toEqual(expected)
          expect(view.onSelect).not.toHaveBeenCalled()
          expect(view.scroll).not.toHaveBeenCalled()
          expect(view.expanded()).toEqual(before)
        }
        if (direction === "down") {
          move(0, 2, ["two", "three", "one"])
          move(2, 0, ["one", "two", "three"])
        } else {
          move(2, 0, ["three", "one", "two"])
          move(0, 2, ["one", "two", "three"])
        }
      })
    }
  }

  it("a completed click still selects after press without dragging", blockProfile([]), () => {
    const view = setup()
    const header = view.headers()[0]
    press(header, "grip child")
    expect(view.onSelect).not.toHaveBeenCalled()
    fireEvent.pointerUp(header, { button: 0 })
    fireEvent.mouseUp(header, { button: 0 })
    fireEvent.click(header.querySelector("svg")!)
    expect(view.onSelect).toHaveBeenLastCalledWith("one")
    expect(header.querySelector("[data-block-disclosure]")).toHaveAttribute("aria-expanded", "true")
    expect(view.onChange).not.toHaveBeenCalled()
  })

  it.each(["cancel", "release outside", "mouse release outside", "drag end", "keyboard", "window blur"] as const)("%s clears intent before later normal focus", blockProfile([]), (ending) => {
    const view = setup()
    const header = view.headers()[0]
    press(header, "grip")
    expect(view.onSelect).not.toHaveBeenCalled()
    act(() => header.parentElement!.blur())
    if (ending === "cancel") fireEvent.pointerCancel(header)
    if (ending === "release outside") fireEvent.pointerUp(document.body)
    if (ending === "mouse release outside") fireEvent.mouseUp(document.body)
    if (ending === "drag end") fireEvent.dragEnd(header)
    if (ending === "keyboard") fireEvent.keyDown(document.body, { key: "Tab" })
    if (ending === "window blur") fireEvent.blur(window)
    expect(view.onSelect).not.toHaveBeenCalled()
    act(() => header.parentElement!.focus())
    expect(view.onSelect).toHaveBeenLastCalledWith("one")
    expect(view.onChange).not.toHaveBeenCalled()
  })

  // The layout itself was measured in a browser: jsdom has none.
  it.each(["mouse", "touch"] as const)("a %s press on a button of another block opens and closes nothing before its click", blockProfile([]), (pointer) => {
    const view = setup("one")
    const before = view.expanded()
    const remove = view.getAllByRole("button", { name: /^Remove / })[1]
    const pressed: unknown[] = []
    remove.addEventListener("mouseup", () => pressed.push(view.onSelect.mock.calls.length, view.expanded()))
    mocks.confirm.mockClear()
    clickBlockControl(remove, pointer)
    expect(pressed).toEqual([0, before])
    expect(view.onSelect).toHaveBeenLastCalledWith("two")
    expect(mocks.confirm).toHaveBeenCalledOnce()
  })

  it("words marked with the mouse past the edge of an open block still select that block", blockProfile([]), () => {
    const view = setup()
    // Block one stays open by its own button while the preview selects block two.
    fireEvent.click(view.container.querySelector("[data-block-disclosure]")!)
    act(() => view.getAllByRole("button", { name: /^Remove / })[1].focus())
    const words = view.container.querySelector<HTMLElement>("[data-block-field-path] [contenteditable='true'], [data-block-field-path] input")!
    view.onSelect.mockClear()
    const field = words.closest<HTMLElement>("[data-block-field-path]")!
    fireEvent.pointerDown(field, { button: 0, pointerType: "mouse" })
    fireEvent.mouseDown(field, { button: 0 })
    act(() => words.focus())
    expect(view.onSelect).not.toHaveBeenCalled()
    fireEvent.pointerUp(document.body, { button: 0, pointerType: "mouse" })
    expect(view.onSelect).toHaveBeenLastCalledWith("one")
  })

  it("keyboard move buttons reorder both ways without selecting or scrolling", blockProfile([]), () => {
    const view = setup("two")
    const before = view.expanded()
    const down = view.getAllByRole("button", { name: /Move .* down/ })[0]
    act(() => down.focus())
    pressDisclosureKey(down, "Enter")
    expect(view.onChange.mock.lastCall![0].map((block: Block) => block.id)).toEqual(["two", "one", "three"])
    const up = view.getAllByRole("button", { name: /Move .* up/ })[1]
    act(() => up.focus())
    pressDisclosureKey(up, " ")
    expect(view.onChange.mock.lastCall![0].map((block: Block) => block.id)).toEqual(["one", "two", "three"])
    expect(view.expanded()).toEqual(before)
    expect(view.onSelect).not.toHaveBeenCalled()
    expect(view.scroll).not.toHaveBeenCalled()
  })
})

it.each(["focus", "click"] as const)("reorder %s preserves collapsed rows, selection and scroll", blockProfile([]), (event) => {
  const onSelect = vi.fn()
  const onChange = vi.fn()
  const view = renderBuilder({ blocks: [sampleBlock(articleType, "one"), sampleBlock(articleType, "two")], onChange, onSelectedBlockIdChange: onSelect })
  const scroll = vi.mocked(HTMLElement.prototype.scrollIntoView)
  scroll.mockClear()
  const down = view.getAllByRole("button", { name: /Move .* down/ })[0]
  if (event === "focus") act(() => down.focus())
  else fireEvent.click(down)
  expect(onSelect).not.toHaveBeenCalled()
  expect(scroll).not.toHaveBeenCalled()
  if (event === "click") expect(onChange.mock.calls[0][0].map((block: Block) => block.id)).toEqual(["two", "one"])
})


it("R9 section toggle controls a stable hidden region", blockProfile([]), () => {
  const view = renderBuilder({ blocks: [sampleBlock(bannerType, "one")] })
  const toggle = view.getByText("Banner").closest("button")!
  expect(toggle).toHaveAttribute("aria-expanded", "false")
  const id = toggle.getAttribute("aria-controls")!
  expect(id).toBeTruthy()
  expect(document.getElementById(id)).toBeInTheDocument()
  fireEvent.click(toggle)
  expect(toggle).toHaveAttribute("aria-expanded", "true")
  expect(toggle.getAttribute("aria-controls")).toBe(id)
})

it(
  "ED10 identifies the sidebar focus boundary without adding focus behaviour",
  blockProfile([]),
  () => {
    const view = renderBuilder()
    expect(view.container.firstElementChild).toHaveAttribute(
      "data-preview-sidebar"
    )
  }
)

// The form and the preview share one scroller (the split view), so any
// scroll the form makes while a preview click sequence runs moves the
// preview under the pointer: the second click of a double click lands on
// another line. A click on a preview field selects its block and focuses its
// form control without a scroll; a form field comes into view, once and
// only when it cannot be seen, after the last click.
describe("BlockBuilder: a click sequence in the preview never scrolls", () => {
  type FieldTarget = {
    blockId: string
    fieldPath: string
    nonce: number
    textOffset?: number
    clickCount?: 2 | 3
  }
  const block = sampleBlock(formType, "preview-click-scroll")
  const other = sampleBlock(articleType, "preview-click-other")
  const blocks = [block, other]

  function spyScrolls() {
    const scrollIntoView = vi.fn()
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      writable: true,
      value: scrollIntoView,
    })
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {})
    const proseMirrorDispatch = vi.spyOn(EditorView.prototype, "dispatch")
    const focus = vi.spyOn(HTMLElement.prototype, "focus")
    return {
      scrollIntoView,
      /** Every scroll request made so far, of any kind. */
      scrolls: () => [
        ...scrollIntoView.mock.calls.map((call) => ["scrollIntoView", call]),
        ...scrollTo.mock.calls.map((call) => ["window.scrollTo", call]),
        ...proseMirrorDispatch.mock.calls
          .filter(([transaction]) => transaction.scrolledIntoView)
          .map(() => ["ProseMirror", []]),
        ...focus.mock.calls
          .filter(([options]) => options?.preventScroll !== true)
          .map((call) => ["focus without preventScroll", call]),
      ],
      restore() {
        scrollTo.mockRestore()
        proseMirrorDispatch.mockRestore()
        focus.mockRestore()
      },
    }
  }

  function builder(
    selectedBlockId: string | null,
    previewClick: { blockId: string; nonce: number } | null,
    focusedFieldTarget: FieldTarget | null = null
  ) {
    return (
      <BlockBuilder
        blocks={blocks}
        currentLocale="en"
        onChange={vi.fn()}
        pickerOpen={false}
        onPickerOpenChange={vi.fn()}
        selectedBlockId={selectedBlockId}
        previewClickSelection={previewClick}
        focusedFieldTarget={focusedFieldTarget}
        onSelectedBlockIdChange={vi.fn()}
      />
    )
  }

  const nextFrame = () =>
    act(
      () =>
        new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    )
  // The clock stands still unless a test moves it: the later scroll hangs on
  // a time limit, and a busy computer would pass that limit by itself.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
  })
  afterEach(() => {
    vi.useRealTimers()
  })
  const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
  const row = (view: ReturnType<typeof render>) =>
    view.container.querySelectorAll<HTMLElement>("[tabindex='-1']")[0]!

  it(
    "(a) selects the block of a field opened in place without scrolling the form",
    blockProfile([]),
    async () => {
      const spy = spyScrolls()
      try {
        const view = render(builder(null, null))
        view.rerender(builder(block.id, { blockId: block.id, nonce: 1 }))
        await nextFrame()
        await wait(650)
        expect(spy.scrolls()).toEqual([])
        // The row still shows as selected.
        expect(row(view).className).toContain("border-primary/60")
      } finally {
        spy.restore()
      }
    }
  )

  it.each([
    ["(b) a rich-text field", "primary.heading", 6],
    ["(c) a plain-text field", "primary.submitLabel", 4],
    ["(d) a title while editing in the preview is blocked", "primary.heading", 3],
  ] as const)(
    "%s: focuses at once with no scroll, then one nearest scroll after the last click",
    blockProfile([]),
    async (_name, fieldPath, textOffset) => {
      const spy = spyScrolls()
      try {
        const target = (nonce: number, clickCount?: 2 | 3): FieldTarget => ({
          blockId: block.id,
          fieldPath,
          nonce,
          textOffset,
          ...(clickCount ? { clickCount } : {}),
        })
        const view = render(builder(null, null))
        // Click 1 selects the block and focuses the field.
        view.rerender(
          builder(block.id, { blockId: block.id, nonce: 1 }, target(1))
        )
        const field = view.container.querySelector<HTMLElement>(
          `[data-block-field-path="${fieldPath}"]`
        )!
        // The field is below the visible area.
        Object.defineProperty(field, "getBoundingClientRect", {
          configurable: true,
          value: () => new DOMRect(0, 2_000, 300, 40),
        })
        // By frames: `waitFor` needs the clock that stands still here.
        while (!field.contains(document.activeElement)) await nextFrame()
        // Clicks 2 and 3 of a triple click, 150 ms apart.
        await wait(150)
        view.rerender(
          builder(block.id, { blockId: block.id, nonce: 2 }, target(2, 2))
        )
        await nextFrame()
        await wait(150)
        view.rerender(
          builder(block.id, { blockId: block.id, nonce: 3 }, target(3, 3))
        )
        await nextFrame()
        await wait(400)
        expect(spy.scrolls()).toEqual([])
        expect(field.contains(document.activeElement)).toBe(true)
        // About 500 ms after the last click: one scroll, to the nearest edge.
        await wait(250)
        expect(spy.scrolls()).toEqual([
          ["scrollIntoView", [{ block: "nearest" }]],
        ])
        expect(spy.scrollIntoView.mock.instances[0]).toBe(field)
      } finally {
        spy.restore()
      }
    }
  )

  it(
    "does not scroll to a form field the owner can already see",
    blockProfile([]),
    async () => {
      const spy = spyScrolls()
      try {
        const view = render(builder(null, null))
        view.rerender(
          builder(
            block.id,
            { blockId: block.id, nonce: 1 },
            { blockId: block.id, fieldPath: "primary.submitLabel", nonce: 1 }
          )
        )
        await nextFrame()
        await wait(650)
        expect(spy.scrolls()).toEqual([])
      } finally {
        spy.restore()
      }
    }
  )

  it(
    "an empty-spot click puts the cursor in the words of the title, not on its tag list, with no scroll, then one nearest scroll after the click",
    blockProfile([]),
    async () => {
      const spy = spyScrolls()
      try {
        const firstControl = (nonce: number) => (
          <BlockBuilder
            blocks={blocks}
            currentLocale="en"
            onChange={vi.fn()}
            pickerOpen={false}
            onPickerOpenChange={vi.fn()}
            selectedBlockId={block.id}
            previewClickSelection={{ blockId: block.id, nonce }}
            focusedFirstControlTarget={{ blockId: block.id, nonce }}
            onSelectedBlockIdChange={vi.fn()}
          />
        )
        const view = render(builder(null, null))
        view.rerender(firstControl(1))
        const control = view.container.querySelector<HTMLElement>(
          '[data-block-field-path="primary.heading"] [contenteditable="true"]'
        )!
        expect(
          control.closest("[data-block-field-path]")!.querySelector('[role="combobox"]')
        ).not.toBeNull()
        // The control is below the visible area.
        Object.defineProperty(control, "getBoundingClientRect", {
          configurable: true,
          value: () => new DOMRect(0, 2_000, 300, 40),
        })
        await nextFrame()
        expect(document.activeElement).toBe(control)
        await wait(400)
        expect(spy.scrolls()).toEqual([])
        await wait(150)
        expect(spy.scrolls()).toEqual([
          ["scrollIntoView", [{ block: "nearest" }]],
        ])
        expect(spy.scrollIntoView.mock.instances[0]).toBe(control)
      } finally {
        spy.restore()
      }
    }
  )

  it.each([
    ["waits for a title that loads late", false],
    ["stops waiting when the owner clicks elsewhere", true],
  ])(
    "an empty-spot click %s",
    blockProfile([]),
    async (_name, clicksElsewhere) => {
      const view = render(builder(null, null))
      view.rerender(
        <BlockBuilder
          blocks={blocks}
          currentLocale="en"
          onChange={vi.fn()}
          pickerOpen={false}
          onPickerOpenChange={vi.fn()}
          selectedBlockId={block.id}
          focusedFirstControlTarget={{ blockId: block.id, nonce: 1 }}
          onSelectedBlockIdChange={vi.fn()}
        />
      )
      const words = view.container.querySelector<HTMLElement>(
        '[data-block-field-path="primary.heading"] [contenteditable="true"]'
      )!
      const editor = words.closest("[data-block-field-path]")!.lastElementChild!
      const placeholder = document.createElement("div")
      placeholder.setAttribute("data-block-field-loading", "")
      editor.replaceWith(placeholder)
      await nextFrame()
      expect(document.activeElement).toBe(document.body)
      if (clicksElsewhere) fireEvent.pointerDown(document.body)
      placeholder.replaceWith(editor)
      await wait(0)
      expect(document.activeElement).toBe(clicksElsewhere ? document.body : words)
    }
  )

  it(
    "lets the owner's own scrolling cancel the later scroll",
    blockProfile([]),
    async () => {
      const spy = spyScrolls()
      try {
        const view = render(builder(null, null))
        view.rerender(
          builder(
            block.id,
            { blockId: block.id, nonce: 1 },
            { blockId: block.id, fieldPath: "primary.submitLabel", nonce: 1 }
          )
        )
        const field = view.container.querySelector<HTMLElement>(
          '[data-block-field-path="primary.submitLabel"]'
        )!
        Object.defineProperty(field, "getBoundingClientRect", {
          configurable: true,
          value: () => new DOMRect(0, 2_000, 300, 40),
        })
        await nextFrame()
        fireEvent.wheel(document.body)
        await wait(650)
        expect(spy.scrolls()).toEqual([])
      } finally {
        spy.restore()
      }
    }
  )

  it(
    "still scrolls to a block chosen by navigation, even one a preview click chose before",
    blockProfile([]),
    async () => {
      const spy = spyScrolls()
      try {
        const view = render(builder(null, null))
        const click = { blockId: block.id, nonce: 1 }
        view.rerender(builder(block.id, click))
        expect(spy.scrolls()).toEqual([])
        // The block button in the preview or the keyboard: no click marker.
        view.rerender(builder(other.id, click))
        expect(spy.scrolls()).toEqual([
          ["scrollIntoView", [{ block: "nearest" }]],
        ])
        spy.scrollIntoView.mockClear()
        view.rerender(builder(block.id, click))
        expect(spy.scrolls()).toEqual([
          ["scrollIntoView", [{ block: "nearest" }]],
        ])
        expect(spy.scrollIntoView.mock.instances[0]).toBe(row(view))
      } finally {
        spy.restore()
      }
    }
  )

  it(
    "does not keep a click marker across a cleared selection",
    blockProfile([]),
    async () => {
      const spy = spyScrolls()
      try {
        const view = render(builder(block.id, null))
        spy.scrollIntoView.mockClear()
        // A preview click on the block already selected: no selection change.
        view.rerender(builder(block.id, { blockId: block.id, nonce: 1 }))
        view.rerender(builder(null, { blockId: block.id, nonce: 1 }))
        // Navigation selects the block again, with no new click.
        view.rerender(builder(block.id, { blockId: block.id, nonce: 1 }))
        expect(spy.scrolls()).toEqual([
          ["scrollIntoView", [{ block: "nearest" }]],
        ])
      } finally {
        spy.restore()
      }
    }
  )
})


it("full preview keeps padding selection, block controls, drag and keyboard reorder working", blockProfile([]), async () => {
  // The real canvas/TipTap need browser geometry APIs absent from jsdom.
  const geometry = [
    [Range.prototype, "getClientRects", () => [new DOMRect()]],
    [Range.prototype, "getBoundingClientRect", () => new DOMRect()],
    [HTMLElement.prototype, "scrollIntoView", vi.fn()],
  ] as const
  const descriptors = geometry.map(([prototype, key]) => Object.getOwnPropertyDescriptor(prototype, key))
  geometry.forEach(([prototype, key, value]) => Object.defineProperty(prototype, key, { configurable: true, value }))
  let unmount = () => {}
  try {
    const initial = ["body-one", "body-two"].map((id) => ({
      id, type: articleType, enabled: true,
      primary: { body: JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: id }] }] }) },
    } as Block))
    let latest = initial
    const selected = vi.fn()
    function Parent() {
      const [blocks, setBlocks] = useState(initial)
      const [selectedId, setSelectedId] = useState<string | null>(null)
      function replace(next: Block[]) {
        latest = next
        setBlocks(next)
      }
      function select(id: string | null) {
        selected(id)
        setSelectedId(id)
      }
      return <>
        <PageLivePreviewCanvas
          title="Preview" pageType="page" blocks={blocks} locale="en" defaultLocale="en"
          selectedBlockId={selectedId} onSelectBlock={select} onSelectBlockFallback={select}
          onSelectField={(target) => select(target.blockId)} controlledInlineEnabled
          onInlineEditCommit={(commit) => {
            const next = applyPageField(blocks, "en", commit, 0)
            if (!next) return false
            replace(next)
            return true
          }}
        />
        <BlockBuilder blocks={blocks} currentLocale="en" onChange={replace}
          pickerOpen={false} onPickerOpenChange={vi.fn()}
          selectedBlockId={selectedId} onSelectedBlockIdChange={select}
        />
      </>
    }
    const view = render(<Parent />)
    unmount = view.unmount
    const occurrence = () => view.container.querySelector<HTMLElement>("[data-preview-block-occurrence]")!
    const field = occurrence().querySelector<HTMLElement>('[data-preview-field="primary.body"]')!
    fireEvent.click(field)
    await waitFor(() => expect(field.querySelector("[data-preview-inline-editor]")).not.toBeNull())
    selected.mockClear()
    // The occurrence's blank area, then the preview's block chrome, remain block targets.
    fireEvent.click(occurrence(), { detail: 1 })
    expect(selected).toHaveBeenLastCalledWith("body-one")
    selected.mockClear()
    // Exercise the renderer's actual outer section as well as its occurrence wrapper.
    const padding = occurrence().querySelector("section[aria-labelledby], section")!
    expect(padding).not.toBeNull()
    fireEvent.click(padding, { detail: 1 })
    expect(selected).toHaveBeenLastCalledWith("body-one")
    selected.mockClear()
    fireEvent.click(occurrence().querySelector("[data-preview-block-control]")!)
    expect(selected).toHaveBeenLastCalledWith("body-one")
    expect(occurrence().querySelector("[data-preview-block-control]")).toHaveAttribute("aria-pressed", "true")
    // Native drag and the existing keyboard-activated move button share the builder's reorder path.
    const rows = view.container.querySelectorAll<HTMLElement>('[draggable="true"]')
    fireEvent.dragStart(rows[0])
    fireEvent.dragEnter(rows[1])
    fireEvent.drop(rows[1])
    expect(latest.map((block) => block.id)).toEqual(["body-two", "body-one"])
    const moveDown = view.getAllByRole("button", { name: /Move .* down/ })[0]
    act(() => moveDown.focus())
    pressDisclosureKey(moveDown, "Enter")
    expect(latest.map((block) => block.id)).toEqual(["body-one", "body-two"])
    // This build exposes its block actions as icon buttons, rather than a popup menu.
    fireEvent.click(view.getAllByRole("button", { name: /Disable .*Article/ })[0])
    expect(latest[0].enabled).toBe(false)
    expect(latest[0].primary).toEqual(initial[0].primary)
    expect(view.container.querySelectorAll('[draggable="true"]')).toHaveLength(2)
  } finally {
    unmount()
    geometry.forEach(([prototype, key], index) => {
      const descriptor = descriptors[index]
      if (descriptor) Object.defineProperty(prototype, key, descriptor)
      else Reflect.deleteProperty(prototype, key)
    })
  }
})
