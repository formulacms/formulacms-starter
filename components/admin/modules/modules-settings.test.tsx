import { adminDateTimeFormats } from "@/lib/i18n/time-preferences"
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(window.location.search) }))
import { ConvexError } from "convex/values"
const moduleTestState = vi.hoisted(() => ({ redirects: "on", multilingual: "on", failed: false }))
vi.mock("../admin-module-state-provider", () => ({ useModuleGate: (id: string) => ({ state: moduleTestState[id as "redirects" | "multilingual"] }), useModuleStateFailure: () => moduleTestState.failed }))
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { getFunctionName, type FunctionReturnType } from "convex/server"
import type { api } from "@/convex/_generated/api"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import { MODULE_CATALOG } from "@/lib/modules/catalog"
import { ModulesSettings } from "./modules-settings"

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<T>((accept, decline) => {
    resolve = accept
    reject = decline
  })
  return { promise, resolve, reject }
}

const mocks = vi.hoisted(() => ({
  useQuery: vi.fn(),
  commit: vi.fn(),
  requeue: vi.fn(),
  lifecycleStatus: {
    updating: false,
    notDelivered: false,
    failing: false,
    localUnreachable: false,
    oldestUndelivered: null,
    operation: null,
  },
  success: vi.fn(),
  error: vi.fn(),
}))

vi.mock("convex/react", () => ({
  useQuery: (
    reference: Parameters<typeof getFunctionName>[0],
    args: unknown
  ) =>
    getFunctionName(reference) ===
    "cms/languageLifecycle:getLanguageLifecycleStatus"
      ? mocks.lifecycleStatus
      : mocks.useQuery(reference, args),
  useMutation: (reference: Parameters<typeof getFunctionName>[0]) => {
    const name = getFunctionName(reference)
    return name === "cms/languageLifecycle:requeueUndeliveredLifecycleIntents"
      ? mocks.requeue
      : mocks.commit
  },
}))

vi.mock("sonner", () => ({
  toast: { success: mocks.success, error: mocks.error },
}))

type ModulePreview = FunctionReturnType<typeof api.cms.modules.preview>
type ModuleCommit = FunctionReturnType<typeof api.cms.modules.commit>

function state(
  moduleId: string,
  enabled: boolean,
  effective = enabled,
  readiness: "ready" | "needs_setup" = "ready",
  setup: "not_required" | "required" = "not_required"
): ModulePreview["readiness"][number] {
  return {
    moduleId,
    available: true,
    enabled,
    effective,
    readiness,
    setup,
  }
}

function preview({
  changes = [],
  blockers = [],
  consequences = [],
  configurationVersion = 0,
  redirectsEnabled = false,
  emailReadiness = "ready" as const,
  emailSetup = "not_required" as const,
  multilingualEnabled = false,
}: {
  changes?: ModulePreview["changes"]
  blockers?: ModulePreview["blockers"]
  consequences?: ModulePreview["consequences"]
  configurationVersion?: number
  redirectsEnabled?: boolean
  emailReadiness?: "ready" | "needs_setup"
  emailSetup?: "not_required" | "required"
  multilingualEnabled?: boolean
}): ModulePreview {
  return {
    multilingualCommandTokens: null,
    configurationVersion,
    changes,
    blockers,
    consequences,
    requiredDependencies: redirectsEnabled
      ? ["owner-access", "publication", "system"]
      : [],
    readiness: MODULE_CATALOG.map((module) =>
      state(
        module.id,
        module.required ||
          (module.id === "redirects" && redirectsEnabled) ||
          (module.id === "multilingual" && multilingualEnabled),
        undefined,
        module.id === "email" ? emailReadiness : "ready",
        module.id === "email" ? emailSetup : "not_required"
      )
    ),
  }
}

function renderSettings(locale: "en" | "fr" = "en") {
  return render(
    <NextIntlClientProvider timeZone="America/Toronto" formats={adminDateTimeFormats({ clock: "h23", dateStyle: "medium" })}
      locale={locale}
      messages={locale === "en" ? en : fr}
    >
      <ModulesSettings />
    </NextIntlClientProvider>
  )
}

test.each(["en", "fr"] as const)("Form/Inbox rows show the shipped warning line (%s)", (locale) => {
  renderSettings(locale)
  const warning = locale === "en" ? "May change before version 1.0." : "Peut changer avant la version 1.0."
  for (const id of ["form", "inbox"]) {
    const line = within(screen.getByTestId(`module-${id}`)).getByText(warning)
    expect(line).toHaveClass("text-sm", "text-muted-foreground")
  }
  expect(screen.getAllByText(warning)).toHaveLength(2)
})

beforeEach(() => {
  vi.clearAllMocks()
  moduleTestState.redirects = "on"
  moduleTestState.multilingual = "on"
  moduleTestState.failed = false
  mocks.lifecycleStatus.updating = false
  mocks.lifecycleStatus.notDelivered = false
  mocks.useQuery.mockImplementation((_reference, args) => {
    if (args === "skip") return undefined
    if (args.changes.length > 0) {
      return preview({
        redirectsEnabled: args.changes[0].enabled,
        changes: [
          {
            moduleId: "redirects",
            fromEnabled: false,
            toEnabled: args.changes[0].enabled,
          },
        ],
      })
    }
    return preview({})
  })
  mocks.commit.mockResolvedValue({ ...preview({}), committed: true })
  mocks.requeue.mockResolvedValue({ requeued: 0, moreRemain: false })
})

