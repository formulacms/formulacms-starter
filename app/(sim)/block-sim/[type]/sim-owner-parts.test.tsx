import { blockProfile } from "@/test-utils/block-profile"
import { act, forwardRef, type ReactNode } from "react"
import { hydrateRoot } from "react-dom/client"
import { renderToString } from "react-dom/server"
import { fireEvent, render, screen } from "@testing-library/react"
import { useQuery } from "convex/react"
import { makeFunctionReference } from "convex/server"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import type { Block } from "@/convex/lib/blocks"
import type { BlockRenderContext } from "@/lib/blocks/links"
import { useLiveData } from "@/lib/site/live-data"
import { createSampleBlock } from "@/lib/blocks/sample"
import { resolvePageOutline } from "@/lib/blocks/page-outline"
import { ContactFormClient } from "@/components/blocks/contact-form-client"
import { getPublicMessages } from "@/lib/i18n/public-messages"
import { fixtureCardsType } from "@/test-utils/fixture-blocks"
import { FixtureCards } from "@/test-utils/fixture-renderers"
vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  return withFixtureBlocks(await importOriginal())
})

const seatsOf = makeFunctionReference<"query", Record<string, never>, number>("bookings:seatsOf")
const Direct = () => <p>Seats: {useQuery(seatsOf, {})}</p>
const WithSample = () => <p>Seats: {useLiveData(seatsOf, {}, 12)}</p>
const Broken = (): ReactNode => { throw new Error("a fault of the owner") }
const Card = ({ children }: { children: ReactNode }) => <div data-card="">{children}</div>
const Slot = forwardRef<HTMLDivElement, { asChild?: boolean; children: ReactNode }>(
  function Slot({ children }, ref) { return <div ref={ref}>{children}</div> })
const parts = vi.hoisted(() => ({ drawn: null as ReactNode }))
vi.mock("@/components/blocks/block-sim-registry", () => ({
  BLOCK_SIM_COMPONENTS: {
    "fixture-cards": (block: Parameters<typeof FixtureCards>[0]["block"], ctx: BlockRenderContext) =>
      ctx.previewKitBlock!(<section><h2>Boat trips</h2><FixtureCards block={block} ctx={ctx} />{parts.drawn}</section>),
  },
}))
vi.mock("./sim-size-reporter", () => ({ SimSizeReporter: () => null }))
vi.mock("@/lib/i18n/admin-locale", () => ({ resolveAdminLocale: async () => language }))
vi.mock("@/lib/fonts", () => ({ fontClassName: "offline-font" }))
import SimLayout from "../../layout"
import { SimSampleFrame } from "./sim-sample-frame"

let language = "en"
beforeEach(() => { language = "en"; vi.spyOn(console, "error").mockImplementation(() => {}) })
afterEach(() => vi.restoreAllMocks())

/** The canvas inside the real providers of the layout, without its html and body. */
async function canvas(drawn: ReactNode) {
  parts.drawn = drawn
  const seed: Block = createSampleBlock(fixtureCardsType)
  const context = { locale: "en", defaultLocale: "en", pagePaths: {} }
  const layout = await SimLayout({ children: (
    <SimSampleFrame seed={seed} context={context} targets={[]}
      outline={resolvePageOutline({ blocks: [seed], locale: "en", mode: "section" })} />
  ) })
  return layout.props.children.props.children[1].props.children[0]
}

test("a part with a sample shows it in the Block editor, in the first HTML after hydration too", blockProfile([]), async () => {
  render(await canvas(<WithSample />))
  expect(screen.getByText("Seats: 12")).toBeInTheDocument()
  expect(screen.queryByText("No sample for this part")).toBeNull()
})

test.each([["a direct useQuery", <Direct key="d" />], ["another fault", <Broken key="b" />]] as const)(
  "%s: only this part shows the placeholder; the block, its texts and the parts beside it stay",
  blockProfile([]),
  async (_name, broken) => {
    const { container } = render(await canvas([<Card key="card"><p>In the card</p>{broken}</Card>, <WithSample key="s" />]))
    expect(screen.getAllByText("No sample for this part")).toHaveLength(1)
    expect(container.querySelector("[data-card]")).toHaveTextContent("In the card")
    expect(screen.getByRole("heading", { name: "Boat trips" })).toBeInTheDocument()
    expect(screen.getByText("Seats: 12")).toBeInTheDocument()
    // A text of the block still answers the click that opens its editor.
    const field = container.querySelector<HTMLElement>("[data-sim-field]")!
    fireEvent.click(field)
    expect(container.querySelector("[data-preview-inline-editor], [contenteditable]")).not.toBeNull()
  }
)

test("a failing part does not stop the page that the server sends", blockProfile([]), async () => {
  const drawn = await canvas(<Direct />)
  const host = document.createElement("div")
  document.body.append(host)
  host.innerHTML = renderToString(drawn)
  expect(host).toHaveTextContent("Boat trips")
  const root = await act(async () => hydrateRoot(host, drawn))
  expect(host).toHaveTextContent("No sample for this part")
  act(() => root.unmount())
  host.remove()
})

test("the placeholder speaks French, and a part that takes its child over keeps that child", blockProfile([]), async () => {
  language = "fr"
  render(await canvas([<Broken key="b" />, <Slot key="s" asChild><Card>Kept</Card></Slot>]))
  expect(screen.getByText("Aucun exemple pour cette partie")).toBeInTheDocument()
  expect(screen.getByText("Kept")).toBeInTheDocument()
})

test("the contact form is no part of the site owner: it is in the first HTML", blockProfile([]), async () => {
  const copy = { ...getPublicMessages("en").contactForm, submitLabel: "Send" }
  const html = renderToString(await canvas(<ContactFormClient locale="en" copy={copy} slots={{ submitLabel: "Send", thankYouMessage: "Thanks" }}
    thankYouMessage="Thanks" preview publicPath="#" blockKey="form" heading={<h2>Write to us</h2>} />))
  expect(html).toContain("Write to us")
})
