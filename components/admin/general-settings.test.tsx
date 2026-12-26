import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { ConvexError } from "convex/values"
import { NextIntlClientProvider } from "next-intl"
import { toast } from "sonner"
import { beforeEach, describe, expect, test, vi } from "vitest"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"

const mocks = vi.hoisted(() => ({
  updateSettings: vi.fn(),
  setBrandingImage: vi.fn(),
  settings: undefined as unknown,
  aiGate: "off",
}))

vi.mock("convex/react", async () => (await import("@/test-utils/convex-query-experimental")).withQueryExperimental({
  useQuery: (reference: unknown) => {
    const name = getFunctionName(reference as never)
    if (name === "cms/settings:getSettings") return mocks.settings
    if (name === "cms/settings:getBrandingUrls") {
      return { logo: null, favicon: null, og: null }
    }
    if (name === "cms/revalidate:getRevalidationHealth") {
      return { updateState: "ok" }
    }
    throw new Error(`Unexpected query: ${name}`)
  },
  useMutation: (reference: unknown) => {
    const name = getFunctionName(reference as never)
    if (name === "cms/settings:updateSettings") return mocks.updateSettings
    if (name === "cms/settings:setBrandingImage") return mocks.setBrandingImage
    if (name === "cms/languageLifecycle:requeueUndeliveredLifecycleIntents") {
      return vi.fn()
    }
    throw new Error(`Unexpected mutation: ${name}`)
  },
}))
vi.mock("./admin-module-state-provider", () => ({
  useModuleGate: (id: string) => ({ state: id === "ai" ? mocks.aiGate : "off" }),
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("./media-picker", () => ({ MediaPicker: () => null }))
vi.mock("./revalidation-diagnostics", () => ({
  RevalidationDiagnostics: () => null,
}))

import { GeneralSettings } from "./general-settings"

function settingsDoc(overrides: Record<string, unknown> = {}) {
  return {
    siteName: "My site",
    siteUrl: "https://example.com",
    defaultLocale: "en",
    enabledLocales: ["en"],
    ...overrides,
  }
}

/** Radix tabs activate on mouse down. */
function openTab(tab: HTMLElement) {
  fireEvent.mouseDown(tab, { button: 0, ctrlKey: false })
}

function renderGeneral(locale: "en" | "fr" = "en") {
  return render(
    <NextIntlClientProvider
      locale={locale}
      messages={locale === "fr" ? fr : en}
    >
      <GeneralSettings />
    </NextIntlClientProvider>
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.updateSettings.mockResolvedValue(null)
  mocks.aiGate = "off"
})

describe("General settings: pinned Save row", () => {
  test.each(["en", "fr"] as const)(
    "%s keeps one Save beside the heading, shows changes, and saves from there",
    async (locale) => {
      const messages = locale === "fr" ? fr : en
      const copy = messages.settings.general
      mocks.settings = settingsDoc()
      renderGeneral(locale)
      const header = screen.getByRole("heading", { level: 1, name: copy.title })
        .closest("header")!
      expect(within(header).getByText(copy.subtitle)).toBeInTheDocument()
      const save = within(header).getByRole("button", {
        name: messages.settings.common.save,
      })
      expect(screen.getAllByRole("button", {
        name: messages.settings.common.save,
      })).toEqual([save])
      expect(save).toBeDisabled()
      expect(screen.queryByText(messages.editor.page.unsavedChanges))
        .not.toBeInTheDocument()

      fireEvent.change(screen.getByLabelText(copy.social.facebook), {
        target: { value: "https://facebook.com/workshop" },
      })
      expect(save).toBeEnabled()
      expect(within(header).getByText(messages.editor.page.unsavedChanges))
        .toHaveClass("text-amber-700")
      fireEvent.click(save)
      await waitFor(() => expect(mocks.updateSettings).toHaveBeenCalledOnce())
      expect(mocks.updateSettings).toHaveBeenCalledWith(expect.objectContaining({
        socialFacebook: "https://facebook.com/workshop",
      }))
      await waitFor(() => expect(save).toBeDisabled())
      expect(screen.queryByText(messages.editor.page.unsavedChanges))
        .not.toBeInTheDocument()
    }
  )

  test.each([undefined, null])("keeps the heading while settings are %s", (settings) => {
    mocks.settings = settings
    renderGeneral()
    expect(screen.getByRole("heading", { level: 1, name: en.settings.general.title }))
      .toBeInTheDocument()
    expect(screen.queryByRole("button", { name: en.settings.common.save }))
      .not.toBeInTheDocument()
  })
})

describe("General settings: site description per language", () => {
  test("one language keeps a single description field and no tabs", () => {
    mocks.settings = settingsDoc({
      siteDescriptions: { en: "Hello" },
    })
    renderGeneral()
    expect(screen.getByLabelText("Site description")).toHaveValue("Hello")
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument()
  })

  test("a not-yet-moved legacy value shows for the default language", () => {
    mocks.settings = settingsDoc({ siteDescription: "Legacy" })
    renderGeneral()
    expect(screen.getByLabelText("Site description")).toHaveValue("Legacy")
  })

  test("several languages show one tab each, default first, with the site name still one field", async () => {
    mocks.settings = settingsDoc({
      defaultLocale: "fr",
      enabledLocales: ["en", "fr"],
      siteDescriptions: { fr: "Bonjour", en: "Hello" },
    })
    renderGeneral()
    const tabs = screen.getAllByRole("tab")
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      expect.stringContaining("Français"),
      expect.stringContaining("English"),
    ])
    expect(screen.getAllByLabelText("Site name")).toHaveLength(1)
    expect(screen.getByLabelText("Site description in Français")).toHaveValue(
      "Bonjour"
    )

    openTab(tabs[1]!)
    expect(screen.getByLabelText("Site description in English")).toHaveValue(
      "Hello"
    )
  })

  test("a language without a description gets a small amber dot, a written one nothing", () => {
    mocks.settings = settingsDoc({
      enabledLocales: ["en", "fr"],
      siteDescriptions: { en: "Hello" },
    })
    renderGeneral()
    const [english, french] = screen.getAllByRole("tab")
    expect(english!.querySelector("[aria-hidden]")).toBeNull()
    expect(english).toHaveTextContent("Has a description")
    const missing = french!.querySelector("[aria-hidden]")
    expect(missing).toHaveClass("bg-amber-500", "size-2", "rounded-full")
    expect(french).toHaveTextContent("No description yet")
  })

  test("the missing dot has a keyboard-reachable tooltip; a written language has none", async () => {
    mocks.settings = settingsDoc({
      enabledLocales: ["en", "fr"],
      siteDescriptions: { en: "Hello" },
    })
    renderGeneral()
    const [english, french] = screen.getAllByRole("tab")
    // Focus on the tab bubbles to the wrapper that triggers the tooltip.
    act(() => french!.focus())
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Not written yet")
    act(() => french!.blur())
    act(() => english!.focus())
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument()
  })

  test("the selected tab keeps its active state and primary colours even when its tooltip is open", async () => {
    mocks.settings = settingsDoc({
      enabledLocales: ["en", "fr"],
      siteDescriptions: { en: "Hello" },
    })
    renderGeneral()
    const french = screen.getAllByRole("tab")[1]!
    openTab(french)
    act(() => french.focus())
    expect(await screen.findByRole("tooltip")).toBeInTheDocument()
    expect(french).toHaveAttribute("data-state", "active")
    expect(french).toHaveAttribute("aria-selected", "true")
    expect(french).toHaveClass(
      "data-[state=active]:bg-primary",
      "data-[state=active]:text-primary-foreground"
    )
  })

  test("editing a description enables Save; after saving, that tab's amber dot is gone", async () => {
    mocks.settings = settingsDoc({
      enabledLocales: ["en", "fr"],
      siteDescriptions: { en: "Hello" },
    })
    const view = renderGeneral()
    const save = screen.getByRole("button", { name: "Save" })
    expect(save).toBeDisabled()
    openTab(screen.getAllByRole("tab")[1]!)
    fireEvent.change(screen.getByLabelText("Site description in Français"), {
      target: { value: "Bonjour" },
    })
    // Not saved yet: the marker stays.
    expect(
      screen.getAllByRole("tab")[1]!.querySelector("[aria-hidden]")
    ).toHaveClass("bg-amber-500")
    expect(save).toBeEnabled()
    fireEvent.click(save)
    await waitFor(() => expect(mocks.updateSettings).toHaveBeenCalledOnce())
    // The reactive settings query now returns the saved text.
    mocks.settings = settingsDoc({
      enabledLocales: ["en", "fr"],
      siteDescriptions: { en: "Hello", fr: "Bonjour" },
    })
    view.rerender(
      <NextIntlClientProvider locale="en" messages={en}>
        <GeneralSettings />
      </NextIntlClientProvider>
    )
    await waitFor(() =>
      expect(
        screen.getAllByRole("tab")[1]!.querySelector("[aria-hidden]")
      ).toBeNull()
    )
  })

  test("saves only the changed language's text and copies the default text on request", async () => {
    mocks.settings = settingsDoc({
      enabledLocales: ["en", "fr"],
      siteDescriptions: { en: "Hello" },
    })
    renderGeneral()
    openTab(screen.getAllByRole("tab")[1]!)
    fireEvent.click(screen.getByRole("button", { name: "Copy from English" }))
    expect(screen.getByLabelText("Site description in Français")).toHaveValue(
      "Hello"
    )
    fireEvent.change(screen.getByLabelText("Site description in Français"), {
      target: { value: "Bonjour" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(mocks.updateSettings).toHaveBeenCalledOnce())
    expect(mocks.updateSettings.mock.calls).toEqual([
      [{ siteDescriptions: { fr: "Bonjour" } }],
    ])
  })
})

describe("General settings: Brand voice", () => {
  test("shows the Brand voice field while AI is on", () => {
    mocks.aiGate = "on"
    mocks.settings = settingsDoc({ brandVoice: "Warm and direct." })
    renderGeneral()
    expect(screen.getByLabelText("Brand voice")).toHaveValue("Warm and direct.")
  })

  test("hides the Brand voice field while AI is off and does not send it", async () => {
    mocks.aiGate = "off"
    mocks.settings = settingsDoc({ brandVoice: "Warm and direct." })
    renderGeneral()
    expect(screen.queryByLabelText("Brand voice")).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText("Site name"), {
      target: { value: "Renamed site" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(mocks.updateSettings).toHaveBeenCalledOnce())
    expect(mocks.updateSettings.mock.calls).toEqual([
      [{ siteName: "Renamed site" }],
    ])
  })
})

describe("General settings: About your site", () => {
  const words = {
    en: { heading: "What AI knows about your site", label: "About your site", help: en.settings.general.aboutSite.description, voice: en.settings.general.brandVoice.description },
    fr: { heading: "Ce que l’IA sait de votre site", label: "À propos de votre site", help: fr.settings.general.aboutSite.description, voice: fr.settings.general.brandVoice.description },
  } as const

  test.each(["en", "fr"] as const)("%s: the owner writes about the site above the brand voice and saves it", async (locale) => {
    const copy = words[locale]
    mocks.aiGate = "on"
    mocks.settings = settingsDoc({ aboutSite: "Piano lessons." })
    renderGeneral(locale)
    const card = screen.getByRole("heading", { level: 2, name: copy.heading }).closest("section")!
    const field = within(card).getByLabelText(copy.label)
    expect(field).toHaveValue("Piano lessons.")
    expect(field).toHaveAccessibleDescription(copy.help)
    expect(field).toHaveAttribute("maxlength", "2000")
    expect(within(card).getByText("14/2000")).toBeInTheDocument()
    // The sentence about tone stands below Brand voice, no more below the heading.
    const voice = within(card).getByRole("textbox", { name: (locale === "fr" ? fr : en).settings.general.brandVoice.label })
    expect(field.compareDocumentPosition(voice)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(voice.nextElementSibling).toHaveTextContent(copy.voice)

    fireEvent.change(field, { target: { value: "Ten lessons cost 340 €." } })
    fireEvent.click(screen.getByRole("button", { name: (locale === "fr" ? fr : en).settings.common.save }))
    await waitFor(() => expect(mocks.updateSettings).toHaveBeenCalledOnce())
    expect(mocks.updateSettings.mock.calls[0]![0]).toMatchObject({ aboutSite: "Ten lessons cost 340 €." })
  })

  test("while AI is off the field is hidden and a save does not send it", async () => {
    mocks.settings = settingsDoc({ aboutSite: "Piano lessons." })
    renderGeneral()
    expect(screen.queryByLabelText("About your site")).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText("Site name"), { target: { value: "Renamed site" } })
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(mocks.updateSettings).toHaveBeenCalledOnce())
    expect(mocks.updateSettings.mock.calls).toEqual([[{ siteName: "Renamed site" }]])
  })

  test("the address #aboutSite puts the cursor in the field, also when the settings load later", () => {
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    window.location.hash = "#aboutSite"
    try {
      mocks.aiGate = "on"
      mocks.settings = undefined
      const view = renderGeneral()
      mocks.settings = settingsDoc()
      view.rerender(
        <NextIntlClientProvider locale="en" messages={en}><GeneralSettings /></NextIntlClientProvider>
      )
      expect(screen.getByLabelText("About your site")).toHaveFocus()
      expect(scroll).toHaveBeenCalledOnce()
    } finally {
      window.location.hash = ""
    }
  })
})

// Real case (2026-12-25): Settings stood open in two tabs. A save of the older
// tab put the old texts back over what the other tab had saved.
describe("General settings: a save sends only what was changed", () => {
  const saveButton = () => screen.getByRole("button", { name: "Save" })
  /** Another tab saves; the settings query of this one gets it. */
  function storedNow(view: ReturnType<typeof renderGeneral>, stored: Record<string, unknown>) {
    mocks.settings = settingsDoc(stored)
    view.rerender(
      <NextIntlClientProvider locale="en" messages={en}><GeneralSettings /></NextIntlClientProvider>
    )
  }

  test("the phone changed here does not touch the texts that another tab saves meanwhile", async () => {
    mocks.aiGate = "on"
    mocks.settings = settingsDoc({ contactPhone: "555-0100", contactAddress: "1 First Street" })
    const view = renderGeneral()
    fireEvent.change(screen.getByLabelText("Phone"), { target: { value: "555-0199" } })
    storedNow(view, { contactPhone: "555-0100", contactAddress: "22 Second Street", aboutSite: "We bake bread." })
    expect(screen.getByLabelText("About your site")).toHaveValue("We bake bread.")
    expect(screen.getByLabelText("Address")).toHaveValue("22 Second Street")
    expect(screen.getByLabelText("Phone")).toHaveValue("555-0199")
    fireEvent.click(saveButton())
    await waitFor(() => expect(mocks.updateSettings.mock.calls).toEqual([[{ contactPhone: "555-0199" }]]))
  })

  test("a description changed here does not touch the one that another tab saves in another language", async () => {
    const languages = { enabledLocales: ["en", "fr"] }
    mocks.settings = settingsDoc({ ...languages, siteDescriptions: { en: "Hello", fr: "Bonjour" } })
    const view = renderGeneral()
    fireEvent.change(screen.getByLabelText("Site description in English"), { target: { value: "Welcome" } })
    storedNow(view, { ...languages, siteDescriptions: { en: "Hello", fr: "Bienvenue" } })
    fireEvent.click(saveButton())
    await waitFor(() => expect(mocks.updateSettings.mock.calls).toEqual([[{ siteDescriptions: { en: "Welcome" } }]]))
    openTab(screen.getAllByRole("tab")[1]!)
    expect(screen.getByLabelText("Site description in Français")).toHaveValue("Bienvenue")
  })

  test("a change typed and undone leaves nothing to save, and later texts of another tab show", () => {
    mocks.settings = settingsDoc({ contactPhone: "555-0100", siteDescriptions: { en: "Hello" } })
    const view = renderGeneral()
    for (const [label, typed, before] of [["Phone", "555-0199", "555-0100"], ["Site description", "Hello you", "Hello"]] as const) {
      fireEvent.change(screen.getByLabelText(label), { target: { value: typed } })
      expect(saveButton()).toBeEnabled()
      fireEvent.change(screen.getByLabelText(label), { target: { value: before } })
      expect(saveButton()).toBeDisabled()
    }
    storedNow(view, { contactPhone: "555-0177", siteDescriptions: { en: "Welcome" } })
    expect(screen.getByLabelText("Phone")).toHaveValue("555-0177")
    expect(screen.getByLabelText("Site description")).toHaveValue("Welcome")
  })

  // The old text is a change to the one that is being saved.
  test("the old text typed again while a save is running stays as the next change", async () => {
    let answer!: (value: null) => void
    mocks.updateSettings.mockReturnValueOnce(new Promise<null>((resolve) => { answer = resolve }))
    mocks.settings = settingsDoc({ contactPhone: "555-0100" })
    renderGeneral()
    const phone = screen.getByLabelText("Phone")
    fireEvent.change(phone, { target: { value: "555-0199" } })
    fireEvent.click(saveButton())
    fireEvent.change(phone, { target: { value: "555-0100" } })
    await act(async () => {
      mocks.settings = settingsDoc({ contactPhone: "555-0199" })
      answer(null)
    })
    expect(phone).toHaveValue("555-0100")
    fireEvent.click(saveButton())
    await waitFor(() => expect(mocks.updateSettings).toHaveBeenLastCalledWith({ contactPhone: "555-0100" }))
  })
})

const SITE_URL_MESSAGE = {
  en: "Enter only your site's main address, such as https://example.com.",
  fr: "Saisissez seulement l’adresse principale du site, par exemple https://example.com.",
} as const

function generalLabels(locale: "en" | "fr") {
  const messages = locale === "fr" ? fr : en
  return {
    siteName: messages.settings.general.identity.siteName,
    facebook: messages.settings.general.social.facebook,
    siteUrl: messages.settings.general.identity.siteUrl,
    save: messages.settings.common.save,
  }
}

describe("General settings: Site address check", () => {
  test("pasted invalid Site address validates before submit and clears when valid or empty", () => {
    mocks.settings = settingsDoc()
    renderGeneral()
    const field = screen.getByLabelText(generalLabels("en").siteUrl)
    const message = SITE_URL_MESSAGE.en
    const invalid = "https://example.com/about"
    fireEvent.paste(field, {
      clipboardData: { getData: () => invalid },
    })
    // jsdom does not perform the browser's default paste insertion.
    fireEvent.change(field, { target: { value: invalid } })
    expect(screen.getByText(message)).toBeInTheDocument()
    expect(field).toHaveAttribute("aria-invalid", "true")
    expect(mocks.updateSettings).not.toHaveBeenCalled()

    fireEvent.change(field, { target: { value: "https://example.com" } })
    expect(screen.queryByText(message)).not.toBeInTheDocument()
    expect(field).not.toHaveAttribute("aria-invalid", "true")

    fireEvent.change(field, { target: { value: invalid } })
    expect(screen.getByText(message)).toBeInTheDocument()
    fireEvent.change(field, { target: { value: "" } })
    expect(screen.queryByText(message)).not.toBeInTheDocument()
    expect(field).not.toHaveAttribute("aria-invalid", "true")
    expect(mocks.updateSettings).not.toHaveBeenCalled()
  })

  // The url input strips surrounding whitespace, so whitespace-only is covered in the setup wizard and lib/site-address tests.
  test.each([
    ["en", "https:example.com"],
    ["en", "https:/example.com"],
    ["en", "http:example.com"],
    ["en", "https//example.com"],
    ["en", "example.com"],
    ["en", "ftp://example.com"],
    ["en", "https://example.com/about"],
    ["en", "https://example.com?ref=x"],
    ["en", "https://example.com#top"],
    ["en", "https://user:pass@example.com"],
    ["fr", "https://example.com/about"],
    ["fr", "example.com"],
  ] as const)(
    "%s: %s is refused under the field and nothing saves until corrected",
    async (locale, typed) => {
      mocks.settings = settingsDoc()
      renderGeneral(locale)
      const labels = generalLabels(locale)
      const message = SITE_URL_MESSAGE[locale]
      const field = screen.getByLabelText(labels.siteUrl)
      fireEvent.change(field, { target: { value: typed } })
      expect(screen.getByText(message)).toBeInTheDocument()
      fireEvent.click(screen.getByRole("button", { name: labels.save }))
      await act(async () => {})

      expect(mocks.updateSettings).not.toHaveBeenCalled()
      expect(toast.success).not.toHaveBeenCalled()
      const error = screen.getByText(message)
      expect(field.closest(".space-y-2")).toContainElement(error)
      expect(field).toHaveAttribute("aria-invalid", "true")
      expect(field).toHaveFocus()
      expect(field).toHaveAccessibleDescription(
        expect.stringContaining(message)
      )

      fireEvent.change(field, { target: { value: "http://127.0.0.1:3000" } })
      expect(screen.queryByText(message)).not.toBeInTheDocument()
      expect(field).not.toHaveAttribute("aria-invalid", "true")
      fireEvent.click(screen.getByRole("button", { name: labels.save }))
      await waitFor(() => expect(mocks.updateSettings).toHaveBeenCalledOnce())
      expect(mocks.updateSettings.mock.calls[0]![0]).toMatchObject({
        siteUrl: "http://127.0.0.1:3000",
      })
    }
  )

  test("an empty Site address still saves", async () => {
    mocks.settings = settingsDoc()
    renderGeneral()
    fireEvent.change(screen.getByLabelText(generalLabels("en").siteUrl), {
      target: { value: "" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(mocks.updateSettings).toHaveBeenCalledOnce())
    expect(mocks.updateSettings.mock.calls[0]![0]).toMatchObject({ siteUrl: "" })
    expect(screen.queryByText(SITE_URL_MESSAGE.en)).not.toBeInTheDocument()
  })

  test.each(["en", "fr"] as const)(
    "%s: a server refusal of the Site address shows the same field message",
    async (locale) => {
      mocks.settings = settingsDoc()
      mocks.updateSettings.mockRejectedValue(
        new ConvexError({ code: "SITE_URL_INVALID" })
      )
      renderGeneral(locale)
      const labels = generalLabels(locale)
      const message = SITE_URL_MESSAGE[locale]
      const field = screen.getByLabelText(labels.siteUrl)
      fireEvent.change(field, { target: { value: "https://www.example.org" } })
      fireEvent.click(screen.getByRole("button", { name: labels.save }))

      const error = await screen.findByText(message)
      expect(mocks.updateSettings).toHaveBeenCalledOnce()
      expect(toast.success).not.toHaveBeenCalled()
      expect(field.closest(".space-y-2")).toContainElement(error)
      expect(field).toHaveAttribute("aria-invalid", "true")
      expect(field).toHaveFocus()
      expect(field).toHaveAccessibleDescription(
        expect.stringContaining(message)
      )
    }
  )
})

const SITE_NAME_MESSAGE = {
  en: "Site name is required.",
  fr: "Nom du site : ce champ est obligatoire.",
} as const

describe("General settings: Site name check (B905)", () => {
  test.each([
    ["en", "empty", ""],
    ["en", "spaces only", "   "],
    ["fr", "empty", ""],
    ["fr", "spaces only", "   "],
  ] as const)(
    "B905 %s: a name that is %s is refused under the field and nothing saves until corrected",
    async (locale, _case, typed) => {
      mocks.settings = settingsDoc()
      renderGeneral(locale)
      const labels = generalLabels(locale)
      const message = SITE_NAME_MESSAGE[locale]
      const field = screen.getByLabelText(labels.siteName)
      const facebook = screen.getByLabelText(labels.facebook)
      fireEvent.change(facebook, {
        target: { value: "https://facebook.com/workshop" },
      })
      fireEvent.change(field, { target: { value: typed } })
      fireEvent.click(screen.getByRole("button", { name: labels.save }))
      await act(async () => {})

      expect(mocks.updateSettings).not.toHaveBeenCalled()
      expect(toast.success).not.toHaveBeenCalled()
      expect(field.closest(".space-y-2")).toContainElement(
        screen.getByText(message)
      )
      expect(field).toHaveAttribute("aria-invalid", "true")
      expect(field).toHaveFocus()
      expect(field).toHaveAccessibleDescription(message)
      expect(facebook).toHaveValue("https://facebook.com/workshop")

      fireEvent.change(field, { target: { value: "Bakery" } })
      expect(screen.queryByText(message)).not.toBeInTheDocument()
      expect(field).not.toHaveAttribute("aria-invalid", "true")
      fireEvent.click(screen.getByRole("button", { name: labels.save }))
      await waitFor(() => expect(mocks.updateSettings).toHaveBeenCalledOnce())
      expect(mocks.updateSettings.mock.calls[0]![0]).toMatchObject({
        siteName: "Bakery",
        socialFacebook: "https://facebook.com/workshop",
      })
    }
  )

  test("B905: a site whose stored name is already empty saves its new name with another change", async () => {
    mocks.settings = settingsDoc({ siteName: "" })
    renderGeneral()
    const labels = generalLabels("en")
    const field = screen.getByLabelText(labels.siteName)
    fireEvent.change(screen.getByLabelText(labels.facebook), {
      target: { value: "https://facebook.com/workshop" },
    })
    fireEvent.click(screen.getByRole("button", { name: labels.save }))
    await act(async () => {})
    expect(mocks.updateSettings).not.toHaveBeenCalled()
    expect(screen.getByText(SITE_NAME_MESSAGE.en)).toBeInTheDocument()
    expect(field).toHaveFocus()

    fireEvent.change(field, { target: { value: "Bakery" } })
    fireEvent.click(screen.getByRole("button", { name: labels.save }))
    await waitFor(() => expect(mocks.updateSettings).toHaveBeenCalledOnce())
    expect(mocks.updateSettings.mock.calls[0]![0]).toMatchObject({
      siteName: "Bakery",
      socialFacebook: "https://facebook.com/workshop",
    })
    await waitFor(() => expect(toast.success).toHaveBeenCalledOnce())
  })

  test.each([
    { edit: "the emptied Site name", label: "siteName", typed: "", message: true },
    {
      edit: "a space typed after the Site name",
      label: "siteName",
      typed: "Bakery ",
      message: false,
    },
    {
      edit: "another field",
      label: "facebook",
      typed: "https://facebook.com/workshop",
      message: false,
    },
  ] as const)(
    "B905: $edit, changed while a save is running, stays after the answer",
    async ({ label, typed, message }) => {
      let answer!: (value: null) => void
      mocks.updateSettings.mockReturnValue(
        new Promise<null>((resolve) => {
          answer = resolve
        })
      )
      mocks.settings = settingsDoc()
      renderGeneral()
      const labels = generalLabels("en")
      const name = screen.getByLabelText(labels.siteName)
      fireEvent.change(name, { target: { value: "Bakery" } })
      fireEvent.click(screen.getByRole("button", { name: labels.save }))
      expect(mocks.updateSettings).toHaveBeenCalledOnce()

      const edited = screen.getByLabelText(labels[label])
      fireEvent.change(edited, { target: { value: typed } })
      await act(async () => {
        mocks.settings = settingsDoc({ siteName: "Bakery" })
        answer(null)
      })

      expect(toast.success).toHaveBeenCalledOnce()
      expect(edited).toHaveValue(typed)
      expect(name).toHaveValue(label === "siteName" ? typed : "Bakery")
      expect(screen.queryAllByText(SITE_NAME_MESSAGE.en)).toHaveLength(
        message ? 1 : 0
      )
      expect(screen.getByText(en.editor.page.unsavedChanges)).toBeInTheDocument()
      expect(screen.getByRole("button", { name: labels.save })).toBeEnabled()
    }
  )

  /** A save whose answer the test holds back, as a slow connection does. */
  function holdBackSave() {
    let resolve!: (value: null) => void
    let reject!: (error: unknown) => void
    mocks.updateSettings.mockReturnValue(
      new Promise<null>((res, rej) => {
        resolve = res
        reject = rej
      })
    )
    return {
      answer: () => resolve(null),
      fail: (error: unknown) => reject(error),
    }
  }

  /** No "Unsaved changes", Save disabled, and a click on Save sends nothing. */
  function expectNothingLeftToSave() {
    expect(
      screen.queryByText(en.editor.page.unsavedChanges)
    ).not.toBeInTheDocument()
    const save = screen.getByRole("button", { name: en.settings.common.save })
    expect(save).toBeDisabled()
    fireEvent.click(save)
    expect(mocks.updateSettings).toHaveBeenCalledOnce()
  }

  test.each([
    { name: "a new Site name", stored: "My site", typed: "Bakery" },
    {
      name: "a Site name that differs only by outer spaces",
      stored: "Bakery",
      typed: "  Bakery  ",
    },
  ])(
    "B905: $name, saved with nothing more typed, leaves nothing unsaved and shows the stored name",
    async ({ stored, typed }) => {
      const save = holdBackSave()
      mocks.settings = settingsDoc({ siteName: stored })
      renderGeneral()
      const labels = generalLabels("en")
      const name = screen.getByLabelText(labels.siteName)
      fireEvent.change(name, { target: { value: typed } })
      fireEvent.click(screen.getByRole("button", { name: labels.save }))
      expect(mocks.updateSettings.mock.calls[0]![0]).toMatchObject({
        siteName: typed,
      })

      await act(async () => {
        // The server stores the name without outer spaces.
        mocks.settings = settingsDoc({ siteName: "Bakery" })
        save.answer()
      })

      expect(toast.success).toHaveBeenCalledOnce()
      expect(name).toHaveValue("Bakery")
      expectNothingLeftToSave()
    }
  )

  test.each([
    {
      edit: "a letter typed in the Site name and deleted",
      sent: "Bakery",
      during: ["Bakerys", "Bakery"],
    },
    {
      edit: "the Site name emptied and typed again",
      sent: "Bakery",
      during: ["", "Bakery"],
    },
  ])(
    "B905: $edit while a save is running leaves nothing unsaved after the answer",
    async ({ sent, during }) => {
      const save = holdBackSave()
      mocks.settings = settingsDoc()
      renderGeneral()
      const labels = generalLabels("en")
      const name = screen.getByLabelText(labels.siteName)
      fireEvent.change(name, { target: { value: sent } })
      fireEvent.click(screen.getByRole("button", { name: labels.save }))
      expect(mocks.updateSettings).toHaveBeenCalledOnce()

      for (const typed of during) {
        fireEvent.change(name, { target: { value: typed } })
      }
      await act(async () => {
        mocks.settings = settingsDoc({ siteName: "Bakery" })
        save.answer()
      })

      expect(toast.success).toHaveBeenCalledOnce()
      expect(name).toHaveValue("Bakery")
      expect(screen.queryByText(SITE_NAME_MESSAGE.en)).not.toBeInTheDocument()
      expectNothingLeftToSave()
    }
  )

  test.each([
    {
      edit: "typed and undone",
      during: ["Bonjour à tous", "Bonjour"],
      kept: false,
    },
    { edit: "changed", during: ["Bonjour à tous"], kept: true },
  ])(
    "B905: a localized description $edit while a save is running is kept only if it still differs",
    async ({ during, kept }) => {
      const save = holdBackSave()
      mocks.settings = settingsDoc({
        enabledLocales: ["en", "fr"],
        siteDescriptions: { en: "Hello" },
      })
      renderGeneral()
      openTab(screen.getAllByRole("tab")[1]!)
      const french = screen.getByLabelText("Site description in Français")
      fireEvent.change(french, { target: { value: "Bonjour" } })
      fireEvent.click(screen.getByRole("button", { name: "Save" }))
      expect(mocks.updateSettings.mock.calls[0]![0]).toEqual({
        siteDescriptions: { fr: "Bonjour" },
      })

      for (const typed of during) {
        fireEvent.change(french, { target: { value: typed } })
      }
      await act(async () => {
        mocks.settings = settingsDoc({
          enabledLocales: ["en", "fr"],
          siteDescriptions: { en: "Hello", fr: "Bonjour" },
        })
        save.answer()
      })

      expect(toast.success).toHaveBeenCalledOnce()
      expect(french).toHaveValue(during.at(-1))
      if (kept) {
        expect(
          screen.getByText(en.editor.page.unsavedChanges)
        ).toBeInTheDocument()
        expect(screen.getByRole("button", { name: "Save" })).toBeEnabled()
      } else expectNothingLeftToSave()
    }
  )

  test.each([
    { outcome: "fails", error: new Error("The connection dropped.") },
    {
      outcome: "is refused by the server",
      error: new ConvexError({ code: "SITE_NAME_REQUIRED" }),
    },
  ])(
    "B905: a save that $outcome keeps the draft, also after a change typed and undone",
    async ({ error }) => {
      const save = holdBackSave()
      mocks.settings = settingsDoc()
      renderGeneral()
      const labels = generalLabels("en")
      const name = screen.getByLabelText(labels.siteName)
      fireEvent.change(name, { target: { value: "Bakery" } })
      fireEvent.click(screen.getByRole("button", { name: labels.save }))
      expect(mocks.updateSettings).toHaveBeenCalledOnce()

      fireEvent.change(name, { target: { value: "Bakerys" } })
      fireEvent.change(name, { target: { value: "Bakery" } })
      await act(async () => {
        save.fail(error)
      })

      expect(toast.success).not.toHaveBeenCalled()
      expect(name).toHaveValue("Bakery")
      expect(screen.getByText(en.editor.page.unsavedChanges)).toBeInTheDocument()
      expect(screen.getByRole("button", { name: labels.save })).toBeEnabled()
    }
  )

  test.each(["en", "fr"] as const)(
    "B905 %s: a server refusal of the Site name shows the same field message",
    async (locale) => {
      mocks.settings = settingsDoc()
      mocks.updateSettings.mockRejectedValue(
        new ConvexError({ code: "SITE_NAME_REQUIRED" })
      )
      renderGeneral(locale)
      const labels = generalLabels(locale)
      const field = screen.getByLabelText(labels.siteName)
      fireEvent.change(field, { target: { value: "Bakery" } })
      fireEvent.click(screen.getByRole("button", { name: labels.save }))

      const error = await screen.findByText(SITE_NAME_MESSAGE[locale])
      expect(field.closest(".space-y-2")).toContainElement(error)
      expect(field).toHaveFocus()
      expect(field).toHaveValue("Bakery")
      expect(toast.success).not.toHaveBeenCalled()
      expect(toast.error).not.toHaveBeenCalled()
    }
  )
})