describe("ModulesSettings", () => {
  test("shows no delivery notice; that status lives in Settings > General", () => {
    mocks.lifecycleStatus.notDelivered = true
    mocks.lifecycleStatus.updating = true
    renderSettings()

    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    expect(
      screen.queryByText("Some public-site updates were not delivered")
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Push updates now" })
    ).not.toBeInTheDocument()
    expect(mocks.requeue).not.toHaveBeenCalled()
  })

  test("groups the catalog: optional modules first, then Always on, collapsed", () => {
    renderSettings()

    expect(screen.getByRole("heading", { name: "Modules" })).toBeInTheDocument()
    const optional = MODULE_CATALOG.filter((entry) => !entry.required)
    const alwaysOn = MODULE_CATALOG.filter((entry) => entry.required)
    const optionalCard = screen.getByTestId("optional-modules")
    expect(optionalCard).toHaveTextContent("Optional modules")
    expect(within(optionalCard).getAllByRole("checkbox")).toHaveLength(optional.length)
    for (const entry of optional)
      expect(within(optionalCard).getByTestId(`module-${entry.id}`)).toBeInTheDocument()
    expect(screen.getAllByRole("checkbox")).toHaveLength(optional.length)
    expect(screen.queryByText(/Needs/)).not.toBeInTheDocument()
    expect(screen.queryByText("Required")).not.toBeInTheDocument()
    expect(screen.queryByRole("heading", { name: "Changes to review" })).not.toBeInTheDocument()

    const group = screen.getByTestId("always-on")
    expect(group).toHaveTextContent(`Always on (${alwaysOn.length})`)
    expect(group).toHaveTextContent("Needed by every site, so they cannot be turned off.")
    expect(screen.queryByTestId("always-on-list")).not.toBeInTheDocument()

    fireEvent.click(within(group).getByRole("button", { name: "Show" }))
    const list = screen.getByTestId("always-on-list")
    expect(within(list).getAllByRole("listitem")).toHaveLength(alwaysOn.length)
    expect(screen.getByTestId("module-language")).toHaveTextContent(
      "Language: Every page and address has a language, so language support stays on."
    )
    fireEvent.click(within(group).getByRole("button", { name: "Hide" }))
    expect(screen.queryByTestId("always-on-list")).not.toBeInTheDocument()
  })

  test("required modules have no switch; optional modules keep theirs", () => {
    renderSettings()

    expect(
      screen.queryByRole("checkbox", { name: "Turn System on or off" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("checkbox", { name: "Turn Email on or off" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("checkbox", { name: "Turn Redirects on or off" })
    ).not.toBeDisabled()
  })

  test("previews an optional toggle and commits only the exact reviewed changes", async () => {
    renderSettings()

    fireEvent.click(
      screen.getByRole("checkbox", { name: "Turn Redirects on or off" })
    )

    expect(await screen.findByTestId("module-changes")).toHaveTextContent(
      /Redirects.*Disabled.*Enabled/
    )
    fireEvent.click(
      screen.getByRole("button", { name: "Apply reviewed changes" })
    )

    await waitFor(() => {
      expect(mocks.commit).toHaveBeenCalledWith({
        expectedConfigurationVersion: 0,
        multilingualCommandTokens: null,
        changes: [{ moduleId: "redirects", enabled: true }],
      })
    })
    expect(screen.getByTestId("apply-title")).toHaveTextContent("Turning on Redirects")
    expect(mocks.success).not.toHaveBeenCalled()
  })

  describe("turning Multilingual off", () => {
    const toggleName = "Turn Multilingual on or off"

    function previewWithBlocker(locales: string[]) {
      mocks.useQuery.mockImplementation((_reference, args) => {
        if (args === "skip") return undefined
        if (args.changes.length === 0) {
          return preview({ multilingualEnabled: true, configurationVersion: 7 })
        }
        return { ...preview({
          configurationVersion: 7,
          multilingualEnabled: !args.changes.some(
            (change: { moduleId: string; enabled: boolean }) =>
              change.moduleId === "multilingual" && !change.enabled
          ),
          redirectsEnabled: args.changes.some(
            (change: { moduleId: string; enabled: boolean }) =>
              change.moduleId === "redirects" && change.enabled
          ),
          changes: args.changes.map(
            (change: { moduleId: string; enabled: boolean }) => ({
              moduleId: change.moduleId,
              fromEnabled: !change.enabled,
              toEnabled: change.enabled,
            })
          ),
          blockers: locales.length === 1 ? [] : [{ code: "MULTILINGUAL_AUTHORITY_ACTIVE", moduleId: "multilingual", locales }],
        }), multilingualCommandTokens: { settingsUpdatedAt: 1, authorityVersion: 4, moduleConfigurationVersion: 7 } }
      })
    }

    test("the review shows no internal version number", async () => {
      previewWithBlocker(["en"])
      renderSettings()

      fireEvent.click(screen.getByRole("checkbox", { name: toggleName }))
      await screen.findByTestId("module-changes")

      // The internal configuration version is never shown to the owner.
      expect(screen.queryByText(/Configuration version/)).not.toBeInTheDocument()
      expect(screen.queryByText(/Configuration version.*7/)).not.toBeInTheDocument()
    })

    test("one language and mixed changes use ONE atomic commit with the preview token", async () => {
      previewWithBlocker(["en"])
      renderSettings()
      fireEvent.click(screen.getByRole("checkbox", { name: toggleName }))
      fireEvent.click(screen.getByRole("checkbox", { name: "Turn Redirects on or off" }))
      fireEvent.click(screen.getByRole("button", { name: en.settings.modules.save }))
      await waitFor(() => expect(mocks.commit).toHaveBeenCalledExactlyOnceWith({
        expectedConfigurationVersion: 7,
        changes: [{ moduleId: "redirects", enabled: true }, { moduleId: "multilingual", enabled: false }],
        multilingualCommandTokens: { settingsUpdatedAt: 1, authorityVersion: 4, moduleConfigurationVersion: 7 },
      }))
      expect(screen.getByTestId("apply-title")).toHaveTextContent("Applying 2 changes")
      expect(mocks.success).not.toHaveBeenCalled()
    })
    test.each(["en", "fr"] as const)("refused mixed Apply resets every draft to saved (%s)", async (locale) => {
      previewWithBlocker(["en"])
      mocks.commit.mockRejectedValue(new ConvexError("CMS_MODULE_TRANSITION_BLOCKED"))
      renderSettings(locale)
      const message = locale === "en" ? en : fr
      const multiName = locale === "en" ? toggleName : "Activer ou désactiver Multilingue"
      fireEvent.click(screen.getByRole("checkbox", { name: multiName }))
      fireEvent.click(screen.getByRole("button", { name: message.settings.modules.save }))
      const panel = screen.getByTestId("apply-progress")
      await waitFor(() => expect(panel).toHaveAttribute("data-status", "failed"), { timeout: 15_000 })
      expect(within(panel).getByTestId("apply-step")).toHaveTextContent(message.settings.modules.commitFailed)
      expect(within(panel).getByRole("button", { name: message.settings.modules.progress.close })).toBeInTheDocument()
      expect(mocks.error).not.toHaveBeenCalled()
      expect(screen.getByRole("checkbox", { name: multiName })).toBeChecked()
      expect(screen.queryByTestId("module-changes")).not.toBeInTheDocument()
    })

    test("two or more languages keep the blocker, disable Apply and call nothing", async () => {
      previewWithBlocker(["en", "fr"])
      renderSettings()

      fireEvent.click(screen.getByRole("checkbox", { name: toggleName }))

      expect(await screen.findByRole("alert")).toHaveTextContent(
        en.settings.modules.multilingualActiveBlocker
      )
      expect(
        screen.getByRole("button", { name: "Apply reviewed changes" })
      ).toBeDisabled()
      expect(mocks.commit).not.toHaveBeenCalled()
    })
  })

  test("keeps a module commit pending and recovers when a newer configuration wins", async () => {
    let configurationVersion = 0
    mocks.useQuery.mockImplementation((_reference, args) => {
      if (args === "skip") return undefined
      if (args.changes.length > 0) {
        return preview({
          configurationVersion,
          redirectsEnabled: args.changes[0].enabled,
          changes: [
            {
              moduleId: "redirects",
              fromEnabled: false,
              toEnabled: args.changes[0].enabled,
            },
          ],
        })
      }
      return preview({ configurationVersion })
    })
    const commit = deferred<ModuleCommit>()
    mocks.commit.mockReturnValue(commit.promise)
    const view = renderSettings()

    fireEvent.click(
      screen.getByRole("checkbox", { name: "Turn Redirects on or off" })
    )
    fireEvent.click(
      screen.getByRole("button", { name: "Apply reviewed changes" })
    )
    expect(mocks.commit).toHaveBeenCalledWith({
      expectedConfigurationVersion: 0,
      multilingualCommandTokens: null,
      changes: [{ moduleId: "redirects", enabled: true }],
    })
    expect(
      screen.getByRole("button", { name: "Applying changes…" })
    ).toBeDisabled()
    expect(
      screen.getByRole("checkbox", { name: "Turn Redirects on or off" })
    ).toBeDisabled()
    expect(mocks.success).not.toHaveBeenCalled()

    configurationVersion = 1
    view.rerender(
      <NextIntlClientProvider timeZone="America/Toronto" formats={adminDateTimeFormats({ clock: "h23", dateStyle: "medium" })} locale="en" messages={en}>
        <ModulesSettings />
      </NextIntlClientProvider>
    )
    expect(screen.getByRole("alert")).toHaveTextContent(
      "This configuration changed while you were reviewing it. Review the changes again before applying them."
    )
    expect(
      screen.getByRole("button", { name: "Applying changes…" })
    ).toBeDisabled()

    await act(async () => {
      commit.reject(new ConvexError("CMS_MODULE_CONFIGURATION_STALE"))
      await commit.promise.catch(() => undefined)
    })

    expect(mocks.commit).toHaveBeenCalledOnce()
    expect(mocks.success).not.toHaveBeenCalled()
    expect(mocks.error).not.toHaveBeenCalled()
    expect(screen.queryByTestId("apply-progress")).not.toBeInTheDocument()
    expect(screen.getByRole("alert")).toHaveTextContent(
      "This configuration changed while you were reviewing it. Review the changes again before applying them."
    )
    expect(screen.getByTestId("module-changes")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Review current configuration" })
    ).toBeEnabled()
    fireEvent.click(
      screen.getByRole("button", { name: "Review current configuration" })
    )
    expect(screen.queryByTestId("module-changes")).not.toBeInTheDocument()
    expect(mocks.commit).toHaveBeenCalledOnce()
  })

  test("shows plain French names and summaries for the modules", () => {
    renderSettings("fr")

    expect(screen.getByTestId("module-redirects")).toHaveTextContent(
      "Dirigez les visiteurs des anciennes adresses vers les nouvelles."
    )
    expect(
      screen.getByRole("checkbox", {
        name: "Activer ou désactiver Redirections",
      })
    ).toBeInTheDocument()
    expect(screen.getByTestId("always-on")).toHaveTextContent("Toujours actifs (7)")
    fireEvent.click(screen.getByRole("button", { name: "Afficher" }))
    expect(screen.getByTestId("module-content-model")).toHaveTextContent(
      "Types de contenu"
    )
  })

  test.each([
    {
      locale: "en" as const,
      text: "Publish your site in more than one language.",
      toggle: "Turn Multilingual on or off",
    },
    {
      locale: "fr" as const,
      text: "Publiez votre site dans plusieurs langues.",
      toggle: "Activer ou désactiver Multilingue",
    },
  ])(
    "Multilingual has the same switch as other optional modules and no Languages link ($locale)",
    ({ locale, text, toggle }) => {
      mocks.useQuery.mockImplementation((_reference, args) => {
        if (args === "skip") return undefined
        return preview({ multilingualEnabled: true })
      })
      const view = renderSettings(locale)

      const row = screen.getByTestId("module-multilingual")
      expect(row).toHaveTextContent(text)
      expect(within(row).getByRole("checkbox", { name: toggle })).toBeChecked()
      expect(within(row).queryByRole("link")).not.toBeInTheDocument()
      view.unmount()

      mocks.useQuery.mockImplementation((_reference, args) => {
        if (args === "skip") return undefined
        return preview({ multilingualEnabled: false })
      })
      renderSettings(locale)
      const off = screen.getByTestId("module-multilingual")
      expect(within(off).getByRole("checkbox", { name: toggle })).not.toBeChecked()
      expect(within(off).queryByRole("link")).not.toBeInTheDocument()
    }
  )

  test("gives direct actions when a Multilingual blocker comes back with a reviewed change", () => {
    mocks.useQuery.mockImplementation((_reference, args) => {
      if (args === "skip") return undefined
      if (args.changes.length > 0) {
        return preview({
          blockers: [
            {
              code: "MULTILINGUAL_AUTHORITY_ACTIVE",
              moduleId: "multilingual",
              locales: ["en", "fr"],
            },
          ],
        })
      }
      return preview({ multilingualEnabled: true })
    })
    renderSettings()
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Turn Redirects on or off" })
    )

    const alert = screen.getByRole("alert")
    expect(alert).toHaveTextContent(
      "Multilingual cannot be turned off while more than one language is active"
    )
    expect(
      within(alert).getByRole("link", { name: "Manage English" })
    ).toHaveAttribute("href", "/admin/settings/languages")
    expect(
      within(alert).getByRole("link", { name: "Manage Français" })
    ).toHaveAttribute("href", "/admin/settings/languages")
    expect(
      within(alert).getByRole("link", { name: "Use one language" })
    ).toHaveAttribute("href", "/admin/settings/languages")
    expect(
      screen.getByRole("button", { name: "Apply reviewed changes" })
    ).toBeDisabled()
  })

  test("does not commit a review made stale by a newer backend configuration", () => {
    let configurationVersion = 0
    mocks.useQuery.mockImplementation((_reference, args) => {
      if (args === "skip") return undefined
      if (args.changes.length > 0) {
        return preview({
          configurationVersion,
          redirectsEnabled: args.changes[0].enabled,
          changes: [
            {
              moduleId: "redirects",
              fromEnabled: false,
              toEnabled: args.changes[0].enabled,
            },
          ],
        })
      }
      return preview({ configurationVersion })
    })
    renderSettings()

    configurationVersion = 1
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Turn Redirects on or off" })
    )

    expect(screen.getByRole("alert")).toHaveTextContent(
      "This configuration changed while you were reviewing it. Review the changes again before applying them."
    )
    expect(
      screen.getByRole("button", { name: "Apply reviewed changes" })
    ).toBeDisabled()
    expect(mocks.commit).not.toHaveBeenCalled()
  })

  test("blocks a newer candidate preview even before the baseline subscription catches up", () => {
    mocks.useQuery.mockImplementation((_reference, args) => {
      if (args === "skip") return undefined
      if (args.changes.length > 0) {
        return preview({
          configurationVersion: 1,
          redirectsEnabled: args.changes[0].enabled,
          changes: [
            {
              moduleId: "redirects",
              fromEnabled: false,
              toEnabled: args.changes[0].enabled,
            },
          ],
        })
      }
      return preview({ configurationVersion: 0 })
    })
    renderSettings()

    fireEvent.click(
      screen.getByRole("checkbox", { name: "Turn Redirects on or off" })
    )

    expect(screen.getByRole("alert")).toHaveTextContent(
      "This configuration changed while you were reviewing it. Review the changes again before applying them."
    )
    expect(
      screen.getByRole("button", { name: "Apply reviewed changes" })
    ).toBeDisabled()
    expect(mocks.commit).not.toHaveBeenCalled()
  })

  test("keeps a loading state while the owner preview is unavailable", () => {
    mocks.useQuery.mockReturnValue(undefined)
    renderSettings()

    expect(
      screen.getByText("Loading module configuration…")
    ).toBeInTheDocument()
  })

  test("shows a recoverable error when the owner preview query fails", () => {
    mocks.useQuery.mockImplementation(() => {
      throw new Error("preview unavailable")
    })
    renderSettings()

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Module configuration could not be loaded. Refresh and try again."
    )
  })

  test.each(["en", "fr"] as const)("shows active lifecycle blockers in %s", (locale) => {
    const blockers: ModulePreview["blockers"] = [
      { code: "DEPENDENCY_NOT_LISTED", moduleId: "redirects", relatedModuleId: "publication" },
      { code: "REQUIRED_MODULE", moduleId: "publication", relatedModuleId: "publication" },
      { code: "MULTILINGUAL_AUTHORITY_ACTIVE", moduleId: "multilingual", locales: ["en", "fr"] },
      { code: "LANGUAGE_OPERATION_OPEN", moduleId: "multilingual", kind: "default_migration" },
      { code: "LANGUAGE_STATE_INVALID", moduleId: "multilingual" },
    ]
    mocks.useQuery.mockImplementation((_reference, args) => args === "skip" ? undefined : preview({ blockers: args.changes.length ? blockers : [] }))
    renderSettings(locale)
    fireEvent.click(screen.getByRole("checkbox", { name: locale === "en" ? "Turn Redirects on or off" : "Activer ou désactiver Redirections" }))
    const alert = screen.getByRole("alert")
    const messages = (locale === "en" ? en : fr).settings.modules
    expect(alert).toHaveTextContent(locale === "en" ? "Turn on Publication before turning on Redirects." : "Activez Publication avant d’activer Redirections.")
    expect(alert).toHaveTextContent(locale === "en" ? "Publication is needed for the site and cannot be turned off." : "Publication est nécessaire au site et ne peut pas être désactivé.")
    expect(within(alert).getAllByRole("link").every((link) => link.getAttribute("href") === "/admin/settings/languages")).toBe(true)
    expect(within(alert).getByRole("link", { name: messages.manageLanguage.replace("{language}", "English") })).toBeInTheDocument()
    expect(within(alert).getByRole("link", { name: messages.manageLanguage.replace("{language}", "Français") })).toBeInTheDocument()
    expect(within(alert).getByRole("link", { name: messages.returnToOneLanguage })).toBeInTheDocument()
    expect(alert).toHaveTextContent(messages.multilingualActiveBlocker)
    expect(alert).toHaveTextContent(messages.languageOperationBlocker)
    expect(alert).toHaveTextContent(messages.languageStateInvalid)
    expect(screen.getByRole("button", { name: messages.save })).toBeDisabled()
  })

  const invalidBlockers = [
    {
      code: "FUTURE_BLOCKER",
      moduleId: "publication",
      relatedModuleId: "redirects",
    },
    { code: "DEPENDENCY_NOT_LISTED", moduleId: "redirects" },
    { code: "REQUIRED_MODULE", moduleId: "publication" },
    {
      code: "MULTILINGUAL_AUTHORITY_ACTIVE",
      moduleId: "multilingual",
      locales: null,
    },
    {
      code: "MULTILINGUAL_AUTHORITY_ACTIVE",
      moduleId: "multilingual",
      locales: [42],
    },
    {
      code: "LANGUAGE_OPERATION_OPEN",
      moduleId: "multilingual",
      kind: "future_operation",
    },
    { code: "LANGUAGE_STATE_INVALID", moduleId: "redirects" },

  ]
  test.each(
    invalidBlockers.flatMap((blocker, index) =>
      (["en", "fr"] as const).flatMap((locale) =>
        (["current", "pending"] as const).map((surface) => ({
          blocker,
          index,
          locale,
          surface,
        }))
      )
    )
  )(
    "contains invalid blocker $index on the $surface preview in $locale",
    ({ blocker, locale, surface }) => {
      const consoleError = vi
        .spyOn(console, "error")
        .mockImplementation(() => {})
      try {
        mocks.useQuery.mockImplementation((_reference, args) => {
          if (args === "skip") return undefined
          // Invalid wire fixtures deliberately bypass the typed happy-path builder.
          const invalid = surface === "current" || args.changes.length > 0
          return { ...preview({}), blockers: invalid ? [blocker] : [] }
        })
        renderSettings(locale)
        if (surface === "pending") {
          fireEvent.click(
            screen.getByRole("checkbox", {
              name:
                locale === "en"
                  ? "Turn Redirects on or off"
                  : "Activer ou désactiver Redirections",
            })
          )
        }
        const messages = (locale === "en" ? en : fr).settings.modules
        expect(screen.getByRole("alert")).toHaveTextContent(messages.error)
        expect(
          screen.queryByRole("button", { name: messages.save })
        ).not.toBeInTheDocument()
        expect(screen.queryByTestId("module-changes")).not.toBeInTheDocument()
        expect(mocks.commit).not.toHaveBeenCalled()
        expect(mocks.success).not.toHaveBeenCalled()
      } finally {
        consoleError.mockRestore()
      }
    }
  )

  test("sends a normalized no-op review and leaves no review card or idle reason line", async () => {
    mocks.useQuery.mockImplementation((_reference, args) =>
      args === "skip" ? undefined : preview({ configurationVersion: 7 })
    )
    mocks.commit.mockResolvedValue({
      ...preview({ configurationVersion: 7 }),
      committed: false,
    } satisfies ModuleCommit)
    renderSettings()
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Turn Redirects on or off" })
    )
    fireEvent.click(
      screen.getByRole("button", { name: "Apply reviewed changes" })
    )

    await waitFor(() =>
      expect(mocks.commit).toHaveBeenCalledWith({
        expectedConfigurationVersion: 7,
        multilingualCommandTokens: null,
        changes: [],
      })
    )
    await waitFor(() => {
      expect(screen.getByTestId("apply-progress")).toHaveAttribute("data-status", "noop")
      expect(screen.queryByTestId("apply-step")).not.toBeInTheDocument()
      expect(screen.queryByRole("heading", { name: "Changes to review" })).not.toBeInTheDocument()
      expect(
        screen.queryByRole("button", { name: "Apply reviewed changes" })
      ).not.toBeInTheDocument()
    }, { timeout: 15_000 })
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "100")
    expect(mocks.success).not.toHaveBeenCalled()
  })

  test("resets reviewed choices when transactional blockers refuse the commit", async () => {
    mocks.commit.mockRejectedValue(new Error("CMS_MODULE_TRANSITION_BLOCKED"))
    renderSettings()
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Turn Redirects on or off" })
    )
    fireEvent.click(
      screen.getByRole("button", { name: "Apply reviewed changes" })
    )

    await waitFor(() =>
      expect(screen.getByTestId("apply-progress")).toHaveAttribute("data-status", "failed"),
      { timeout: 15_000 }
    )
    expect(screen.getByTestId("apply-step")).toHaveTextContent(en.settings.modules.commitFailed)
    // The bar stops where the save failed: 1 of 3 steps.
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "33")
    expect(mocks.error).not.toHaveBeenCalled()
    // A refused (non-stale) Apply resets the draft, as before.
    expect(
      screen.getByRole("checkbox", { name: "Turn Redirects on or off" })
    ).not.toBeChecked()
    expect(screen.queryByTestId("module-changes")).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Apply reviewed changes" })
    ).not.toBeInTheDocument()
    expect(mocks.commit).toHaveBeenCalledOnce()
    expect(mocks.success).not.toHaveBeenCalled()
  })
})

