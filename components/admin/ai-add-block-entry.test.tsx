import { render, screen } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { describe, expect, test, vi } from "vitest"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import { AiAddBlockEntry } from "./ai-add-block-entry"

const mocks = vi.hoisted(() => ({ gate: "on" }))
vi.mock("./admin-module-state-provider", () => ({
  useModuleGate: () => ({ state: mocks.gate }),
}))

function renderEntry(locale: "en" | "fr" = "en") {
  return render(
    <NextIntlClientProvider locale={locale} messages={locale === "fr" ? fr : en}>
      <AiAddBlockEntry />
    </NextIntlClientProvider>
  )
}

describe("Add block on the Blocks list", () => {
  test.each([
    ["AI off", "off", "en"],
    ["AI off", "off", "fr"],
    ["AI on without key", "needs_setup", "en"],
    ["AI on and ready", "on", "en"],
  ] as const)("%s (%s, %s) opens Create block", (_, gate, locale) => {
    mocks.gate = gate
    renderEntry(locale)
    const name = locale === "fr" ? "Ajouter un bloc" : "Add block"
    expect(screen.getByRole("link", { name })).toHaveAttribute("href", "/admin/blocks/create")
    expect(screen.getAllByRole("link")).toHaveLength(1)
    expect(screen.queryByRole("button")).toBeNull()
  })

  test.each(["loading", "error"])("renders nothing during %s", (gate) => {
    mocks.gate = gate
    expect(renderEntry().container).toBeEmptyDOMElement()
  })
})
