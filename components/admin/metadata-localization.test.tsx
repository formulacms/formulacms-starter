import { articleType, bannerType, formType } from "@/test-utils/screen-blocks"
vi.mock("@/convex/lib/blocks", async (importOriginal) =>
  (await import("@/test-utils/screen-blocks")).withScreenBlocks(await importOriginal()))
vi.mock("@/lib/blocks/builder", async (importOriginal) =>
  (await import("@/test-utils/screen-blocks")).withScreenMetadata(await importOriginal()))
vi.mock("@/components/blocks/block-registry", async (importOriginal) =>
  (await import("@/test-utils/screen-blocks")).withScreenRenderers(await importOriginal()))
import { blockProfile } from "@/test-utils/block-profile"
import { render, screen, cleanup, fireEvent } from "@testing-library/react"
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
  vi,
} from "vitest"
import { NextIntlClientProvider } from "next-intl"
import { getFunctionName } from "convex/server"
import { MultiRelationPicker } from "./relation-picker"
import { EmailSettings } from "./email-settings"
import { ConfirmProvider } from "@/components/providers/confirm-provider"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import { PageLivePreviewCanvas as PageLivePreview } from "./page-live-preview-canvas"
import { ButtonsEditor } from "./fields/buttons-editor"
import { LinkPagePicker } from "./fields/link-page-picker"
import { GroupFields } from "./fields/field-editor"
import { blockDefs, button, group, link, type Primitive } from "@/convex/lib/blocks"
// Match the real-preview DOM harness; jsdom does not implement Range geometry.
const rangeRects = {
  getClientRects: Object.getOwnPropertyDescriptor(
    Range.prototype,
    "getClientRects"
  ),
  getBoundingClientRect: Object.getOwnPropertyDescriptor(
    Range.prototype,
    "getBoundingClientRect"
  ),
}
beforeAll(() => {
  Object.defineProperty(Range.prototype, "getClientRects", {
    configurable: true,
    value: () => [new DOMRect()],
  })
  Object.defineProperty(Range.prototype, "getBoundingClientRect", {
    configurable: true,
    value: () => new DOMRect(),
  })
})
afterAll(() => {
  for (const [key, descriptor] of Object.entries(rangeRects)) {
    if (descriptor) Object.defineProperty(Range.prototype, key, descriptor)
    else Reflect.deleteProperty(Range.prototype, key)
  }
})
const state = vi.hoisted(() => ({ mode: "default" }))
const SUCCESS_EMPTY = vi.hoisted(() => ({ status: "success" as const, data: [] }))
vi.mock("convex/react", () => ({
  useMutation: () => vi.fn(),
  useAction: () => vi.fn(),
  useQuery_experimental: () => SUCCESS_EMPTY,
  useQuery: (ref: unknown) => {
    const name = getFunctionName(ref as never)
    if (state.mode === "relations")
      return [
        {
          id: "a",
          type: "page",
          title: "Untitled",
          titleFallback: "untitled",
        },
        { id: "b", type: "page", title: "Untitled" },
      ]
    if (state.mode === "email") {
      if (name.endsWith("getOwnerSession")) return { ownerId: "owner" }
      return {
        catalogue: [
          {
            id: "resend",
            label: "Resend",
            description: "Transactional email delivery through Resend.",
            registered: true,
            moduleEnabled: true,
            bundled: true,
            documentationUrl: "https://resend.com/docs",
          },
          {
            id: "custom",
            label: "Custom provider",
            description:
              "Register a reviewed provider implementation in this application build.",
            registered: false,
            moduleEnabled: false,
            bundled: false,
            documentationUrl: "https://example.com",
          },
          {
            id: "owner",
            label: "Owner provider",
            description: "Owner words",
            registered: true,
            moduleEnabled: true,
            bundled: false,
            documentationUrl: "https://example.com",
          },
        ],
        enabledProviderId: "resend",
        activeProviderId: null,
        readiness: "fallback",
        configurationVersion: 0,
      }
    }
    return undefined
  },
}))
beforeEach(() => {
  state.mode = "default"
})
vi.mock("./fields/media-picker", () => ({ MediaPicker: () => null }))
vi.mock("./fields/image-field-editor", () => ({ ImageFieldEditor: () => null }))
afterEach(cleanup)
function french(children: React.ReactNode) {
  return render(
    <NextIntlClientProvider locale="fr" messages={fr}>
      {children}
    </NextIntlClientProvider>
  )
}
test("French button options keep their serialized values and owner label", () => {
  french(
    <ButtonsEditor
      locale="en"
      value={[
        {
          id: "a",
          label: "Owner label",
          link: { type: "none" },
          variant: "primary",
          enabled: true,
          withIcon: false,
        },
      ]}
      onChange={() => {}}
    />
  )
  expect(screen.getByRole("option", { name: "Principal" })).toHaveValue(
    "primary"
  )
  expect(screen.getByRole("option", { name: "Aucun" })).toHaveValue("none")
  expect(screen.getByDisplayValue("Owner label")).toBeInTheDocument()
})
test("two blocks sharing the button field show their own field labels in the form", blockProfile([]), () => {
  const labels = {
    [bannerType]: { cta: "Bouton principal", label: "Libellé" },
    [articleType]: { cta: "Appel à l’action", label: "Action du bouton" },
  } as const
  const originals = { [bannerType]: blockDefs[bannerType], [articleType]: blockDefs[articleType] }
  for (const [type, label] of Object.entries(labels) as [keyof typeof labels, (typeof labels)[keyof typeof labels]][]) {
    const def = originals[type]
    Reflect.set(blockDefs, type, {
      ...def,
      primary: group({ ...(def.primary.config.fields as Record<string, Primitive>), cta: button }),
      fieldLabels: {
        ...def.fieldLabels,
        "primary.cta": { en: "Button", fr: label.cta },
        "primary.cta.label": { en: "Label", fr: label.label },
      },
    })
  }
  try {
    for (const [type, label] of Object.entries(labels)) {
      const { unmount } = french(
        <ConfirmProvider>
          <GroupFields def={group({ cta: button })} value={{}} onChange={() => {}} locale="en" blockType={type} />
        </ConfirmProvider>
      )
      expect(screen.getByText(label.cta)).toBeInTheDocument()
      expect(screen.getByText(label.label)).toBeInTheDocument()
      unmount()
    }
  } finally {
    for (const [type, def] of Object.entries(originals)) Reflect.set(blockDefs, type, def)
  }
})
const siteAddressHintEn =
  "This address opens on this site, exactly as typed. For a link that follows the page language, choose Internal."