test.each(["loading", "error"])("row gate %s disables the toggle and displays the approved line", (gate) => {
  moduleTestState.redirects = gate
  renderSettings()
  expect(screen.getByRole("checkbox", { name: "Turn Redirects on or off" })).toBeDisabled()
  if (gate === "error") expect(screen.getByRole("alert")).toHaveTextContent(en.settings.modules.moduleError.replace("{name}", "Redirects"))
  else expect(screen.getAllByText(en.settings.modules.loading)).toHaveLength(1)
})
test("global failure suppresses per-row error copy", () => {
  moduleTestState.redirects = "error"
  moduleTestState.multilingual = "error"
  moduleTestState.failed = true
  renderSettings()
  expect(screen.queryByText(en.settings.modules.moduleError.replace("{name}", "Redirects"))).not.toBeInTheDocument()
})
test.each(["CMS_MODULE_CONFIGURATION_STALE", "LANGUAGE_OPERATION_STALE"])("exact typed %s keeps the draft and top review action", async (code) => {
  mocks.commit.mockRejectedValue(new ConvexError(code))
  renderSettings()
  fireEvent.click(screen.getByRole("checkbox", { name: "Turn Redirects on or off" }))
  fireEvent.click(screen.getByRole("button", { name: en.settings.modules.save }))
  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(en.settings.modules.stale))
  expect(screen.queryByTestId("apply-progress")).not.toBeInTheDocument()
  expect(mocks.error).not.toHaveBeenCalled()
  // The draft stays.
  expect(screen.getByRole("checkbox", { name: "Turn Redirects on or off" })).toBeChecked()
  expect(screen.getByTestId("module-changes")).toBeInTheDocument()
  expect(screen.getByRole("button", { name: en.settings.modules.reviewAgain })).toBeInTheDocument()
})


