import { render, screen } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, describe, expect, test, vi } from "vitest"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import { AiAddBlockEntry } from "./ai-add-block-entry"

const mocks = vi.hoisted(() => ({ gate: "on" }))
vi.mock("./admin-module-state-provider", () => ({
  useModuleGate: () => ({ state: mocks.gate }),
}))

function renderEntry(ready: boolean, locale: "en" | "fr" = "en") {
  return render(
    <NextIntlClientProvider locale={locale} messages={locale === "fr" ? fr : en}>
      <AiAddBlockEntry ready={ready} />
    </NextIntlClientProvider>
  )
}

describe("Add block on the Blocks list", () => {
  beforeEach(() => {
    mocks.gate = "on"
  })

  test.each([true, false])("AI off keeps Add block disabled and links to Modules (ready %s)", (ready) => {
    mocks.gate = "off"
    renderEntry(ready)
    expect(screen.getByRole("button", { name: "Add block" })).toBeDisabled()
    expect(screen.getByRole("link", { name: "Turn on AI" })).toHaveAttribute("href", "/admin/settings/modules")
    expect(screen.queryByRole("link", { name: "Add block" })).not.toBeInTheDocument()
    expect(screen.queryByRole("link", { name: "Finish setup" })).not.toBeInTheDocument()
  })

  test("when the Block creator is ready, Add block opens Create block", () => {
    renderEntry(true)
    expect(screen.getByRole("link", { name: "Add block" })).toHaveAttribute(
      "href",
      "/admin/blocks/create"
    )
    expect(screen.queryByRole("button", { name: "Add block" })).toBeNull()
    expect(screen.queryByText("Finish setup")).toBeNull()
  })

  test("when it is not set up, Add block is disabled and Finish setup opens Settings › AI first", () => {
    renderEntry(false)
    const button = screen.getByRole("button", { name: "Add block" })
    expect(button).toBeDisabled()
    expect(screen.queryByRole("link", { name: "Add block" })).toBeNull()
    const finish = screen.getByRole("link", { name: "Finish setup" })
    expect(finish).toHaveAttribute("href", "/admin/settings/ai")
    expect(
      finish.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
  })

  test("shows the French text", () => {
    renderEntry(false, "fr")
    expect(screen.getByRole("button", { name: "Ajouter un bloc" })).toBeDisabled()
    expect(
      screen.getByRole("link", { name: "Terminer la configuration" })
    ).toHaveAttribute("href", "/admin/settings/ai")
  })
})


test.each(["en", "fr"] as const)("silver walk %s: a connected Block creator works while the AI module needs API setup", (locale) => {
  mocks.gate = "needs_setup"
  const words = (locale === "fr" ? fr : en).blocks.catalog
  const view = renderEntry(true, locale)
  expect(screen.getByRole("link", { name: words.addBlock })).toHaveAttribute("href", "/admin/blocks/create")
  expect(screen.queryByText(words.finishSetup)).not.toBeInTheDocument()
  view.unmount()
  renderEntry(false, locale)
  expect(screen.getByRole("button", { name: words.addBlock })).toBeDisabled()
  expect(screen.getByRole("link", { name: words.finishSetup })).toHaveAttribute("href", "/admin/settings/ai")
})
