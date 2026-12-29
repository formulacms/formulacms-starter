import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import { blockDefs, installedBlockDefs, type Block } from "@/convex/lib/blocks"
import { group, link, list, text } from "@/convex/lib/blocks/primitives"
import { render } from "@/test-utils/admin-i18n"
import { blockProfile, createInstalledSampleBlock } from "@/test-utils/block-profile"
import { fixtureCardsType } from "@/test-utils/fixture-blocks"
import type { Page } from "./page-editor/lib/types"

// "Go to field" in the real page editor with the real form: only the preview is
// left out. The site has a Hero and a section of its own with a list in a list.
vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  return withFixtureBlocks(await importOriginal())
})
vi.mock("@/lib/blocks/builder", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/blocks/builder")>()
  return { ...actual, readBlockMetadata: (type: string) => type === "fixture-cards"
    ? { ...actual.readBlockMetadata("hero")!, label: "Food menu", description: "Food" }
    : actual.readBlockMetadata(type) }
})
const convex = vi.hoisted(() => ({ query: async () => [] }))
vi.mock("convex/react", async () => (await import("@/test-utils/convex-query-experimental")).withQueryExperimental({
  useAction: () => vi.fn(),
  useConvex: () => convex,
  useMutation: () => vi.fn(async () => ({ status: "acquired", updatedAt: 101, generation: 1 })),
  useQuery: (reference: unknown) => {
    const name = getFunctionName(reference as never)
    if (name === "cms/owner:getOwnerSession") return { ownerId: "owner-1", role: "admin" }
    if (name === "cms/settings:getSiteConfig") return { defaultLocale: "en", enabledLocales: ["en"], timezone: "UTC" }
    if (name === "cms/pages:getPrePublishChecklist") return { canPublish: true, blockers: [], warnings: [] }
    if (name === "cms/pages:getPageEditorLock") return { status: "available" }
    if (name === "cms/blocks:getPresentationCatalog") return { installedTypes: ["hero"], entries: [] }
    if (["cms/pages:listActiveEditors", "cms/blocks:getArchivedBlockTypes"].includes(name)) return []
    return undefined
  },
  useQueries: (queries: Record<string, unknown>) =>
    Object.keys(queries).length ? { checklist: { canPublish: true, blockers: [], warnings: [] } } : {},
}))
vi.mock("next/navigation", () => ({
  notFound: vi.fn(),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
}))
vi.mock("@/app/(core)/admin/(authenticated)/pages/actions", () => ({
  revalidatePagePaths: vi.fn(async () => undefined),
}))
vi.mock("@/components/providers/confirm-provider", () => ({
  useConfirm: () => vi.fn(async () => true),
  usePrompt: () => vi.fn(async () => null),
}))
vi.mock("@/components/admin/command-palette", () => ({ useRegisterAdminCommands: () => {} }))
vi.mock("./page-live-preview", () => ({ PageLivePreview: () => null }))
vi.mock("./contributions/history", () => ({ ADMIN_HISTORY_BROWSER_BINDING: { PanelSlot: () => null } }))

import { PageEditor } from "./page-editor"

const original = blockDefs[fixtureCardsType as never] as object
const foodMenu = {
  ...original,
  labels: { en: { label: "Food menu", description: "Food" }, fr: { label: "Carte", description: "Carte" } },
  fieldLabels: {
    "primary.groups[].dishes": { en: "Dishes", fr: "Plats" },
    "primary.groups[].dishes[].name": { en: "Dish", fr: "Plat" },
  },
  primary: group({
    order: link(),
    groups: list(group({ name: text(), dishes: list(group({ name: text(), price: text().optional() })) })),
  }),
  items: undefined,
}
beforeEach(() => {
  // jsdom has no layout: the builder scrolls the selected row into view.
  Element.prototype.scrollIntoView = vi.fn()
  window.localStorage.clear()
  window.sessionStorage.clear()
  for (const defs of [blockDefs, installedBlockDefs]) Reflect.set(defs, fixtureCardsType, foodMenu)
})
afterEach(() => {
  cleanup()
  for (const defs of [blockDefs, installedBlockDefs]) Reflect.set(defs, fixtureCardsType, original)
})