describe("Rows show only on/off", () => {
  test("a row shows name, summary and the switch; offNote still renders in the review row", () => {
    // Multilingual on and AI on but not set up: the states that used to add a link or a setup line.
    mocks.useQuery.mockImplementation((_reference, args) => {
      if (args === "skip") return undefined
      const value = preview({
        multilingualEnabled: true,
        redirectsEnabled: args.changes.length === 0,
        changes: args.changes.length
          ? [{ moduleId: "redirects", fromEnabled: true, toEnabled: false }]
          : [],
      })
      return {
        ...value,
        readiness: value.readiness.map((entry) =>
          entry.moduleId === "ai" ? state("ai", true, true, "needs_setup", "required") : entry
        ),
      }
    })
    function OffNote() {
      return <p data-testid="redirects-off-note">Rules stay saved.</p>
    }
    render(
      <NextIntlClientProvider timeZone="America/Toronto" formats={adminDateTimeFormats({ clock: "h23", dateStyle: "medium" })} locale="en" messages={en}>
        <ModulesSettings slots={{ redirects: { offNote: OffNote } }} />
      </NextIntlClientProvider>
    )

    for (const id of ["ai", "multilingual", "redirects"]) {
      const row = screen.getByTestId(`module-${id}`)
      expect(within(row).getAllByRole("checkbox")).toHaveLength(1)
      expect(within(row).queryByRole("link")).not.toBeInTheDocument()
      expect(within(row).queryByRole("button")).not.toBeInTheDocument()
    }
    expect(screen.getByTestId("module-ai")).toHaveTextContent(
      `${en.settings.modules.items.ai.name}${en.settings.modules.items.ai.summary}${en.settings.modules.enabled}`
    )
    expect(screen.queryByTestId("redirects-off-note")).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole("checkbox", { name: "Turn Redirects on or off" }))
    expect(
      within(screen.getByTestId("module-changes")).getByTestId("redirects-off-note")
    ).toBeInTheDocument()
  })
})

