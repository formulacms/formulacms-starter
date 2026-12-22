vi.mock("./actions", () => ({ captureBlockThumbnail: vi.fn(async () => ({ ok: true, before: {desktop:true,mobile:true}, version:1 })) }))
import { NextIntlClientProvider } from "next-intl"
import englishMessages from "@/messages/admin/en.json"
import { createSampleBlock } from "@/convex/lib/blocks/sample"
import { blockProfile } from "@/test-utils/block-profile"
import { act, fireEvent, render as testingRender, screen, within } from "@testing-library/react"
import { afterEach, beforeEach, expect, test, vi } from "vitest"

import { sampleFields } from "./sim-sample-state"
import { installSimTestBridge } from "./sim-frame-test-support"
import {
  SIM_FRAME_CONNECTED,
  type SimFrameCallbacks,
  type SimFrameWindow,
} from "./sim-frame-bridge"
import type { TargetInfo } from "./block-preview"

vi.mock("./read-renderer-source", () => ({
  readSampleSourceAction: vi.fn(async () => ({ ok: true, sourceHash: "sample-hash" })),
  applySpacingBatchAction: vi.fn(),
  undoSpacingBatchAction: vi.fn(),
}))
import { VisualTweakProvider } from "./visual-tweak-store"
import { BlockTweakInspector } from "./block-tweak-inspector"
import { BuilderSidebar } from "./builder-sidebar"

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
})
afterEach(() => {
  delete (window as SimFrameWindow).__formulacmsSimFrame
})

// Each contract comes from a kept block field: the Contact form heading is a
// title, the Rich text body is full and the Hero eyebrow is plain text. No
// shipped block has a basic field (the Hero description is inline).
const CONTRACT_BLOCK = {
  title: "contact-form",
  full: "rich-text",
  plain: "hero",
} as const