type Dish = { itemId: string; name: string; price: string }
type Menu = { id: string; type: string; enabled: boolean; primary: { order: unknown; groups: Array<{ itemId: string; name: string; dishes: Dish[] }> } }
const dish = (itemId: string, name: string): Dish => ({ itemId, name, price: "$1" })
const menu = (change?: (block: Menu) => void) => {
  const block: Menu = { id: "food", type: fixtureCardsType, enabled: true, primary: {
    order: { type: "external", url: "https://owner.test/order" },
    groups: [
      { itemId: "g1", name: "Starters", dishes: [dish("a", "Soup"), dish("b", "Beets")] },
      { itemId: "g2", name: "Mains", dishes: [dish("c", "Duck"), dish("d", "Rice")] },
    ],
  } }
  change?.(block)
  return block as unknown as Block
}
type HeroValues = { primary: Record<string, unknown>; items: unknown[] }
const hero = (change?: (block: HeroValues) => void) => {
  const block = { ...createInstalledSampleBlock("hero"), id: "hero-1" }
  change?.(block as unknown as HeroValues)
  return block as Block
}

function mount(blocks: Block[]) {
  const { container } = render(
    <PageEditor
      page={{
        _id: "page-1" as Id<"pages">, _creationTime: 1, slug: "about", localizedSlugs: {}, pageType: "page",
        status: "draft", createdAt: 100, updatedAt: 100, createdBy: "owner-1",
        content: { en: { title: "About", blocks } },
      } as Page}
      hasStaging={false}
      stagingUpdatedAt={undefined}
      requestedLocale="en"
      publication={{
        authority: "snapshot_active", lifecycleGeneration: 3, sharedDraftGeneration: 4,
        locales: [{ locale: "en", state: "draft", draftGeneration: 2, publicGeneration: 1, releaseGeneration: 1 }],
      }}
    />,
    { locale: "en" }
  )
  return within(container.querySelector("header")!)
}

const field = (path: string) => document.querySelector<HTMLElement>(`[data-block-field-path="${path}"]`)
const box = (path: string) => {
  const at = field(path)!
  return at.matches("input") ? at : at.querySelector("input")!
}
const empty = (path: string) => fireEvent.change(box(path), { target: { value: "" } })
const linkType = (path: string, value: string) =>
  fireEvent.change(field(path)!.querySelector("select")!, { target: { value } })
const open = (name: RegExp) =>
  fireEvent.click(screen.getAllByRole("button", { name }).find((button) => button.hasAttribute("aria-expanded"))!)
const report = () => screen.queryByRole("dialog", { name: "Page readiness" })

