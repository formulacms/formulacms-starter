/// <reference types="vite/client" />
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { getFunctionName, makeFunctionReference } from "convex/server"
import { NextIntlClientProvider } from "next-intl"
import { useEffect, useState } from "react"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { api } from "@/convex/_generated/api"
import type { StoredBlock } from "@/convex/lib/blocks/keptFields"
import { panelBlocks, type NavItem } from "@/convex/lib/menu"
import schema from "@/convex/schema"
import { seedCommunityOwner } from "@/convexTestWithExplicitAdmin"
import en from "@/messages/admin/en.json"
import { convexTestWithAuth as convexTest } from "@/test-utils/convexAuthFixtures"
import { fixtureTicksDef, sentenceOf } from "@/test-utils/fixture-blocks"
import { toast } from "@/lib/toast"
import { EMPTY_SENTENCE } from "@/convex/lib/blocks/primitives"
import { MenuEditor } from "./menu-editor"

// The editor of the menu with the real functions behind it: what it shows is what they gave, and its Save is their Save.
const server = vi.hoisted(() => ({ call: {} as Record<"query" | "mutation", (reference: never, args: unknown) => Promise<unknown>>, saves: 0 }))
vi.mock("convex/react", () => {
  const NO_ARCHIVED = { status: "success", data: [] }
  const useQuery = (reference: never, args: unknown = {}) => {
    const [value, setValue] = useState<unknown>(), key = JSON.stringify(args), name = getFunctionName(reference), { saves } = server
    useEffect(() => {
      let stale = false
      if (key !== '"skip"') void server.call.query(makeFunctionReference(name) as never, JSON.parse(key)).then((next) => { if (!stale) setValue(next) }, () => {})
      return () => { stale = true }
    }, [name, key, saves])
    return key === '"skip"' ? undefined : value
  }
  return {
    useQuery, useQueries: () => ({}), useQuery_experimental: () => NO_ARCHIVED, useAction: () => vi.fn(), useConvex: () => ({ query: vi.fn() }),
    usePaginatedQuery: () => ({ results: [], status: "Exhausted", loadMore: vi.fn() }),
    useMutation: (reference: never) => async (args: unknown) => {
      const saved = await server.call.mutation(reference, args)
      server.saves += 1
      return saved
    },
  }
})
vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { fixtureTicksDef, sentenceOf, withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  const example = { ...fixtureTicksDef, preview: { primary: { newsLabel: "News", adultLabel: "I am 18", adultHelp: "", workshopsLabel: "Workshops", workshopsOptionForms: "Forms", workshopsOptionExports: "Exports", workshopsOptionA11y: "Access", termsLabel: sentenceOf("I agree."), sendText: "Send" } } }
  return withFixtureBlocks(await importOriginal(), { definitions: { [example.type]: example } })
})
// The picker offers the block.
vi.mock("@/lib/blocks/builder", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/blocks/builder")>()
  return { ...actual, readBlockMetadata: (type: string) => actual.readBlockMetadata(type === "fixture-ticks" ? "rich-text" : type) }
})
vi.mock("@/components/admin/admin-module-state-provider", async (importOriginal) => ({ ...await importOriginal<object>(), useBlockModuleAvailability: () => ({ form: true }) }))
vi.mock("@/components/admin/use-resilient-query", () => ({ useResilientQuery: () => ({ data: { installedTypes: [fixtureTicksDef.type] } }) }))
vi.mock("@/components/admin/blocks/block-states", async (importOriginal) => ({ ...await importOriginal<object>(), useBlockStates: () => ({ states: {}, asked: true }) }))
vi.mock("@/components/providers/confirm-provider", () => ({ useConfirm: () => async () => true, usePrompt: () => async () => null }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("./menu-blocks-preview", () => ({ MenuBlocksPreview: () => null }))
// TipTap writes the same documents; a plain field is enough to write a sentence.
vi.mock("@/components/admin/rich-text-editor", () => ({
  RichTextEditor: ({ label, value, onChange }: { label?: string; value: string; onChange: (json: string) => void }) => <textarea aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} />,
}))

const OWNER = { subject: "menu-owner", tokenIdentifier: "menu-owner" }
const ticks = (id: string, sentence: string): StoredBlock => ({ id, type: fixtureTicksDef.type, enabled: true, primary: { newsLabel: "News", adultLabel: "I am 18", adultHelp: "", workshopsLabel: "Workshops", workshopsOptionForms: "Forms", workshopsOptionExports: "Exports", workshopsOptionA11y: "Access", termsLabel: sentence, sendText: "Send" } })
const english = sentenceOf("I agree."), french = sentenceOf("J’accepte.")

beforeEach(() => { server.saves = 0; Element.prototype.scrollIntoView ??= vi.fn() })
afterEach(() => { vi.mocked(toast.error).mockReset(); vi.mocked(toast.success).mockReset() })

async function editor(nav: NavItem[]) {
  const t = convexTest(schema, import.meta.glob("../../../convex/**/*.ts"))
  await seedCommunityOwner(t, OWNER)
  await t.run(async (ctx) => {
    await ctx.db.insert("siteSettings", { siteName: "Menus", siteUrl: "", defaultLocale: "en", enabledLocales: ["en", "fr"], updatedAt: 1 })
    await ctx.db.insert("pagePublicationCutover", { key: "published-snapshot-v1", phase: "legacy", revision: 1, updatedAt: 1 })
    await ctx.db.insert("cmsModuleState", { key: "owner", configurationVersion: 1, enabledModules: ["email", "inbox", "form"].map((moduleId) => ({ moduleId, configVersion: 1, enabledAt: 1 })) })
    await ctx.db.insert("menus", { slug: "primary", nav, updatedAt: 1 })
  })
  const owner = t.withIdentity(OWNER)
  server.call = owner as never
  render(<NextIntlClientProvider locale="en" messages={en}><MenuEditor slug="primary" /></NextIntlClientProvider>)
  fireEvent.click(await screen.findByRole("tab", { name: "FR — Edit Français" }))
  return {
    copy: async () => {
      fireEvent.keyDown(screen.getByRole("button", { name: "Copy from…" }), { key: "ArrowDown" })
      await act(async () => { fireEvent.click(screen.getByRole("menuitem", { name: "Copy from EN" })) })
    },
    save: async () => { await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save menu" })) }) },
    /** What a visitor gets. */
    shown: async (locale: string) => {
      const { languageVersion } = await t.query(api.cms.settings.getSiteConfig, {})
      return (await t.query(api.cms.menus.getWithResolvedLinks, { slug: "primary", locale, languageVersion }))!.nav.map(({ panel }) => panelBlocks(panel)?.map(({ primary }) => (primary as { termsLabel: string }).termsLabel))
    },
  }
}
const item = (id: string, name: string, blocks?: Record<string, StoredBlock[]>): NavItem => ({ id, label: { en: name, fr: `${name} FR` }, panel: { columns: 1, sections: [], ...(blocks && { blocks }) } })
/** The field of the sentence that the editor went to. */
const emptyField = () => waitFor(() => {
  const field = document.activeElement?.closest<HTMLElement>("[data-block-field-path]")
  expect(field?.dataset.blockFieldPath).toBe("primary.termsLabel")
  return within(field!).getByRole("textbox")
})

test("a menu copied from another language asks for the sentence of each consent, and only the sentence of its own language is published", async () => {
  const { copy, save, shown } = await editor([item("quote", "Quote", { en: [ticks("form", english)] })])
  await copy()
  await save()
  expect([vi.mocked(toast.error).mock.calls.length, server.saves]).toEqual([1, 0])
  expect(vi.mocked(toast.error).mock.calls[0]![0]).toContain("Terms Label is required")
  // The closed item opens, its block opens, and the field has the focus.
  fireEvent.change(await emptyField(), { target: { value: french } })
  await save()
  await waitFor(() => expect(server.saves).toBe(1))
  expect([await shown("en"), await shown("fr")]).toEqual([[[english]], [[french]]])
  // A later copy brings the other words again and leaves the French sentence.
  await copy()
  await save()
  await waitFor(() => expect(server.saves).toBe(2))
  expect(await shown("fr")).toEqual([[french]])
})

test("the server asks for the sentence too, and a block that is added in the other language starts without one", async () => {
  const { save } = await editor([item("quote", "Quote", { en: [ticks("form", english)] })])
  await expect(server.call.mutation(api.cms.menus.saveCanonical as never, { slug: "primary", locale: "fr", nav: [item("quote", "Quote", { en: [ticks("form", english)], fr: [ticks("form", EMPTY_SENTENCE)] })] })).rejects.toThrow("MENU_BLOCK_INCOMPLETE")
  fireEvent.click(screen.getByRole("button", { name: en.menus.navigationItem.expand }))
  fireEvent.click(screen.getByRole("button", { name: "Add block" }))
  fireEvent.click((await screen.findAllByRole("button", { name: /^Add example/ }))[0]!)
  await save()
  expect([vi.mocked(toast.error).mock.calls.length, server.saves]).toEqual([1, 0])
  expect(await emptyField()).toBeInTheDocument()
})