for (const contract of ["title", "full", "plain"] as const)
  test(
  `real inspector nests formatting for the selected ${contract} field`, blockProfile([CONTRACT_BLOCK[contract]]),
  async () => {
    const bridge = installSimTestBridge(window)
    bridge.fields = sampleFields(createSampleBlock(CONTRACT_BLOCK[contract]))
    const field = bridge.fields.find((entry) => entry.contract === contract)!
    expect(field).toBeDefined()
    bridge.editorSessionId = () => "selected-editor"
    let callbacks!: SimFrameCallbacks
    bridge.connect = (_sessionId, next) => {
      callbacks = next
    }
    const format = vi.fn(() => true)
    bridge.format = format
    const target: TargetInfo = {
      loc: "selected-text",
      tag: contract === "title" ? "h3" : "p",
      headingLevel: contract === "title" ? 3 : undefined,
      sourceHash: "a".repeat(64),
      sourceClassTokens: ["text-lead"],
      editable: true,
      templateWide: true,
      label: "Selected text",
      path: field.path,
      text: "Selected text",
      classAnchor: "anchored",
      role: "lead",
      rect: { left: 0, top: 0, width: 100, height: 40 },
      metrics: {
        size: { width: 100, height: 40 },
        padding: { top: "0px", right: "0px", bottom: "0px", left: "0px" },
        margin: { top: "0px", right: "0px", bottom: "0px", left: "0px" },
        gap: "0px",
        fontSize: "18px",
        rootFontSize: "16px",
        lineHeight: "28.8px",
        letterSpacing: "normal",
      },
    }
    render(
      <VisualTweakProvider
        type={CONTRACT_BLOCK[contract]}
        view="desktop"
        typographyTokens={{
          lead: {
            "font-size": "1.125rem",
            "line-height": "1.6",
            "letter-spacing": "inherit",
          },
        }}
      >
        <BuilderSidebar
          type={CONTRACT_BLOCK[contract]}
          outline={[]}
          target={target}
          sourceUrl={null}
          canvasScale={{ scale: 1, effective: "1:1", clipped: false }}
          showSource={false}
          onShowSourceChange={vi.fn()}
          onPreview={vi.fn()}
          onClose={vi.fn()}
        />
      </VisualTweakProvider>
    )
    await act(async () => {
      window.dispatchEvent(
        new CustomEvent(SIM_FRAME_CONNECTED, { detail: bridge })
      )
    })
    expect(callbacks).toBeDefined()
    await act(async () => {
      callbacks.selection?.({
        path: field.path,
        editorSessionId: "selected-editor",
        from: 1,
        to: 1,
        text: {
          block: contract === "title" ? "heading" : "paragraph",
          headingLevel: contract === "title" ? 3 : null,
          marks: [],
          paragraphStyles: contract === "full" ? [{ value: "H2", rank: 2 }] : [],
        },
      })
    })
    const typography = within(
      screen.getByRole("region", { name: "Text" })
    )
    expect(typography.queryByRole("textbox", { name: /site-wide/ })).toBeNull()
    if (contract === "plain") {
      expect(
        typography.queryByRole("region", { name: "Character style" })
      ).toBeNull()
      expect(
        typography.queryByRole("region", { name: "Paragraph style" })
      ).toBeNull()
      expect(typography.queryByLabelText(/Current text block/)).toBeNull()
      return
    }
    const character = within(
      typography.getByRole("region", { name: "Character style" })
    )
    fireEvent.click(character.getByRole("button", { name: "Strong" }))
    expect(format).toHaveBeenCalledWith("bold")
    if (contract === "full") {
      const paragraph = within(
        typography.getByRole("region", { name: "Paragraph style" })
      )
      const style = paragraph.getByRole("combobox", { name: "Paragraph style" })
      expect(style).toHaveTextContent("Paragraph")
      expect(paragraph.getByRole("radio", { name: "Bullets" })).toBeVisible()
      expect(paragraph.getByRole("radio", { name: "Numbering" })).toBeVisible()
      HTMLElement.prototype.scrollIntoView ??= vi.fn()
      fireEvent.keyDown(style, { key: "ArrowDown" })
      fireEvent.click(screen.getByRole("option", { name: "H2" }))
      expect(format).toHaveBeenCalledWith("heading")
    } else {
      expect(within(screen.getByRole("complementary", { name: "Block builder sidebar" })).getByText("H3", { exact: true })).toBeVisible()
      expect(
        typography.queryByRole("region", { name: "Paragraph style" })
      ).toBeNull()
    }
  }
)

function render(ui: Parameters<typeof testingRender>[0]) {
  return testingRender(ui, {
    wrapper: ({ children }) => (
      <NextIntlClientProvider locale="en" messages={englishMessages}>
        {children}
      </NextIntlClientProvider>
    ),
  })
}

test.each([
  ["hero", "Page heading", "page.heading"],
  ["hero", "Description", "primary.description"],
  ["rich-text", "Section title", "primary.title"],
])("%s %s offers no site-wide typography controls", (type, label, path) => {
  const target: TargetInfo = {
    loc: path, path, label, tag: "h2", text: label,
    sourceHash: "a".repeat(64), sourceClassTokens: ["text-lead"],
    editable: true, templateWide: true, classAnchor: "anchored", role: "lead",
    rect: { left: 0, top: 0, width: 100, height: 40 },
    metrics: {
      size: { width: 100, height: 40 },
      padding: { top: "0px", right: "0px", bottom: "0px", left: "0px" },
      margin: { top: "0px", right: "0px", bottom: "0px", left: "0px" },
      gap: "0px", fontSize: "18px", rootFontSize: "16px",
      lineHeight: "28.8px", letterSpacing: "normal",
    },
  }
  render(
    <VisualTweakProvider type={type} view="desktop">
      <BlockTweakInspector target={target} onPreview={vi.fn()} onClose={vi.fn()} />
    </VisualTweakProvider>
  )
  expect(screen.queryByRole("textbox", { name: /site-wide/i })).toBeNull()
  expect(screen.queryByRole("button", { name: /(?:size|line height|letter spacing)/i })).toBeNull()
})
