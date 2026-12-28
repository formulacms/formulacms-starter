import { beforeAll, describe, expect, test } from "vitest"
import {
  formatR1LiteralInventory,
  R1_LITERAL_CATEGORIES,
  type R1LiteralInventory,
  scanR1LiteralInventory,
  scanR1Source,
} from "./admin-literal-ratchet"

const SETUP_SURFACE_PATHS = [
  "app/(core)/setup/layout.tsx",
  "app/(core)/setup/page.tsx",
  "components/setup/setup-wizard.tsx",
]

const AUTH_SURFACE_PATHS = [
  "app/(core)/(auth)/recover/page.tsx",
  "app/(core)/(auth)/sign-in/page.tsx",
]

const SHELL_NAVIGATION_COMMAND_PALETTE_PATHS = [
  "components/admin/admin-shell.tsx",
  "components/admin/command-palette.tsx",
  "components/admin/navigation.ts",
  "components/admin/sidebar.tsx",
]

const CONTENT_LIST_NEW_PAGE_FORM_PATHS = [
  "app/(core)/admin/(authenticated)/pages/page.tsx",
  "components/admin/new-page-form.tsx",
  "components/admin/pages-list-client.tsx",
  "components/admin/pages-list-errors.ts",
  "components/admin/pages-list-locales.ts",
  "components/admin/pages-list-row-actions.ts",
  "components/admin/pages-list-snapshot-rows.tsx",
]

const EDITOR_DIALOG_TOAST_PATHS = [
  "app/(core)/admin/(authenticated)/pages/[id]/page.tsx",
  "app/(core)/admin/(authenticated)/pages/[id]/preview/page.tsx",
  "app/(live-preview)/admin/pages/[id]/live-frame/[locale]/actions.ts",
  "app/(live-preview)/admin/pages/[id]/live-frame/[locale]/layout.tsx",
  "app/(live-preview)/admin/pages/[id]/live-frame/[locale]/page.tsx",
  "components/admin/content-type-fields-panel.tsx",
  "components/admin/content-types/use-archived-content-types.tsx",
  "components/admin/duplicate-page-dialog.tsx",
  "components/admin/fields/buttons-editor.tsx",
  "components/admin/fields/field-editor.tsx",
  "components/admin/fields/image-field-editor.tsx",
  "components/admin/fields/move-arrows.tsx",
  "components/admin/fields/relation-picker.tsx",
  "components/admin/fields/required-mark.tsx",
  "components/admin/fields/system-icon-picker-dialog.tsx",
  "components/admin/import-markdown-dialog.tsx",
  "components/admin/link-picker-dialog.tsx",
  "components/admin/live-preview-frame-bridge.ts",
  "components/admin/live-preview-frame-runtime.tsx",
  "components/admin/live-preview-frame.tsx",
  "components/admin/use-phone-viewport.ts",
  "components/admin/live-preview-page-type.ts",
  "components/admin/media-browser.tsx",
  "components/admin/media-image-editor.tsx",
  "components/admin/media-picker.tsx",
  "components/admin/page-editor.tsx",
  "components/admin/page-editor/components/editor-split.tsx",
  "components/admin/page-editor/components/heading-input.tsx",
  "components/admin/page-editor/components/page-header-meta.tsx",
  "components/admin/page-editor/components/page-readiness.tsx",
  "components/admin/page-editor/components/pre-publish-checklist.tsx",
  "components/admin/page-editor/components/seo-panel.tsx",
  "components/admin/page-editor/components/settings-panel.tsx",
  "components/admin/page-editor/components/blocks-panel.tsx",
  "components/admin/page-editor/components/snapshot-history-panel.tsx",
  "components/admin/page-editor/components/transfer-popover-content.tsx",
  "components/admin/page-editor/hooks/use-page-save.ts",
  "components/admin/page-live-preview.tsx",
  "components/admin/page-live-preview-canvas.tsx",
  "components/admin/preview-inline-document.ts",
  "components/admin/preview-inline-editor.tsx",
  "components/admin/preview-inline-session.ts",
  "components/admin/relation-picker.tsx",
  "components/admin/rich-text-caret.ts",
  "components/admin/rich-text-editor.tsx",
  "components/admin/block-builder.tsx",
  "components/admin/block-editor.tsx",
  "components/admin/block-presentation-selector.tsx",
  "components/admin/tag-field.tsx",
  "components/admin/page-editor/lib/pre-publish-readiness.ts",
  "components/admin/page-editor/lib/publication-base.ts",
]