const siteAddressHintFr =
  "Cette adresse s’ouvre sur ce site, telle que saisie. Pour un lien qui suit la langue de la page, choisissez Interne."
function buttonWithLink(target: { type: "external" | "internal"; url?: string }) {
  return [
    {
      id: "a",
      label: "Go",
      link: target,
      variant: "primary" as const,
      enabled: true,
      withIcon: false,
    },
  ]
}
// The site owner types a path that starts with "/" under External.
test("buttons editor warns under an External address that starts with a slash and links it to the input", () => {
  const { unmount } = render(
    <NextIntlClientProvider locale="en" messages={en}>
      <ButtonsEditor value={buttonWithLink({ type: "external", url: "/contact" })} onChange={() => {}} />
    </NextIntlClientProvider>
  )
  const hint = screen.getByText(siteAddressHintEn)
  expect(screen.getByDisplayValue("/contact")).toHaveAttribute("aria-describedby", hint.id)
  unmount()
  for (const next of [
    { type: "external" as const, url: "https://example.com" },
    { type: "internal" as const },
  ]) {
    const view = render(
      <NextIntlClientProvider locale="en" messages={en}>
        <ButtonsEditor value={buttonWithLink(next)} onChange={() => {}} />
      </NextIntlClientProvider>
    )
    expect(screen.queryByText(siteAddressHintEn)).toBeNull()
    view.unmount()
  }
})
test("buttons editor shows the French warning text", () => {
  french(<ButtonsEditor value={buttonWithLink({ type: "external", url: "/contact" })} onChange={() => {}} />)
  expect(screen.getByText(siteAddressHintFr)).toBeInTheDocument()
})
test("link field warns under an External address that starts with a slash and links it to the input", () => {
  const renderLink = (value: unknown, messages = en, locale = "en") =>
    render(
      <NextIntlClientProvider locale={locale} messages={messages}>
        <ConfirmProvider>
          <GroupFields def={group({ href: link() })} value={{ href: value }} onChange={() => {}} locale="en" />
        </ConfirmProvider>
      </NextIntlClientProvider>
    )
  const first = renderLink({ type: "external", url: "/contact" })
  const hint = screen.getByText(siteAddressHintEn)
  expect(screen.getByDisplayValue("/contact")).toHaveAttribute("aria-describedby", hint.id)
  first.unmount()
  const second = renderLink({ type: "external", url: "https://example.com" })
  expect(screen.queryByText(siteAddressHintEn)).toBeNull()
  second.unmount()
  const third = renderLink({ type: "internal" })
  expect(screen.queryByText(siteAddressHintEn)).toBeNull()
  third.unmount()
  renderLink({ type: "external", url: "/contact" }, fr as typeof en, "fr")
  expect(screen.getByText(siteAddressHintFr)).toBeInTheDocument()
})
test("generic internal-link picker has a French default without menu overrides", () => {
  french(<LinkPagePicker value={undefined} locale="en" onChange={() => {}} />)
  expect(
    screen.getByRole("button", { name: /Sélectionner une page/ })
  ).toBeInTheDocument()
})