describe.each(["en", "fr"] as const)("Email provider off-notes (%s)", (locale) => {
  const messages = locale === "en" ? en : fr
  test.each([["smtp", "SMTP"], ["resend", "Resend"]] as const)(
    "turning %s off states the effect only when it is the selected provider",
    (id, name) => {
      mocks.useQuery.mockImplementation((_reference, args) => {
        if (args === "skip") return undefined
        const value = preview({
          changes: args.changes.length ? [{ moduleId: id, fromEnabled: true, toEnabled: false }] : [],
        })
        return {
          ...value,
          readiness: value.readiness.map((entry) =>
            entry.moduleId === "email" ? state("email", true)
              : entry.moduleId === id ? state(id, args.changes.length === 0) : entry
          ),
        }
      })
      renderSettings(locale)
      fireEvent.click(screen.getByRole("checkbox", { name: messages.settings.modules.toggle.replace("{name}", name) }))
      expect(within(screen.getByTestId("module-changes")).getByText(locale === "en"
        ? `If ${name} is selected in Settings › Email, your site stops sending email. Your ${name} settings are kept.`
        : `Si ${name} est sélectionné dans Paramètres › E-mail, votre site cesse d’envoyer des e-mails. Vos réglages ${name} sont conservés.`
      )).toBeInTheDocument()
    }
  )
})

