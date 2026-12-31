import { act, fireEvent, waitFor } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { beforeEach, expect, test, vi } from "vitest"
import type { BlockBodyRendererProps } from "@/components/content-types"
import type { BlockBodyDoc } from "@/convex/lib/pages/blockBodyContent"
import type { Block } from "@/convex/lib/blocks"
import type { ListSetting } from "@/convex/lib/blocks/listSettings"
import { render } from "@/test-utils/admin-i18n"
import { HIDDEN_TAG, newest, POST_LIST_BLOCKS, POSTS } from "@/test-utils/post-lists"

const site = vi.hoisted(() => ({ query: vi.fn() }))
vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  const { POST_LIST_DEFS: definitions } = await import("@/test-utils/post-lists")
  return withFixtureBlocks(await importOriginal(), { definitions })
})
vi.mock("@/lib/preview-build-id", () => ({ PREVIEW_BUILD_ID: "test-build" }))
vi.mock("convex/react", () => ({
  useQuery: site.query,
  useQueries: (queries: Record<string, { query: unknown; args: unknown }>) => Object.fromEntries(Object.entries(queries).map(([key, { query, args }]) => [key, site.query(query, args)])),
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
}))
vi.mock("@/components/theme-provider", () => ({ ThemeProvider: ({ children }: { children: React.ReactNode }) => children }))
vi.mock("@/components/public/public-site-shell", () => ({ PublicSiteShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }))
vi.mock("@/components/blocks/block-registry", async (importOriginal) => {
  const { RENDERERS } = await import("@/test-utils/post-list-renderers")
  const original = await importOriginal<{ BLOCK_COMPONENTS: object }>()
  return { ...original, BLOCK_COMPONENTS: { ...original.BLOCK_COMPONENTS, ...Object.fromEntries(Object.entries(RENDERERS).map(([type, draw]) => [type, (block: never, ctx: never) => draw({ block, ctx })])) } }
})
import { LivePreviewFrameRuntime } from "./live-preview-frame-runtime"
import type { LiveFrameCallbacks, LiveFrameInput, LiveFrameWindow } from "./live-preview-frame-bridge"

beforeEach(() => {
  site.query.mockReset().mockImplementation((reference, args) => {
    if (args === "skip") return undefined
    const name = getFunctionName(reference)
    if (name === "cms/pages:getForEdit") return { page: { pageType: "page" } }
    if (name === "cms/settings:getSiteConfig") return { defaultLocale: "en", enabledLocales: ["en"], languageVersion: 2, timezone: "America/Montreal" }
    if (name === "cms/pages:getFirstPublishedAt") return null
    if (name === "cms/pages:getLocalizedPathsByIds") return Object.fromEntries(POSTS.en.map(({ pageId, href }) => [pageId, href]))
    if (name === "cms/listRows:postsForList") return { posts: POSTS.en.slice(0, args.setting.count), hasOlder: false }
    return {}
  })
})

const { block, list } = POST_LIST_BLOCKS[0]!
const withLists = (lists?: ListSetting[]) => [{ ...block, ...(lists && { lists }) }] as Block[]
const input: LiveFrameInput = {
  buildId: "test-build", sessionId: "session", pageId: "page", locale: "en", defaultLocale: "en", languageVersion: 2, pageType: "page",
  title: "News", blocks: withLists(), selectedBlockId: null, inlineEditingEnabled: true, mode: "light",
}
function open() {
  const callbacks = { selectBlock: vi.fn(), selectField: vi.fn(), commit: vi.fn(), change: vi.fn(), conflict: vi.fn(), save: vi.fn(), unavailable: vi.fn(), context: vi.fn() } satisfies LiveFrameCallbacks
  const view = render(<LivePreviewFrameRuntime identity={input} page={{ pageType: "page" } as BlockBodyDoc} config={{ defaultLocale: "en", enabledLocales: ["en"], languageVersion: 2 }} publicPath="/news" shell={{ header: null, footer: null }} />)
  const bridge = (window as LiveFrameWindow).__formulacmsLiveFrame!
  act(() => { bridge.connect(input, callbacks) })
  return { ...view, bridge, callbacks }
}

test("the live frame follows a choice that is not saved yet, and shows the rows by hand again without it", async () => {
  const { container, bridge, callbacks } = open()
  expect(container.innerHTML).toContain("Row by hand")
  act(() => { bridge.replaceInput({ ...input, blocks: withLists([newest(list, { count: 1 })]) }) })
  await waitFor(() => expect(container.innerHTML).toContain("How we tune a race car"))
  expect(container.innerHTML).not.toContain("Row by hand")
  expect(container.innerHTML).not.toContain("Rain tyres on Sunday")
  expect(container.querySelector(`a[href="/blog/tune"]`)).not.toBeNull()
  act(() => { bridge.replaceInput({ ...input, blocks: withLists([newest(list, { count: 3 })]) }) })
  await waitFor(() => expect(container.innerHTML).toContain("Rain tyres on Sunday"))
  // Another choice and a fixed text, also before a save.
  const places = [{ place: "readTime", shows: "fixed", value: "Read more" }]
  act(() => { bridge.replaceInput({ ...input, blocks: withLists([newest(list, { count: 3, show: "featuredFirst", places })]) }) })
  await waitFor(() => expect(container.innerHTML.split("Read more")).toHaveLength(4))
  expect(site.query).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ setting: expect.objectContaining({ show: "featuredFirst", tagId: HIDDEN_TAG }) }))
  act(() => { bridge.replaceInput({ ...input, blocks: withLists() }) })
  await waitFor(() => expect(container.innerHTML).toContain("Row by hand"))
  expect(container.innerHTML).not.toContain("Read more")
  expect(callbacks.commit).not.toHaveBeenCalled()
  expect(callbacks.change).not.toHaveBeenCalled()
  expect(callbacks.context).toHaveBeenLastCalledWith(true)
})

test("a click on a row made from a post selects its block, never a field of a row by hand", async () => {
  const { container, bridge, callbacks } = open()
  act(() => { bridge.replaceInput({ ...input, blocks: withLists([newest(list)]) }) })
  await waitFor(() => expect(container.innerHTML).toContain("How we tune a race car"))
  expect(container.querySelector("[data-preview-field^='items.']")).toBeNull()
  const title = [...container.querySelectorAll("h1,h2,h3,h4")].find((node) => node.textContent === "How we tune a race car")!
  fireEvent.click(title)
  expect(callbacks.selectField).not.toHaveBeenCalledWith(expect.objectContaining({ fieldPath: expect.stringMatching(/^items/) }), expect.anything())
  expect(container.querySelector("[contenteditable='true']")).toBeNull()
})