const LANGUAGES_PATHS = [
  "app/(core)/admin/(authenticated)/settings/languages/page.tsx",
  "components/admin/language-transition.tsx",
  "components/admin/languages/default-migration-panel.tsx",
  "components/admin/languages/errors.ts",
  "components/admin/languages/impact-review.tsx",
  "components/admin/languages/languages-screen.tsx",
  "components/admin/languages/language-picker.tsx",
  "components/admin/languages/make-default-dialog.tsx",
  "components/admin/languages/remove-language-dialog.tsx",
  "components/admin/languages/tokens.ts",
  "components/admin/languages/types.ts",
  "components/admin/locale-tabs.tsx",
  "components/admin/multilingual-languages-settings.tsx",
]

const MODULES_PATHS = [
  "app/(core)/admin/(authenticated)/settings/modules/page.tsx",
  "components/admin/modules/modules-settings.tsx",
]

const MENUS_PATHS = [
  "app/(core)/admin/(authenticated)/menus/page.tsx",
  "app/(core)/admin/(authenticated)/menus/[slug]/page.tsx",
  "components/admin/menu/canonical-nav-item-editor.tsx",
  "components/admin/menu/canonical-panel-editor.tsx",
  "components/admin/menu/canonical-section-editor.tsx",
  "components/admin/menu/icon-picker.tsx",
  "components/admin/menu/menu-editor.tsx",
  "components/admin/menu/menu-target-field.tsx",
  "components/admin/menu/menu-validation.tsx",
]

/** The checks of one surface each: exactly these files. Every other shipped file stands in the last check. */
const NAMED_GROUPS: [title: string, paths: string[]][] = [
  ["setup (D1) has", SETUP_SURFACE_PATHS],
  ["sign-in and owner recovery have", AUTH_SURFACE_PATHS],
  ["shell, navigation, and command palette have", SHELL_NAVIGATION_COMMAND_PALETTE_PATHS],
  ["content list and new-page form have", CONTENT_LIST_NEW_PAGE_FORM_PATHS],
  ["editor, dialogs, and toasts have", EDITOR_DIALOG_TOAST_PATHS],
  ["Languages has", LANGUAGES_PATHS],
  ["Modules has", MODULES_PATHS],
  ["Menus has", MENUS_PATHS],
]

function freeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) Object.values(value).forEach(freeze)
  return Object.freeze(value)
}

describe("admin literal ratchet", () => {
  test("detects every reviewed literal category", () => {
    const findings = scanR1Source(
      `
        const schema = z.string().min(1, "Validation copy")
        const other = {message: "Refine copy", label: "New editable item"}
        const helperLabel = "Helper label"
        function raw(error) { return error.message }
        const implicitDate = new Date().toLocaleString()
        toast.error("Toast copy", {description: "Toast detail"})
        export function Fixture({ready}: {ready: boolean}) {
          return <>
            <p>JSX copy</p>
            <p>{helperLabel}</p>
            <p>{raw(error)}</p>
            <TooltipContent>
              Tooltip copy
              <input aria-label="Accessible copy" placeholder={ready ? "Ready copy" : "Waiting copy"} />
              <span>{ready ? "Enabled copy" : "Disabled copy"}</span>
            </TooltipContent>
          </>
        }
      `,
      "components/admin/fixture.tsx"
    )

    expect(new Set(findings.map((finding) => finding.category))).toEqual(
      new Set(R1_LITERAL_CATEGORIES)
    )
  })

  describe("in the shipped files", () => {
    // One scan for every check; frozen, so that no check changes what the next one reads.
    let inventory: R1LiteralInventory
    beforeAll(() => {
      inventory = freeze(scanR1LiteralInventory(process.cwd()))
    }, 60_000)

    /** The shipped files that `keep` names. A text without a translation in one of them is the message. */
    function check(keep: (path: string) => boolean): string[] {
      const part = {
        files: inventory.files.filter(({ shippedPath }) => keep(shippedPath)),
        findings: inventory.findings.filter(({ path }) => keep(path)),
        allowed: inventory.allowed.filter(({ finding }) => keep(finding.path)),
      }
      if (part.findings.length > 0) throw new Error(formatR1LiteralInventory(part))
      return part.files.map(({ shippedPath }) => shippedPath).toSorted()
    }

    test("R1 shipped UI has no unallowlisted literals", () => {
      const files = check(() => true)
      expect(files).not.toEqual([])
      expect(files).toEqual([...new Set(files)])
    })

    test.each(NAMED_GROUPS)("%s no unallowlisted literals", (_title, paths) => {
      expect(check((path) => paths.includes(path))).toEqual(paths.toSorted())
    })

    test("other inventory routes have no unallowlisted literals", () => {
      const named = NAMED_GROUPS.flatMap(([, paths]) => paths)
      expect(named.toSorted()).toEqual([...new Set(named)].toSorted())
      expect(check((path) => !named.includes(path))).not.toEqual([])
    })
  })
})