describe("Apply progress panel", () => {
  // Live module state: the commit flips it, as the reactive query would.
  let savedAi = false
  function aiLive(flipOnCommit: boolean) {
    savedAi = false
    mocks.useQuery.mockImplementation((_reference, args) => {
      if (args === "skip") return undefined
      const value = preview({})
      const aiOn = args.changes.length ? args.changes[0].enabled : savedAi
      return {
        ...value,
        changes: args.changes.length
          ? [{ moduleId: "ai", fromEnabled: savedAi, toEnabled: aiOn }]
          : [],
        readiness: value.readiness.map((entry) =>
          entry.moduleId === "ai" ? state("ai", aiOn) : entry
        ),
      }
    })
    mocks.commit.mockImplementation(async () => {
      if (flipOnCommit) savedAi = true
      return { ...preview({}), committed: true }
    })
  }
  async function wait(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms)
    })
  }
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  test("walks the real steps in order, each shown at least 400 ms, then ends with Close", async () => {
    aiLive(true)
    renderSettings()
    fireEvent.click(screen.getByRole("checkbox", { name: "Turn AI on or off" }))
    fireEvent.click(screen.getByRole("button", { name: "Apply reviewed changes" }))

    const panel = screen.getByTestId("apply-progress")
    expect(panel).toHaveAttribute("role", "status")
    expect(screen.getByTestId("apply-title")).toHaveTextContent("Turning on AI")
    expect(screen.getByTestId("apply-step")).toHaveTextContent("Checking your changes…")
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "0")
    for (const checkbox of screen.getAllByRole("checkbox")) expect(checkbox).toBeDisabled()

    await wait(399)
    expect(screen.getByTestId("apply-step")).toHaveTextContent("Checking your changes…")
    await wait(1)
    expect(screen.getByTestId("apply-step")).toHaveTextContent("Saving…")
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "33")
    await wait(400)
    expect(screen.getByTestId("apply-step")).toHaveTextContent("Turning on AI…")
    expect(screen.getByRole("checkbox", { name: "Turn AI on or off" })).toBeDisabled()
    await wait(400)
    expect(panel).toHaveAttribute("data-status", "done")
    expect(screen.getByTestId("apply-step")).toHaveTextContent("AI is on.")
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "100")
    expect(screen.getByRole("checkbox", { name: "Turn AI on or off" })).toBeChecked()
    expect(screen.getByRole("checkbox", { name: "Turn AI on or off" })).toBeEnabled()
    expect(mocks.success).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole("button", { name: "Close" }))
    expect(screen.queryByTestId("apply-progress")).not.toBeInTheDocument()
  })

  test("finishes after 5 s when the live state never shows the change", async () => {
    aiLive(false)
    renderSettings()
    fireEvent.click(screen.getByRole("checkbox", { name: "Turn AI on or off" }))
    fireEvent.click(screen.getByRole("button", { name: "Apply reviewed changes" }))

    // Each act() turn flushes one state update; the next timer starts after it.
    await wait(400)
    await wait(400)
    expect(screen.getByTestId("apply-step")).toHaveTextContent("Turning on AI…")
    await wait(4000)
    expect(screen.getByTestId("apply-progress")).toHaveAttribute("data-status", "running")
    // The 5 s wait counts from the save (the commit settled at 400 ms here).
    await wait(1000)
    await wait(0)
    expect(screen.getByTestId("apply-progress")).toHaveAttribute("data-status", "done")
    expect(screen.getByTestId("apply-step")).toHaveTextContent("AI is on.")
  })
})

