import { blockProfile } from "@/test-utils/block-profile"
import { fireEvent, screen, within } from "@testing-library/react"
import { render } from "@/test-utils/admin-i18n"
import { describe, expect, it, vi } from "vitest"
import type { PrePublishChecklist } from "../lib/types"
import { PageReadinessContent, PageReadinessTrigger } from "./page-readiness"

function checklist(
  partial: Partial<PrePublishChecklist> = {}
): PrePublishChecklist {
  return { canPublish: false, blockers: [], warnings: [], ...partial }
}

describe("PageReadinessContent", () => {
  it("offers the Heading action in French admin language for an English draft", () => {
    render(<PageReadinessContent
      checklist={checklist({ blockers: [{
        code: "missing_heading",
        severity: "blocker",
        message: "Missing Heading",
        locales: ["en"],
      }] })}
      warningsAcknowledged={false}
      canGenerateMeta={false}
      onAction={vi.fn()}
    />, { locale: "fr" })
    expect(screen.getByRole("button", { name: "Ajoutez un titre principal" })).toBeInTheDocument()
  })

  it("explains that the report is read-only and publish rechecks it", () => {
    render(
      <PageReadinessContent
        checklist={checklist()}
        warningsAcknowledged={false}
        canGenerateMeta={false}
        onAction={vi.fn()}
      />
    )

    expect(screen.getByText("Ready to publish")).toBeInTheDocument()
    expect(
      screen.getByText(
        "This report does not change your draft. Publishing runs a final check."
      )
    ).toBeInTheDocument()
  })

  it("lists current issues and delegates a bounded suggestion", () => {
    const onAction = vi.fn()
    render(
      <PageReadinessContent
        checklist={checklist({
          blockers: [
            {
              code: "broken_internal_link",
              severity: "blocker",
              message: "A linked page no longer exists.",
            },
          ],
          warnings: [
            {
              code: "missing_seo_description",
              severity: "warning",
              message: "Add an SEO description.",
            },
          ],
        })}
        warningsAcknowledged={false}
        canGenerateMeta
        onAction={onAction}
      />
    )

    expect(
      screen.getByText(
        "This content refers to a page that no longer exists. Replace the reference before publishing."
      )
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        "Add an SEO description for the selected language before publishing."
      )
    ).toBeInTheDocument()

    fireEvent.click(
      screen.getByRole("button", { name: "Generate SEO suggestion" })
    )
    expect(onAction).toHaveBeenCalledWith({
      id: "generate-meta",
      label: "Generate SEO suggestion",
    })
  })

  it("shows a loading state without inventing suggestions", () => {
    render(
      <PageReadinessContent
        warningsAcknowledged={false}
        canGenerateMeta={false}
        onAction={vi.fn()}
      />
    )

    expect(screen.getByText("Checking the saved draft…")).toBeInTheDocument()
    expect(screen.queryByText("Next steps")).not.toBeInTheDocument()
  })

  it.each([
    ["en", "We couldn’t check this page. You can keep editing.", "Try again"],
    [
      "fr",
      "Impossible de vérifier cette page. Vous pouvez continuer à la modifier.",
      "Réessayer",
    ],
  ] as const)(
    "NEW keeps a checklist error local and offers retry in %s",
    (locale, copy, retry) => {
      const onRetry = vi.fn()
      render(
        <PageReadinessContent
          checklistError
          warningsAcknowledged={false}
          canGenerateMeta={false}
          onRetry={onRetry}
          onAction={vi.fn()}
        />,
        { locale }
      )

      expect(screen.getByRole("alert")).toHaveTextContent(copy)
      expect(screen.queryByText("Ready to publish")).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole("button", { name: retry }))
      expect(onRetry).toHaveBeenCalledOnce()
    }
  )
})

describe("PageReadinessTrigger responsive labels", () => {
  const warning = {
    code: "missing_seo_title",
    severity: "warning" as const,
    message: "Add an SEO title.",
  }
  const blocker = {
    code: "broken_internal_link",
    severity: "blocker" as const,
    message: "A linked page no longer exists.",
  }
  const secondWarning = {
    ...warning,
    code: "missing_seo_description",
    message: "Add an SEO description.",
  }
  const cases = (["en", "fr"] as const).flatMap((locale) => [
    {
      locale, state: "warnings",
      label: locale === "fr" ? "2 avertissements" : "2 warnings",
      report: checklist({ warnings: [warning, secondWarning] }), count: 2,
    },
    {
      locale, state: "mixed",
      label: locale === "fr" ? "1 blocage" : "1 blocker",
      report: checklist({ blockers: [blocker], warnings: [warning] }), count: 2,
    },
    {
      locale, state: "ready", label: locale === "fr" ? "Prêt" : "Ready",
      report: checklist({ canPublish: true }), count: null,
    },
    {
      locale, state: "checking",
      label: locale === "fr" ? "Vérification" : "Checking",
      report: undefined, count: null,
    },
    {
      locale, state: "unavailable",
      label: locale === "fr" ? "Indisponible" : "Unavailable",
      report: undefined, count: null,
    },
  ])

  it.each(cases)("$locale $state: words from sm, total count only on phones", ({ locale, state, label, report, count }) => {
    render(
      <PageReadinessTrigger
        checklist={report}
        checklistError={state === "unavailable"}
        warningsAcknowledged={false}
        canGenerateMeta={false}
        onAction={vi.fn()}
      />,
      { locale }
    )
    const button = screen.getByRole("button")
    expect(button).toHaveAccessibleName(new RegExp(`${label}$`))
    expect(button).toHaveAttribute("title", button.getAttribute("aria-label"))
    expect(button).toHaveClass("min-h-11", "min-w-11", "sm:h-8", "sm:min-h-8")
    expect(button).not.toHaveClass("sm:hidden", "size-11")
    const desktop = within(button).getByText(label)
    expect(desktop).toHaveClass("hidden", "sm:inline")
    expect(desktop).not.toHaveClass("sr-only")
    const phone = button.querySelector("span[aria-hidden]")
    if (count === null) {
      expect(phone).toBeNull()
    } else {
      expect(phone).toHaveTextContent(String(count))
      expect(phone).toHaveClass("sm:hidden")
      expect(phone).not.toHaveTextContent(label)
    }
    fireEvent.click(button)
    expect(screen.getByRole("dialog")).toBeInTheDocument()
    expect(
      screen.getByRole("dialog", { name: locale === "fr" ? "Préparation de la page" : "Page readiness" }),
    ).toBeInTheDocument()
  })
})

it("offers the localized field repair action with the occurrence target", blockProfile(["hero-with-image"]), () => {
  const onAction = vi.fn()
  render(<PageReadinessContent checklist={{ canPublish: false, warnings: [], blockers: [{
    code: "missing_required_block_field", severity: "blocker", message: "raw",
    locales: ["en"], field: "content.en.blocks.hero-with-image.primary.image",
    params: { blockId: "hero-2", blockType: "hero-with-image", fieldName: "image", variant: "image" },
  }] }} warningsAcknowledged={false} canGenerateMeta={false} onAction={onAction} />, { locale: "fr" })
  fireEvent.click(screen.getByRole("button", { name: "Aller au champ : Bannière avec image › Image" }))
  expect(onAction).toHaveBeenCalledWith(expect.objectContaining({ id: "focus-field", target: { locale: "en", blockId: "hero-2", fieldPath: "primary.image", label: "Bannière avec image › Image", fieldLabel: "Bannière avec image › Image", reason: "Bannière avec image › Image : remplacez l’image provisoire." } }))
})
