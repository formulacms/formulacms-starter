import { fireEvent, render, screen } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { describe, expect, test, vi } from "vitest"
import en from "@/messages/admin/en.json"
import { LocaleTabs } from "./locale-tabs"
import { useState } from "react"

function renderTabs(enabledLocales: string[], onLocaleChange = vi.fn()) {
  return {
    onLocaleChange,
    ...render(
      <NextIntlClientProvider locale="en" messages={en}>
        <LocaleTabs
          currentLocale="en"
          enabledLocales={enabledLocales}
          availableLocales={["en", "fr"]}
          onLocaleChange={onLocaleChange}
        />
      </NextIntlClientProvider>
    ),
  }
}

describe("LocaleTabs", () => {
  test("arrows wrap and Home/End focus and activate through the click callback", () => {
    const change = vi.fn()
    function ControlledTabs() {
      const [locale, setLocale] = useState("en")
      return <LocaleTabs currentLocale={locale} enabledLocales={["en", "fr", "nl"]} availableLocales={["en"]}
        onLocaleChange={(next) => { change(next); setLocale(next) }} />
    }
    render(<NextIntlClientProvider locale="en" messages={en}><ControlledTabs /></NextIntlClientProvider>)
    const [english, french, dutch] = screen.getAllByRole("tab") as [HTMLButtonElement, HTMLButtonElement, HTMLButtonElement]
    expect(english.tabIndex).toBe(0)
    expect(french.tabIndex).toBe(-1)
    expect(dutch.tabIndex).toBe(-1)
    english.focus()
    for (const [key, next] of [["ArrowRight", french], ["ArrowLeft", english], ["ArrowLeft", dutch], ["ArrowRight", english], ["End", dutch], ["Home", english]] as const) {
      fireEvent.keyDown(document.activeElement!, { key })
      expect(next).toHaveFocus()
      expect(next).toHaveAttribute("aria-selected", "true")
      expect(next.tabIndex).toBe(0)
      expect(screen.getAllByRole("tab").filter((tab) => tab.tabIndex === 0)).toEqual([next])
    }
    expect(change.mock.calls.map(([locale]) => locale)).toEqual(["fr", "en", "nl", "en", "nl", "en"])
    fireEvent.keyDown(english, { key: "ArrowDown" })
    expect(change).toHaveBeenCalledTimes(6)
    expect(english).toHaveFocus()
  })

  test("keyboard requests use click handling without overriding a deferred locale change", () => {
    const { onLocaleChange } = renderTabs(["en", "fr"])
    const [english, french] = screen.getAllByRole("tab")
    english!.focus()
    fireEvent.keyDown(english!, { key: "ArrowRight" })
    expect(french).toHaveFocus()
    expect(onLocaleChange).toHaveBeenCalledExactlyOnceWith("fr")
    expect(english).toHaveAttribute("aria-selected", "true")
    expect(english).toHaveAttribute("tabindex", "0")
    expect(french).toHaveAttribute("aria-selected", "false")
    expect(french).toHaveAttribute("tabindex", "-1")
    fireEvent.click(french!)
    expect(onLocaleChange.mock.calls).toEqual([["fr"], ["fr"]])
  })

  test("skips disabled tabs when wrapping and finding the first or last tab", () => {
    const { onLocaleChange } = renderTabs(["en", "fr", "nl"])
    const [english, french, dutch] = screen.getAllByRole("tab") as [HTMLButtonElement, HTMLButtonElement, HTMLButtonElement]
    // LocaleTabs currently disables all tabs together; exercise the key handler's
    // native disabled filter independently as well.
    french.disabled = true
    english.focus()
    fireEvent.keyDown(english, { key: "ArrowRight" })
    expect(dutch).toHaveFocus()
    fireEvent.keyDown(dutch, { key: "ArrowLeft" })
    expect(english).toHaveFocus()
    english.disabled = true
    fireEvent.keyDown(dutch, { key: "Home" })
    expect(dutch).toHaveFocus()
    expect(onLocaleChange.mock.calls).toEqual([["nl"], ["en"], ["nl"]])
  })

  test("disabled tabs cannot activate with keys or click and leave the tab sequence", () => {
    const change = vi.fn()
    render(<NextIntlClientProvider locale="en" messages={en}>
      <LocaleTabs currentLocale="en" enabledLocales={["en", "fr"]} availableLocales={[]} onLocaleChange={change} disabled />
    </NextIntlClientProvider>)
    for (const tab of screen.getAllByRole("tab")) {
      expect(tab).toBeDisabled()
      expect(tab.tabIndex).toBe(-1)
      fireEvent.keyDown(tab, { key: "ArrowRight" })
      fireEvent.click(tab)
    }
    expect(change).not.toHaveBeenCalled()
  })

  test("stays hidden when the editor has only one language", () => {
    renderTabs(["en"])
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument()
  })

  test("names multilingual editor tabs in plain language", () => {
    const { onLocaleChange } = renderTabs(["en", "fr"])

    expect(
      screen.getByRole("tablist", { name: "Content languages" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("tab", { name: "EN — Edit English" })
    ).toHaveAttribute("aria-selected", "true")
    for (const tab of screen.getAllByRole("tab")) {
      expect(tab.getAttribute("aria-label")).toContain(
        tab.childNodes[0].textContent
      )
    }
    fireEvent.click(screen.getByRole("tab", { name: /Edit Français/ }))
    expect(onLocaleChange).toHaveBeenCalledWith("fr")
  })

  test("shows no visual dot for languages with content, only screen-reader text", () => {
    const { container } = renderTabs(["en", "fr"])

    expect(container.querySelector(".bg-emerald-400")).toBeNull()
    expect(container.querySelector("[aria-hidden]")).toBeNull()
    const french = screen.getByRole("tab", { name: /Edit Français/ })
    expect(french).toHaveTextContent("FR")
    expect(french.querySelector(".sr-only")).toHaveTextContent(
      en.common.localeTabs.hasContent
    )
    expect(screen.getByRole("tab", { name: /Edit English/ })).toHaveClass(
      "bg-emerald-600",
      "text-white"
    )
  })
})