test.each(["en", "fr"] as const)("v3.1 review card and stable label follow edits and undo in %s", (locale) => {
  renderSettings(locale)
  const messages = (locale === "en" ? en : fr).settings.modules
  const row = screen.getByTestId("module-redirects")
  const toggle = within(row).getByRole("checkbox")
  const label = within(row).getByText(messages.enabled)
  const reviewTitle = () => screen.queryByText(messages.exactChanges)
  expect(label).toHaveClass("text-muted-foreground", "font-normal")
  expect(reviewTitle()).not.toBeInTheDocument()
  expect(screen.queryByRole("button", { name: messages.save })).not.toBeInTheDocument()
  fireEvent.click(toggle)
  expect(label).toHaveTextContent(messages.enabled)
  expect(label).toHaveClass("font-semibold", "text-foreground")
  expect(label).not.toHaveClass("font-normal")
  expect(reviewTitle()).toBeInTheDocument()
  expect(screen.getByRole("button", { name: messages.save })).toBeEnabled()
  fireEvent.click(toggle)
  expect(label).toHaveTextContent(messages.enabled)
  expect(label).toHaveClass("text-muted-foreground", "font-normal")
  expect(label).not.toHaveClass("font-semibold")
  expect(reviewTitle()).not.toBeInTheDocument()
  expect(screen.queryByTestId("module-changes")).not.toBeInTheDocument()
  expect(screen.queryByRole("button", { name: messages.save })).not.toBeInTheDocument()
})

test("keeps current Blockers visible when there are no draft changes", () => {
  const blocker: ModulePreview["blockers"][number] = {
    code: "REQUIRED_MODULE",
    moduleId: "publication",
    relatedModuleId: "publication",
  }
  mocks.useQuery.mockReturnValue(preview({
    blockers: [blocker],
  }))
  renderSettings()
  expect(screen.queryByText("Changes to review")).not.toBeInTheDocument()
  expect(screen.getByRole("alert")).toHaveTextContent("Blockers")
  expect(screen.getByRole("alert")).toHaveTextContent("Publication is needed for the site and cannot be turned off.")
})

// Both the migrated wrapper and deferred Sonner consumers share this test double.
vi.mock("@/lib/toast", async () => ({
  toast: (await import("sonner")).toast,
}))

describe("switch-off review", () => {
  function setupOff(id: string, consequences: ModulePreview["consequences"] = []) {
    mocks.useQuery.mockImplementation((_reference, args) => {
      if (args === "skip") return undefined
      const off = args.changes.some((change: { moduleId: string; enabled: boolean }) => change.moduleId === id && !change.enabled)
      const value = preview({ changes: off ? [{ moduleId: id, fromEnabled: true, toEnabled: false }] : [], consequences: off ? consequences : [] })
      value.readiness = value.readiness.map((item) => item.moduleId === id ? { ...item, enabled: !off, effective: !off } : item)
      return value
    })
  }

  test.each(["en", "fr"] as const)("all replaceable modules show their note and can be applied (%s)", (locale) => {
    const messages = (locale === "en" ? en : fr).settings.modules
    for (const id of ["form", "inbox", "email", "smtp", "resend", "redirects", "ai"] as const) {
      setupOff(id)
      const view = renderSettings(locale)
      const name = messages.items[id].name
      fireEvent.click(screen.getByRole("checkbox", { name: locale === "en" ? `Turn ${name} on or off` : `Activer ou désactiver ${name}` }))
      const row = within(screen.getByTestId("module-changes")).getByRole("listitem")
      const note = id === "form" ? messages.formOffNote : id === "inbox" ? messages.inboxOffNote : id === "email" ? messages.emailOffNote : id === "smtp" || id === "resend" ? messages.items[id].offNote : id === "redirects" ? messages.redirectOffNote : messages.aiOffNote
      expect(row).toHaveTextContent(note)
      expect(screen.queryByRole("heading", { name: messages.blockers })).not.toBeInTheDocument()
      expect(screen.getByRole("button", { name: messages.save })).toBeEnabled()
      view.unmount()
    }
  })

  test.each(["en", "fr"] as const)("redirect list handles empty, bounded and overflow counts (%s)", (locale) => {
    const messages = (locale === "en" ? en : fr).settings.modules
    for (const count of [0, 1, 20, 21, 25, 1001]) {
      const rules = Array.from({ length: Math.min(count, 20) }, (_, i) => ({ ruleId: `rule-${i}` as never, fromPath: `/old-${i}`, ...(i === 0 ? { locale: "fr" } : {}) }))
      setupOff("redirects", [{ code: "REDIRECT_RULES_PRESENT", moduleId: "redirects", ruleCount: count, moreRules: count === 1001, rules }])
      const view = renderSettings(locale)
      fireEvent.click(screen.getByRole("checkbox", { name: locale === "en" ? "Turn Redirects on or off" : "Activer ou désactiver Redirections" }))
      const row = screen.getByTestId("module-changes")
      if (count === 0) expect(row).toHaveTextContent(messages.redirectOffNote)
      if (count === 0) expect(row).not.toHaveTextContent(messages.redirectList)
      else expect(row).toHaveTextContent(locale === "en" ? "/old-0 (language: fr)" : "/old-0 (langue : fr)")
      if (count === 21) expect(row).toHaveTextContent(locale === "en" ? "and 1 more" : "et 1 autre")
      if (count === 25) expect(row).toHaveTextContent(locale === "en" ? "and 5 more" : "et 5 autres")
      if (count === 1001) expect(row).toHaveTextContent(messages.redirectMoreThan)
      view.unmount()
    }
  })

  test.each(["en", "fr"] as const)("AI with no results still warns (%s)", (locale) => {
    setupOff("ai", [{ code: "AI_JOBS_AWAITING_REVIEW", moduleId: "ai", jobCount: 0, moreJobs: false, jobs: [] }])
    renderSettings(locale)
    fireEvent.click(screen.getByRole("checkbox", { name: locale === "en" ? "Turn AI on or off" : "Activer ou désactiver IA" }))
    const row = screen.getByTestId("module-changes")
    const messages = (locale === "en" ? en : fr).settings.modules
    expect(row).toHaveTextContent(messages.aiOffNote)
    expect(row).not.toHaveTextContent(messages.aiList)
    expect(within(row).queryByRole("link")).not.toBeInTheDocument()
  })

  test.each(["en", "fr"] as const)("AI reports results beyond the list and its supported limit (%s)", (locale) => {
    const now = Date.now()
    const jobs = Array.from({ length: 20 }, (_, i) => ({ jobId: `job-${i}` as never, pageId: "page" as never, title: `Result ${i}`, locale: "en", kind: "write" as const, expiresAt: now + 600000 }))
    for (const moreJobs of [false, true]) {
      setupOff("ai", [{ code: "AI_JOBS_AWAITING_REVIEW", moduleId: "ai", jobCount: moreJobs ? 101 : 25, moreJobs, jobs }])
      const view = renderSettings(locale)
      fireEvent.click(screen.getByRole("checkbox", { name: locale === "en" ? "Turn AI on or off" : "Activer ou désactiver IA" }))
      expect(screen.getByTestId("module-changes")).toHaveTextContent(moreJobs ? (locale === "en" ? "More than 100" : "Plus de 100") : (locale === "en" ? "and 5 more" : "et 5 autres"))
      view.unmount()
    }
  })

  test("an unrelated failing gate never disables the AI switch", () => {
    moduleTestState.redirects = "error"
    setupOff("ai")
    renderSettings()
    expect(screen.getByRole("checkbox", { name: "Turn AI on or off" })).toBeEnabled()
  })

  test.each(["en", "fr"] as const)("AI lists only unexpired linked results (%s)", (locale) => {
    const now = Date.now()
    const jobs = [
      { jobId: "translated" as never, pageId: "page" as never, title: "Translated result", locale: "en", targetLocale: "fr", kind: "translation" as const, expiresAt: now + 600000 },
      { jobId: "live" as never, pageId: "page" as never, title: "Live result", locale: "en", kind: "write" as const, expiresAt: now + 600000 },
      { jobId: "expired" as never, pageId: "page" as never, title: "Expired result", locale: "en", kind: "write" as const, expiresAt: now - 600000 },
    ]
    setupOff("ai", [{ code: "AI_JOBS_AWAITING_REVIEW", moduleId: "ai", jobCount: 3, moreJobs: false, jobs }])
    renderSettings(locale)
    fireEvent.click(screen.getByRole("checkbox", { name: locale === "en" ? "Turn AI on or off" : "Activer ou désactiver IA" }))
    const row = screen.getByTestId("module-changes")
    expect(within(row).getByRole("link", { name: /Live result/ })).toHaveAttribute("href", "/admin/pages/new#ai-page-job-live")
    expect(within(row).getByRole("link", { name: /Translated result/ })).toHaveAttribute("href", "/admin/pages/page?locale=fr#ai-page-job-translated")
    expect(within(row).getByRole("link", { name: /Translated result/ })).toHaveTextContent("Français")
    const day = new Intl.DateTimeFormat(locale, { weekday: "short", month: "short", day: "numeric", timeZone: "America/Toronto" }).format(jobs[0]!.expiresAt)
    const time = new Intl.DateTimeFormat(locale, { timeStyle: "short", hourCycle: "h23", timeZone: "America/Toronto" }).format(jobs[0]!.expiresAt)
    expect(within(row).getByRole("link", { name: /Translated result/ })).toHaveTextContent(day)
    expect(within(row).getByRole("link", { name: /Translated result/ })).toHaveTextContent(time)
    expect(row).not.toHaveTextContent("Expired result")
  })
})