test("new button editable text follows content locale independently of admin language", () => {
  const onChange = vi.fn()
  render(
    <NextIntlClientProvider locale="en" messages={en}>
      <ButtonsEditor locale="fr" value={[]} onChange={onChange} />
    </NextIntlClientProvider>
  )
  fireEvent.click(screen.getByRole("button", { name: "Add button" }))
  expect(onChange.mock.calls[0][0][0].label).toBe("Bouton")
})
test("reference picker translates marked fallbacks and retains owner literal Untitled", () => {
  state.mode = "relations"
  french(
    <MultiRelationPicker
      pageTypes={["page"]}
      value={[]}
      onChange={() => {}}
      locale="en"
    />
  )
  expect(screen.getByRole("option", { name: /Sans titre/ })).toBeInTheDocument()
  expect(screen.getByRole("option", { name: /Untitled/ })).toBeInTheDocument()
})
test("email settings translates bundled and custom catalogue copy at the consumer", () => {
  state.mode = "email"
  french(
    <ConfirmProvider>
      <EmailSettings />
    </ConfirmProvider>
  )
  expect(
    screen.getAllByText("Envoi d’e-mails transactionnels avec Resend.").length
  ).toBeGreaterThan(0)
  expect(screen.getByText("Autres fournisseurs")).toBeInTheDocument()
  expect(screen.getByText("Owner words")).toBeInTheDocument()
  expect(
    screen.queryByRole("button", { name: "Ajouter un fournisseur d’e-mail" })
  ).not.toBeInTheDocument()
  expect(
    screen.queryByPlaceholderText("Rechercher un fournisseur")
  ).not.toBeInTheDocument()
})
test("dialog accessible Close default uses the admin language", () => {
  french(
    <Dialog open>
      <DialogContent aria-describedby={undefined}>
        <DialogTitle>Owner title</DialogTitle>
      </DialogContent>
    </Dialog>
  )
  expect(screen.getByRole("button", { name: "Fermer" })).toBeInTheDocument()
})

test("inline preview accessible field labels use admin French while keeping owner content", blockProfile([]), async () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  )
  french(
    <PageLivePreview
      pageType="page"
      title="Owner page"
      blocks={[
        {
          id: "block",
          type: formType,
          enabled: true,
          primary: {
            nameLabel: "Name", emailLabel: "Email", messageLabel: "Message",

            heading: JSON.stringify({
              type: "doc",
              content: [
                {
                  type: "paragraph",
                  content: [{ type: "text", text: "Owner title" }],
                },
              ],
            }),

          },

        },
      ]}
      locale="en"
      defaultLocale="en"
      selectedBlockId={null}
      onSelectBlock={() => {}}
      onSelectField={() => {}}
      onInlineEditCommit={() => {}}
      controlledInlineEnabled
    />
  )
  fireEvent.click(screen.getByText("Owner title"))
  expect(
    await screen.findByRole("textbox", { name: "Modifier Titre de section" })
  ).toHaveTextContent("Owner title")
  vi.unstubAllGlobals()
})