type Case = {
  editor: string
  blocks: () => Block[]
  edit?: () => void
  /** The field that gets the cursor. */
  path: string
  /** Its control with the cursor, when it is not the text box of the field. */
  control?: () => HTMLElement
  /** Only a warning: the header names what stops Publish, the panel names both. */
  warns?: true
}
const cases: Case[] = [
  {
    editor: "empties a text in a list in a list, then closes the block",
    blocks: () => [hero(), menu()],
    edit: () => {
      open(/^Food menu/)
      empty("primary.groups.1.dishes.1.name")
      open(/^Hero/)
      expect(field("primary.groups.1.dishes.1.name")).toBeNull()
    },
    path: "primary.groups.1.dishes.1.name",
  },
  {
    editor: "adds a row and leaves it empty",
    blocks: () => [hero(), menu()],
    edit: () => {
      open(/^Food menu/)
      fireEvent.click(within(field("primary.groups.0.dishes.0.name")!.closest<HTMLElement>("div.border")!.parentElement!.parentElement!)
        .getByRole("button", { name: "Add item" }))
    },
    path: "primary.groups.0.dishes.2.name",
  },
  {
    editor: "adds a block and empties a field before the first Save",
    blocks: () => [],
    edit: () => {
      fireEvent.click(screen.getByRole("button", { name: /^Add example.*Hero/ }))
      empty("items.0.label")
    },
    path: "items.0.label",
  },
  {
    editor: "empties the Eyebrow of a saved Hero",
    blocks: () => [hero(), menu()],
    edit: () => {
      open(/^Hero/)
      empty("primary.eyebrow")
      open(/^Food menu/)
    },
    path: "primary.eyebrow",
    warns: true,
  },
  {
    editor: "saved a Hero without an Eyebrow",
    blocks: () => [menu(), hero((block) => { delete block.primary.eyebrow })],
    path: "primary.eyebrow",
    warns: true,
  },
  {
    editor: "has a group without a dish",
    blocks: () => [hero(), menu((block) => { block.primary.groups[1].dishes = [] })],
    path: "primary.groups.1.dishes",
    control: () => within(field("primary.groups.1.dishes")!).getByRole("button", { name: "Add item" }),
  },
  {
    editor: "has a Hero without a button",
    blocks: () => [menu(), hero((block) => { block.items = [] })],
    path: "items",
    control: () => screen.getByRole("button", { name: "Add button" }),
  },
  {
    editor: "empties a row and moves it up",
    blocks: () => [hero(), menu()],
    edit: () => {
      open(/^Food menu/)
      empty("primary.groups.0.dishes.1.name")
      fireEvent.click(screen.getAllByRole("button", { name: "Move Dishes 2 up" })[0])
    },
    path: "primary.groups.0.dishes.0.name",
  },
  {
    editor: "clears the name of a button that has a destination",
    blocks: () => [hero(), menu()],
    edit: () => {
      open(/^Hero/)
      empty("items.0.label")
    },
    path: "items.0.label",
  },
  {
    editor: "clears the name of a link that has a destination",
    blocks: () => [hero(), menu()],
    edit: () => {
      open(/^Hero/)
      empty("primary.eyebrowLinkLabel")
    },
    path: "primary.eyebrowLinkLabel",
    warns: true,
  },
  {
    editor: "links a button to a page and chooses none",
    blocks: () => [hero(), menu()],
    edit: () => {
      open(/^Hero/)
      linkType("items.1.link", "internal")
    },
    path: "items.1.link",
    control: () => screen.getByRole("combobox", { name: "Button 2 internal page" }),
  },
  {
    editor: "links a button to an anchor and names none",
    blocks: () => [hero(), menu()],
    edit: () => {
      open(/^Hero/)
      linkType("items.1.link", "anchor")
    },
    path: "items.1.link",
  },
  {
    editor: "links a link field to a page and chooses none",
    blocks: () => [hero(), menu()],
    edit: () => {
      open(/^Food menu/)
      linkType("primary.order", "internal")
    },
    path: "primary.order",
    control: () => within(field("primary.order")!).getByRole("button", { name: /^Select/ }),
  },
  {
    editor: "links a link field to an anchor and names none",
    blocks: () => [hero(), menu()],
    edit: () => {
      open(/^Food menu/)
      linkType("primary.order", "anchor")
    },
    path: "primary.order",
  },
]

test.each(cases.flatMap((entry) => (entry.warns ? ["panel"] as const : ["header", "panel"] as const).map((from) => [entry.editor, from, entry] as const)))(
  "an editor who %s gets the cursor there (button in the %s)",
  blockProfile(["hero"]),
  async (_editor, from, { blocks, edit, path, control }) => {
    const header = mount(blocks())
    edit?.()
    if (from === "header") fireEvent.click(header.getByRole("button", { name: "Go to field" }))
    else {
      fireEvent.click(header.getByRole("button", { name: /Page readiness/ }))
      fireEvent.click(within(report()!).getByRole("button", { name: /^Go to field: / }))
    }
    // At once: a refused jump of the header opens the report instead.
    if (from === "header") expect(report()).toBeNull()
    await waitFor(() => expect(control ? control() : box(path)).toHaveFocus())
    expect(document.activeElement!.closest<HTMLElement>("[data-block-field-path]")!.dataset.blockFieldPath).toBe(path)
    await act(async () => {})
    expect(report()).toBeNull()
  }
)