describe("email switch-off cascade", () => {
  const ids = ["email", "smtp", "inbox", "form"]
  let saved = true
  function setupCascade() {
    saved = true
    mocks.useQuery.mockImplementation((_reference, args) => {
      if (args === "skip") return undefined
      const emailOff = args.changes.some((c: { moduleId: string; enabled: boolean }) => c.moduleId === "email" && !c.enabled)
      const formOn = args.changes.some((c: { moduleId: string; enabled: boolean }) => c.moduleId === "form" && c.enabled)
      const changes = emailOff ? ids.filter((id) => id !== "form" || !formOn).map((id) => ({ moduleId: id, fromEnabled: true, toEnabled: false, ...(id === "email" ? {} : { cascadeFromModuleId: "email" }) })) : []
      const blockers: ModulePreview["blockers"] = emailOff && formOn ? [{ code: "DEPENDENCY_NOT_LISTED", moduleId: "form", relatedModuleId: "email" }] : []
      const result = preview({ changes, blockers })
      result.readiness = result.readiness.map((entry) => ids.includes(entry.moduleId) ? state(entry.moduleId, saved && !(emailOff && (entry.moduleId !== "form" || !formOn))) : entry)
      return result
    })
    mocks.commit.mockImplementation(async () => { saved = false; return { ...preview({}), committed: true } })
  }

  test("previewed cascades are committed, shown in progress and settle off", async () => {
    vi.useFakeTimers()
    try {
      setupCascade()
      renderSettings()
      fireEvent.click(screen.getByRole("checkbox", { name: "Turn Email on or off" }))
      const rows = within(screen.getByTestId("module-changes")).getAllByRole("listitem")
      expect(rows).toHaveLength(4)
      expect(rows[1]).toHaveTextContent("Turns off too, because it needs Email")
      expect(rows[1]).not.toHaveTextContent(en.settings.modules.items.smtp.offNote)
      fireEvent.click(screen.getByRole("button", { name: "Apply reviewed changes" }))
      await act(async () => { await Promise.resolve() })
      expect(mocks.commit.mock.calls[0][0].changes).toEqual(ids.map((moduleId) => ({ moduleId, enabled: false })))
      for (const name of ["Email", "SMTP", "Inbox", "Form"]) {
        await act(async () => { await vi.advanceTimersByTimeAsync(400) })
        if (name === "Email") { await act(async () => { await vi.advanceTimersByTimeAsync(400) }) }
        expect(screen.getByTestId("apply-step")).toHaveTextContent(`Turning off ${name}`)
      }
      for (const name of ["Email", "SMTP", "Inbox", "Form"]) expect(screen.getByRole("checkbox", { name: `Turn ${name} on or off` })).not.toBeChecked()
    } finally { vi.useRealTimers() }
  })

  test("explicitly retaining Form explains the dependency and clears when Email returns", () => {
    setupCascade()
    renderSettings()
    fireEvent.click(screen.getByRole("checkbox", { name: "Turn Email on or off" }))
    fireEvent.click(screen.getByRole("checkbox", { name: "Turn Form on or off" }))
    expect(screen.getByRole("alert")).toHaveTextContent("Turn on Email before turning on Form.")
    fireEvent.click(screen.getByRole("checkbox", { name: "Turn Email on or off" }))
    expect(screen.queryByText("Changes to review")).not.toBeInTheDocument()
  })
})
