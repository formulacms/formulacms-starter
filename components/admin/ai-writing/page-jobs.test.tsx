import { articleType, bannerType } from "@/test-utils/screen-blocks"
vi.mock("@/convex/lib/blocks", async (importOriginal) =>
  (await import("@/test-utils/screen-blocks")).withScreenBlocks(await importOriginal()))
vi.mock("@/lib/blocks/builder", async (importOriginal) =>
  (await import("@/test-utils/screen-blocks")).withScreenMetadata(await importOriginal()))
import { adminDateTimeFormats } from "@/lib/i18n/time-preferences"
import {
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { ConvexError } from "convex/values"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, describe, expect, test, vi } from "vitest"
import { blockProfile } from "@/test-utils/block-profile"

// The local job server actions are fakes: the screens decide the route.
vi.mock("@/app/(core)/admin/(authenticated)/pages/local-ai-job-actions", () => ({
  startLocalPageJob: vi.fn(),
  resumeLocalPageJob: vi.fn(),
  generatePageOutlineLocal: vi.fn(),
}))
import { resumeLocalPageJob } from "@/app/(core)/admin/(authenticated)/pages/local-ai-job-actions"
import en from "../../../messages/admin/en.json"
import fr from "../../../messages/admin/fr.json"
import {
  LocalRouteProvider,
  PageJobCard,
  pageJobCardId,
  RunningJobNotice,
  usePageJobState,
  type PageJob,
} from "./page-jobs"

const mocks = vi.hoisted(() => ({
  data: {} as Record<string, unknown>,
  queryArgs: [] as [string, unknown][],
  mutations: {} as Record<string, ReturnType<typeof vi.fn>>,
  confirm: vi.fn(),
  push: vi.fn(),
  toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }),
}))

vi.mock("convex/react", () => ({
  useQueries: (request: Record<string, { query: unknown; args: unknown }>) =>
    Object.fromEntries(
      Object.entries(request).map(([key, { query, args }]) => {
        const name = getFunctionName(query as never)
        mocks.queryArgs.push([name, args])
        return [key, mocks.data[name]]
      })
    ),
  // The status read goes through useResilientQuery (B162): an Error is
  // `status: "error"`, undefined and "skip" are pending.
  useQuery_experimental: ({ query, args }: { query: unknown; args: unknown }) => {
    if (args === "skip") return { status: "pending" }
    const name = getFunctionName(query as never)
    mocks.queryArgs.push([name, args])
    const data = mocks.data[name]
    if (data instanceof Error) return { status: "error", error: data }
    return data === undefined ? { status: "pending" } : { status: "success", data }
  },
  useMutation: (reference: unknown) => {
    const name = getFunctionName(reference as never)
    return (mocks.mutations[name] ??= vi.fn())
  },
}))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }))
vi.mock("sonner", () => ({ toast: mocks.toast }))
vi.mock("@/components/providers/confirm-provider", () => ({
  useConfirm: () => mocks.confirm,
}))

const unit = (
  index: number,
  state: PageJob["units"][number]["state"],
  reused = false
): PageJob["units"][number] => ({
  index,
  kind: "write",
  blockType: bannerType,
  purpose: `Purpose ${index + 1}`,
  state,
  reused,
  costMicros: 0,
})

const DAY = 24 * 60 * 60 * 1000

function makeJob(over: Partial<PageJob> = {}): PageJob {
  return {
    jobId: "job-1" as PageJob["jobId"],
    kind: "write",
    title: "About us",
    locale: "en",
    state: "running",
    pageId: "page-1" as PageJob["pageId"],
    estimateMicros: 0,
    costMicros: 0,
    createdAt: 0,
    // Far from expiry: the deadline line is plain text, not the amber notice.
    expiresAt: Date.now() + 5 * DAY,
    reusedCount: 0,
    canResume: false,
    resumeEstimateMicros: 0,
    dismissMovesPageToTrash: true,
    month: { spentMicros: 0, reservedMicros: 0, capMicros: 0, status: "below" },
    units: [unit(0, "saved"), unit(1, "inProgress"), unit(2, "waiting")],
    ...over,
  }
}

const RESULT = {
  jobId: "job-1",
  pageId: "page-9",
  title: "About us",
  locale: "en",
  pageAvailable: true,
  sections: [
    {
      index: 0,
      blockType: bannerType,
      purpose: "Open with who we are",
      fields: [
        { label: "Eyebrow", text: "A studio that sweats the details." },
        { label: "Description", text: "Calm, fast websites." },
      ],
    },
    {
      index: 2,
      blockType: articleType,
      purpose: "Answer common questions",
      fields: [{ label: "Body", text: "How long does a site take?" }],
    },
    {
      index: 5,
      blockType: articleType,
      purpose: "Close with an invitation",
      fields: [{ label: "Body", text: "Let’s talk about your site." }],
    },
  ],
}

function renderCard(
  job: PageJob,
  options: {
    otherJobActive?: boolean
    onFinish?: () => void
    locale?: "en" | "fr"
  } = {}
) {
  const locale = options.locale ?? "en"
  return render(
    <NextIntlClientProvider timeZone="America/Toronto" formats={adminDateTimeFormats({ clock: "h23", dateStyle: "medium" })}
      locale={locale}
      messages={locale === "fr" ? fr : en}
    >
      <PageJobCard
        job={job}
        otherJobActive={options.otherJobActive ?? false}
        onFinish={options.onFinish}
      />
    </NextIntlClientProvider>
  )
}

const mutation = (name: string) => (mocks.mutations[name] ??= vi.fn())
const buttonNames = () =>
  within(screen.getByTestId("job-progress"))
    .queryAllByRole("button")
    .map((button) => button.textContent)

beforeEach(() => {
  vi.clearAllMocks()
  mocks.data = { "cms/aiJobs:pageJobResult": RESULT }
  mocks.queryArgs.length = 0
  mocks.mutations = {}
  mocks.confirm.mockResolvedValue(true)
})

describe("PageJobCard states", () => {
  test.each([
    ["running", "Running", ["Cancel"]],
    ["canceling", "Finishing the current unit…", ["Cancel"]],
    ["canceled", "Canceled", ["Resume", "Dismiss"]],
    ["failed", "Failed", ["Resume", "Dismiss"]],
    ["capped", "Failed", ["Resume", "Dismiss"]],
    ["done", "Done", ["Review blocks"]],
    ["expired", "Expired · saved results are gone", ["Dismiss"]],
  ] as const)("%s shows %s and its buttons", (state, status, buttons) => {
    renderCard(makeJob({ state }))
    expect(screen.getByRole("status")).toHaveTextContent(status)
    expect(buttonNames()).toEqual(buttons)
    if (state === "canceling")
      expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled()
    if (state === "running")
      expect(screen.getByRole("button", { name: "Cancel" })).toBeEnabled()
  })

  test("counts saved units, fills the bar and labels each unit", () => {
    renderCard(
      makeJob({
        state: "failed",
        failedIndex: 2,
        reusedCount: 1,
        units: [
          unit(0, "saved", true),
          unit(1, "saved"),
          unit(2, "failed"),
          unit(3, "waiting"),
        ],
      })
    )
    expect(screen.getByTestId("job-count")).toHaveTextContent("2 of 4 blocks")
    expect(
      screen.getByRole("progressbar", { name: "Saved units" })
    ).toHaveAttribute("aria-valuenow", "50")
    expect(screen.getByTestId("reused")).toHaveTextContent(
      "1 saved unit reused"
    )
    const rows = within(screen.getByRole("list", { name: "Saved results" }))
      .getAllByRole("listitem")
      .map((row) => row.textContent)
    expect(rows).toEqual([
      "Block 1 · Purpose 1Reused",
      "Block 2 · Purpose 2Saved",
      "Block 3 · Purpose 3Failed",
      "Block 4 · Purpose 4Waiting",
    ])
  })

  test("shows In progress for the unit being written and no reused line at zero", () => {
    renderCard(makeJob())
    expect(screen.getByText("In progress")).toBeInTheDocument()
    expect(screen.queryByTestId("reused")).not.toBeInTheDocument()
  })

  test("pluralizes the reused line", () => {
    renderCard(makeJob({ state: "canceled", reusedCount: 3 }))
    expect(screen.getByTestId("reused")).toHaveTextContent(
      "3 saved units reused"
    )
  })

  test("an expired job has no unit list and only Dismiss", () => {
    renderCard(makeJob({ state: "expired", units: [] }))
    expect(
      screen.queryByRole("list", { name: "Saved results" })
    ).not.toBeInTheDocument()
    expect(buttonNames()).toEqual(["Dismiss"])
  })
})

describe("PageJobCard actions", () => {
  test("Cancel and Resume call their mutations with the job id", async () => {
    const view = renderCard(makeJob())
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    expect(mutation("cms/aiJobs:cancelPageJob")).toHaveBeenCalledWith({
      jobId: "job-1",
    })
    view.unmount()
    renderCard(makeJob({ state: "canceled", canResume: true }))
    fireEvent.click(screen.getByRole("button", { name: "Resume" }))
    expect(mutation("cms/aiJobs:resumePageJob")).toHaveBeenCalledWith({
      jobId: "job-1",
    })
    await waitFor(() => expect(mocks.toast.error).not.toHaveBeenCalled())
  })

  test("Resume is disabled while another job is active", () => {
    renderCard(makeJob({ state: "failed" }), { otherJobActive: true })
    expect(screen.getByRole("button", { name: "Resume" })).toBeDisabled()
    expect(screen.queryByTestId("resume-finish-setup")).toBeNull()
  })

  test.each(["en", "fr"] as const)(
    "while the AI key is gone (%s), Resume is disabled with its reason and the link to Settings › AI; the deadline stays",
    (locale) => {
      const messages = (locale === "fr" ? fr : en).pages.aiWrite.job
      renderCard(
        makeJob({ state: "canceled", resumeBlockedBy: "ai_not_ready" }),
        { locale }
      )
      const resume = screen.getByRole("button", { name: messages.resume })
      expect(resume).toBeDisabled()
      expect(resume).toHaveAccessibleDescription(messages.resumeNeedsKey)
      const link = screen.getByTestId("resume-finish-setup")
      expect(link).toHaveTextContent(messages.resumeNeedsKey)
      expect(link).toHaveAttribute("href", "/admin/settings/ai")
      expect(screen.getByTestId("job-deadline")).toBeInTheDocument()
      fireEvent.click(resume)
      expect(mutation("cms/aiJobs:resumePageJob")).not.toHaveBeenCalled()
    }
  )

  test("without a blocked reason Resume stays enabled and shows no reason line", () => {
    renderCard(makeJob({ state: "canceled", canResume: true }))
    const resume = screen.getByRole("button", { name: "Resume" })
    expect(resume).toBeEnabled()
    expect(resume).not.toHaveAttribute("aria-describedby")
    expect(screen.queryByTestId("resume-finish-setup")).toBeNull()
  })

  test("a failed Cancel or Resume shows the generic error toast, never the server text", async () => {
    mutation("cms/aiJobs:resumePageJob").mockRejectedValue(
      new Error("provider said no")
    )
    renderCard(makeJob({ state: "canceled", canResume: true }))
    fireEvent.click(screen.getByRole("button", { name: "Resume" }))
    await waitFor(() =>
      expect(mocks.toast.error).toHaveBeenCalledWith(
        "Something went wrong. Try again."
      )
    )
  })
})

describe("Review list", () => {
  test("opening the review subscribes to the result, ticks every section and clears nothing", () => {
    renderCard(makeJob({ state: "done" }))
    const review = screen.getByRole("button", { name: "Review blocks" })
    expect(review).toHaveAttribute("aria-expanded", "false")
    fireEvent.click(review)
    expect(review).toHaveAttribute("aria-expanded", "true")
    expect(mocks.queryArgs).toContainEqual([
      "cms/aiJobs:pageJobResult",
      { jobId: "job-1" },
    ])
    expect(screen.getByText("Blocks to review")).toBeInTheDocument()
    expect(screen.getByTestId("review-meta")).toHaveTextContent(
      "About us · Draft · English"
    )
    for (const box of screen.getAllByRole("checkbox")) expect(box).toBeChecked()
    expect(screen.getByLabelText("Banner")).toBeChecked()
    expect(
      screen.getAllByTestId("review-text").map((p) => p.textContent)
    ).toEqual([
      "A studio that sweats the details.",
      "Calm, fast websites.",
      "How long does a site take?",
      "Let’s talk about your site.",
    ])
    expect(
      screen.getByRole("button", { name: "Accept chosen (3)" })
    ).toBeEnabled()
    expect(
      Object.values(mocks.mutations).every((fn) => fn.mock.calls.length === 0)
    ).toBe(true)
  })

  test("without the wizard's footer the review's buttons stay inside the review list", () => {
    renderCard(makeJob({ state: "done" }))
    fireEvent.click(screen.getByRole("button", { name: "Review blocks" }))
    const list = screen.getByTestId("review-list")
    expect(list).toContainElement(screen.getByTestId("accept-chosen"))
    expect(list).toContainElement(screen.getByTestId("dismiss-all"))
  })

  // The editor's first tab falls back to the admin language without ?locale=.
  test.each([
    ["en", "fr"],
    ["fr", "en"],
    ["fr", "fr"],
  ] as const)("Accept opens the editor on the job language (job %s, admin %s; the job carries no content type, so every content type shares this path)", async (jobLocale, adminLocale) => {
    mocks.data["cms/aiJobs:pageJobResult"] = { ...RESULT, locale: jobLocale }
    mutation("cms/aiJobs:acceptPageJob").mockResolvedValue({ pageId: "page-9", saved: 2 })
    renderCard(makeJob({ state: "done", locale: jobLocale }), { locale: adminLocale })
    fireEvent.click(screen.getByRole("button", { name: adminLocale === "fr" ? "Relire les blocs" : "Review blocks" }))
    fireEvent.click(screen.getByRole("button", { name: adminLocale === "fr" ? /^Accepter/ : /^Accept chosen/ }))
    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith(`/admin/pages/page-9?locale=${jobLocale}`)
    )
  })

  test("Accept sends the ticked section indexes, toasts and opens the editor", async () => {
    const onFinish = vi.fn()
    mutation("cms/aiJobs:acceptPageJob").mockResolvedValue({
      pageId: "page-9",
      saved: 2,
    })
    renderCard(makeJob({ state: "done" }), { onFinish })
    fireEvent.click(screen.getByRole("button", { name: "Review blocks" }))
    const boxes = screen.getAllByRole("checkbox")
    // Untick the last, then the first, then tick the first again.
    fireEvent.click(boxes[2]!)
    fireEvent.click(boxes[0]!)
    fireEvent.click(boxes[0]!)
    fireEvent.click(screen.getByRole("button", { name: "Accept chosen (2)" }))
    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith("/admin/pages/page-9?locale=en")
    )
    expect(mutation("cms/aiJobs:acceptPageJob")).toHaveBeenCalledWith({
      jobId: "job-1",
      chosen: [0, 2],
    })
    expect(mocks.toast.success).toHaveBeenCalledWith(
      "Saved to your draft. Nothing is published."
    )
    expect(onFinish).toHaveBeenCalled()
  })

  test("Accept chosen is disabled with nothing ticked", () => {
    renderCard(makeJob({ state: "done" }))
    fireEvent.click(screen.getByRole("button", { name: "Review blocks" }))
    for (const box of screen.getAllByRole("checkbox")) fireEvent.click(box)
    expect(
      screen.getByRole("button", { name: "Accept chosen (0)" })
    ).toBeDisabled()
  })

  // fix10: two rows of one block type get distinct checkbox names (accessibility).
  test.each([
    ["en", "Review blocks", "Section {n}: "],
    ["fr", "Relire les blocs", "Section {n} : "],
  ] as const)("%s names each review checkbox by its section and block", (locale, review, prefix) => {
    const type = RESULT.sections[0]!.blockType
    mocks.data["cms/aiJobs:pageJobResult"] = {
      ...RESULT,
      sections: [RESULT.sections[0], { ...RESULT.sections[1], blockType: type }],
    }
    renderCard(makeJob({ state: "done" }), { locale })
    fireEvent.click(screen.getByRole("button", { name: review }))
    const rows = screen.getAllByTestId("review-row")
    // The row title is the translated block name; both rows show the same one.
    const titles = rows.map((row) => row.querySelector("label")!.textContent!)
    expect(titles[0]).toBe(titles[1])
    const names = [`${prefix.replace("{n}", "1")}${titles[0]}`, `${prefix.replace("{n}", "3")}${titles[1]}`]
    expect(new Set(names).size).toBe(2)
    names.forEach((name, position) =>
      expect(screen.getByRole("checkbox", { name })).toBe(within(rows[position]!).getByRole("checkbox")))
  })

  test("a failed save keeps the ticks and the list; a second press retries", async () => {
    const accept = mutation("cms/aiJobs:acceptPageJob")
    accept.mockRejectedValueOnce(new Error("conflict")).mockResolvedValueOnce({
      pageId: "page-9",
      saved: 2,
    })
    renderCard(makeJob({ state: "done" }))
    fireEvent.click(screen.getByRole("button", { name: "Review blocks" }))
    fireEvent.click(screen.getAllByRole("checkbox")[1]!)
    fireEvent.click(screen.getByRole("button", { name: "Accept chosen (2)" }))
    expect(
      await screen.findByText(
        "Could not save. Your blocks are kept. Try again."
      )
    ).toHaveAttribute("role", "alert")
    expect(
      screen
        .getAllByRole("checkbox")
        .map((box) => box.getAttribute("aria-checked"))
    ).toEqual(["true", "false", "true"])
    expect(mocks.push).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Accept chosen (2)" }))
    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith("/admin/pages/page-9?locale=en")
    )
    expect(accept).toHaveBeenNthCalledWith(2, {
      jobId: "job-1",
      chosen: [0, 5],
    })
  })
})

describe("Dismiss", () => {
  test("a job-created page: the confirm says it moves to Trash", async () => {
    mutation("cms/aiJobs:dismissPageJob").mockResolvedValue({
      pageMovedToTrash: true,
    })
    const onFinish = vi.fn()
    renderCard(makeJob({ state: "failed" }), { onFinish })
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }))
    await waitFor(() =>
      expect(mocks.toast).toHaveBeenCalledWith("Moved to Trash")
    )
    expect(mocks.confirm).toHaveBeenCalledWith({
      title: "Dismiss these blocks?",
      description:
        'The page "About us" was created for this job. It moves to Trash. You can restore it from Trash.',
      confirmText: "Dismiss and move to Trash",
    })
    expect(mutation("cms/aiJobs:dismissPageJob")).toHaveBeenCalledWith({
      jobId: "job-1",
    })
    expect(onFinish).toHaveBeenCalled()
  })

  test("an edited page: the confirm says it stays; the toast follows the returned value", async () => {
    // The server's answer wins over the earlier prediction.
    mutation("cms/aiJobs:dismissPageJob").mockResolvedValue({
      pageMovedToTrash: true,
    })
    renderCard(makeJob({ state: "done", dismissMovesPageToTrash: false }))
    fireEvent.click(screen.getByRole("button", { name: "Review blocks" }))
    fireEvent.click(screen.getByRole("button", { name: "Dismiss all" }))
    await waitFor(() =>
      expect(mocks.toast).toHaveBeenCalledWith("Moved to Trash")
    )
    expect(mocks.confirm).toHaveBeenCalledWith({
      title: "Dismiss these blocks?",
      description:
        'You edited the page "About us" after the job started, so it stays in your pages.',
      confirmText: "Dismiss",
    })
  })

  test("a kept page toasts Dismissed; a declined confirm calls nothing", async () => {
    mutation("cms/aiJobs:dismissPageJob").mockResolvedValue({
      pageMovedToTrash: false,
    })
    renderCard(makeJob({ state: "canceled", dismissMovesPageToTrash: false }))
    mocks.confirm.mockResolvedValueOnce(false)
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }))
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledTimes(1))
    expect(mutation("cms/aiJobs:dismissPageJob")).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }))
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith("Dismissed"))
  })

  test("a failed Dismiss shows the generic error toast", async () => {
    mutation("cms/aiJobs:dismissPageJob").mockRejectedValue(
      new Error("AI_JOB_NOT_REVIEWABLE")
    )
    renderCard(makeJob({ state: "failed" }))
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }))
    await waitFor(() =>
      expect(mocks.toast.error).toHaveBeenCalledWith(
        "Something went wrong. Try again."
      )
    )
  })
})

describe("languages and copy", () => {
  test("French card and review use the prototype's texts", async () => {
    mutation("cms/aiJobs:dismissPageJob").mockResolvedValue({
      pageMovedToTrash: true,
    })
    renderCard(makeJob({ state: "done", units: [unit(0, "saved")] }), {
      locale: "fr",
    })
    expect(screen.getByRole("status")).toHaveTextContent("Terminée")
    expect(screen.getByTestId("job-count")).toHaveTextContent(
      "1 sur 1 blocs"
    )
    expect(
      screen.getByRole("progressbar", { name: "Unités enregistrées" })
    ).toBeInTheDocument()
    expect(screen.getByText("Bloc 1 · Purpose 1")).toBeInTheDocument()
    expect(screen.getByText("Enregistré")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Relire les blocs" }))
    expect(screen.getByText("Blocs à relire")).toBeInTheDocument()
    expect(screen.getByTestId("review-meta")).toHaveTextContent(
      "About us · Brouillon · English"
    )
    expect(
      screen.getByRole("button", { name: "Accepter la sélection (3)" })
    ).toBeEnabled()
    fireEvent.click(screen.getByRole("button", { name: "Tout ignorer" }))
    await waitFor(() =>
      expect(mocks.toast).toHaveBeenCalledWith("Mise à la corbeille")
    )
    expect(mocks.confirm).toHaveBeenCalledWith({
      title: "Ignorer ces blocs ?",
      description:
        "La page « About us » a été créée pour cette tâche. Elle va dans la corbeille. Vous pouvez la restaurer depuis la corbeille.",
      confirmText: "Ignorer et mettre à la corbeille",
    })
  })

  test.each([
    ["running", "En cours", "Annuler"],
    ["canceling", "Fin de l’unité en cours…", "Annuler"],
    ["canceled", "Annulée", "Reprendre"],
    ["failed", "Échec", "Ignorer"],
    [
      "expired",
      "Expirée · les résultats enregistrés ont été supprimés",
      "Ignorer",
    ],
  ] as const)("French %s status", (state, status, button) => {
    renderCard(makeJob({ state }), { locale: "fr" })
    expect(screen.getByRole("status")).toHaveTextContent(status)
    expect(screen.getByRole("button", { name: button })).toBeInTheDocument()
  })

  test.each(["en", "fr"] as const)("shows no cost word in %s", (locale) => {
    renderCard(makeJob({ state: "done", reusedCount: 2 }), { locale })
    fireEvent.click(
      screen.getByRole("button", {
        name: locale === "fr" ? "Relire les blocs" : "Review blocks",
      })
    )
    expect(document.body.textContent).not.toMatch(
      /\$|estimat|\bcap\b|reserved|r[ée]serv[ée]|co[uû]t|limite|cost|charge|frais/i
    )
  })
})

describe("RunningJobNotice", () => {
  const renderNotice = (active: PageJob, onFollow = vi.fn()) => {
    render(
      <NextIntlClientProvider timeZone="America/Toronto" formats={adminDateTimeFormats({ clock: "h23", dateStyle: "medium" })} locale="en" messages={en}>
        <RunningJobNotice active={active} onFollow={onFollow} />
      </NextIntlClientProvider>
    )
    return onFollow
  }

  test("a Write job's card is on this screen: the link focuses it", () => {
    const onFollow = renderNotice(makeJob())
    fireEvent.click(screen.getByRole("button", { name: "Open the running job" }))
    expect(onFollow).toHaveBeenCalledWith("job-1")
  })

  test("a translation job's link leads to its page and card", () => {
    const onFollow = renderNotice(
      makeJob({ kind: "translation", pageId: "page-7" as PageJob["pageId"] })
    )
    expect(
      screen.getByRole("link", { name: "Open the running job" })
    ).toHaveAttribute("href", "/admin/pages/page-7?locale=en#ai-page-job-job-1")
    expect(onFollow).not.toHaveBeenCalled()
  })
})

// Approved images 2, 3 and 4(b) (owner, 2026-11-16): each text shows only for
// a job that runs on a local tool, and only in its own state.
describe("a job on a local tool", () => {
  const local = (over: Partial<PageJob> = {}) =>
    makeJob({ localTool: { engine: "claude" }, ...over })
  // Repair 3: both Resume instructions are for a job the server will resume.
  const stoppedHere = { state: "failed", stopDetail: "local-app-stopped", canResume: true } as const

  function renderLocal(job: PageJob, here: boolean, locale: "en" | "fr" = "en") {
    return render(
      <NextIntlClientProvider timeZone="America/Toronto" formats={adminDateTimeFormats({ clock: "h23", dateStyle: "medium" })} locale={locale} messages={locale === "fr" ? fr : en}>
        <LocalRouteProvider assistant="pageCreator" routeData={here ? { engine: "claude", ready: true } : null}>
          <PageJobCard job={job} otherJobActive={false} />
        </LocalRouteProvider>
      </NextIntlClientProvider>
    )
  }

  test.each([
    ["en", "Runs on this computer with Claude Code. Keep formulacms running until the job ends."],
    ["fr", "S'exécute sur cet ordinateur avec Claude Code. Laissez formulacms tourner jusqu'à la fin de la tâche."],
  ] as const)("running (%s): the line names the tool", (locale, text) => {
    renderLocal(local(), true, locale)
    expect(screen.getByTestId("local-running")).toHaveTextContent(text)
  })

  test("the running line is absent for an API job and once the job stopped", () => {
    renderCard(makeJob())
    expect(screen.queryByTestId("local-running")).not.toBeInTheDocument()
    renderCard(local({ state: "failed" }))
    expect(screen.queryByTestId("local-running")).not.toBeInTheDocument()
  })

  test.each([
    ["en", "Stopped: formulacms stopped running on this computer. Start it again, then choose Resume."],
    ["fr", "Arrêté : formulacms ne tourne plus sur cet ordinateur. Relancez-le, puis choisissez Reprendre."],
  ] as const)("stopped with formulacms (%s): the heading replaces Failed", (locale, text) => {
    renderLocal(local(stoppedHere), true, locale)
    expect(screen.getByRole("status")).toHaveTextContent(text)
  })

  // Guard (review round 1, 2026-11-16): only a failed job offers Resume, so
  // only a failed job shows a stop detail's text; every other state its own.
  test.each([
    ["expired", "Expired · saved results are gone"],
    ["canceled", "Canceled"],
    ["capped", "Failed"],
  ] as const)("local-app-stopped on a %s job: the heading shows the state text", (state, text) => {
    renderLocal(local({ state, stopDetail: "local-app-stopped" }), true)
    expect(screen.getByRole("status")).toHaveTextContent(new RegExp(`^${text}$`))
    expect(screen.getByRole("status")).not.toHaveTextContent(/Resume/)
  })

  test("a local job that failed for another reason still reads Failed", () => {
    renderLocal(local({ state: "failed" }), true)
    expect(screen.getByRole("status")).toHaveTextContent(/^Failed$/)
  })

  test("Resume on this computer calls the local action, not the API mutation", async () => {
    vi.mocked(resumeLocalPageJob).mockResolvedValue({ ok: true, value: null })
    renderLocal(local({ ...stoppedHere, canResume: true }), true)
    expect(screen.queryByTestId("local-resume-elsewhere")).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId("resume-job"))
    await waitFor(() => expect(resumeLocalPageJob).toHaveBeenCalledWith("job-1", "write"))
    expect(mocks.mutations["cms/aiJobs:resumePageJob"]).not.toHaveBeenCalled()
    expect(mocks.toast.error).not.toHaveBeenCalled()
  })

  test.each([
    ["en", "This job runs with a local tool. Resume it in a browser on the computer that runs formulacms."],
    ["fr", "Cette tâche utilise un outil local. Reprenez-la dans un navigateur sur l'ordinateur qui exécute formulacms."],
  ] as const)("another device (%s): the stopped card says where to resume", (locale, text) => {
    renderLocal(local(stoppedHere), false, locale)
    const notice = screen.getByTestId("local-resume-elsewhere")
    expect(notice).toHaveTextContent(text)
    // Same notice as Help's (image 4): one component, one role.
    expect(notice).toHaveAttribute("data-slot", "amber-notice")
    expect(notice).toHaveAttribute("role", "status")
  })

  // Repair 3, finding 4 of the review of repair 2: a stopped local job the server will not
  // resume was told to choose Resume here, or to resume it on the other computer.
  test.each([
    ["write", "pageCreator", true],
    ["write", "pageCreator", false],
    ["translation", "translation", true],
    ["translation", "translation", false],
  ] as const)("a stopped local %s job (%s) gives Resume instructions only when it can resume: %s", (kind, assistant, canResume) => {
    const job = local({ ...stoppedHere, kind, canResume })
    const card = (here: boolean) => render(
      <NextIntlClientProvider timeZone="America/Toronto" formats={adminDateTimeFormats({ clock: "h23", dateStyle: "medium" })} locale="en" messages={en}>
        <LocalRouteProvider assistant={assistant} routeData={here ? { engine: "claude", ready: true } : null}>
          <PageJobCard job={job} otherJobActive={false} />
        </LocalRouteProvider>
      </NextIntlClientProvider>
    )
    for (const here of [true, false]) {
      const { unmount } = card(here)
      const [status] = screen.getAllByRole("status")
      expect(status).toHaveTextContent(canResume
        ? "Stopped: formulacms stopped running on this computer. Start it again, then choose Resume."
        : /^Failed$/)
      expect(screen.queryByTestId("local-resume-elsewhere") !== null, `elsewhere, here=${here}`).toBe(canResume && !here)
      if (!canResume) expect(document.body).not.toHaveTextContent(/choose Resume|Resume it in a browser/)
      unmount()
    }
  })

  test("the resume-elsewhere line is absent for an API job and for a running local job", () => {
    renderLocal(makeJob({ state: "failed" }), false)
    renderLocal(local(), false)
    expect(screen.queryByTestId("local-resume-elsewhere")).not.toBeInTheDocument()
  })

  // LOCAL_TOOL_NOT_CHOSEN: the assistant is back on its API service.
  test.each(["AI_JOB_NOT_RESUMABLE", "LOCAL_TOOL_NOT_CHOSEN"] as const)("a refused local Resume (%s) shows the generic error toast", async (refusal) => {
    vi.mocked(resumeLocalPageJob).mockResolvedValue({ ok: false, refusal })
    renderLocal(local({ ...stoppedHere, canResume: true }), true)
    fireEvent.click(screen.getByTestId("resume-job"))
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith("Something went wrong. Try again."))
  })
})

// Round 2, finding 2: AI off (a null status) wins over a local tool (S3).
describe("usePageJobState with AI off", () => {
  test.each([
    ["pageCreator", "claude"],
    ["pageCreator", "codex"],
    ["translation", "claude"],
    ["translation", "codex"],
  ] as const)("%s on %s: not ready, no local tool, not loaded; jobs still read", (assistant, engine) => {
    const jobs = [makeJob()]
    mocks.data["cms/aiSettings:status"] = null
    mocks.data["cms/settings:getSettings"] = { aiRuntime: { assistants: { [assistant]: { localTool: true } } } }
    mocks.data["cms/aiJobs:pageJobProgress"] = jobs
    const { result } = renderHook(() => usePageJobState(assistant), {
      wrapper: ({ children }) => (
        <LocalRouteProvider assistant={assistant} routeData={{ engine }}>
          {children}
        </LocalRouteProvider>
      ),
    })
    expect(result.current).toMatchObject({
      ready: false,
      localTool: undefined,
      runsLocally: false,
      elsewhere: false,
      loaded: false,
      jobs,
    })
    expect(result.current.writeJobs).toEqual(jobs)
  })
})


test("silver walk: an already mounted Writing review hides a closed result from another tab", () => {
  const job = makeJob({ state: "done" })
  const view = renderCard(job)
  fireEvent.click(screen.getByRole("button", { name: "Review blocks" }))
  expect(screen.getByTestId("review-list")).toBeInTheDocument()
  mocks.data["cms/aiJobs:pageJobResult"] = { ...RESULT, sections: [], closed: true }
  view.rerender(<NextIntlClientProvider timeZone="America/Toronto" formats={adminDateTimeFormats({ clock: "h23", dateStyle: "medium" })} locale="en" messages={en}><PageJobCard job={job} otherJobActive={false} /></NextIntlClientProvider>)
  expect(screen.queryByTestId("review-list")).not.toBeInTheDocument()
  expect(mutation("cms/aiJobs:acceptPageJob")).not.toHaveBeenCalled()
})
// Both the migrated wrapper and deferred Sonner consumers share this test double.
vi.mock("@/lib/toast", async () => ({
  toast: (await import("sonner")).toast,
}))

test.each(["pageCreator", "translation"] as const)("r227 %s requires affirmative local readiness", assistant => {
  mocks.data["cms/aiSettings:status"] = { assistants: [], connections: [] }
  const { result } = renderHook(() => usePageJobState(assistant), { wrapper: ({ children }) => <LocalRouteProvider assistant={assistant} routeData={{ engine: "claude" }}>{children}</LocalRouteProvider> })
  expect(result.current.ready).toBe(false)
})

describe("the expiry line (M-G2 decision 3A)", () => {
  /** The shared local formatter's parts, in the host time zone. */
  const parts = (at: number, locale: "en" | "fr") => {
    const timeZone = "America/Toronto"
    return {
      day: new Intl.DateTimeFormat(locale, { weekday: "short", month: "short", day: "numeric", timeZone }).format(at),
      time: new Intl.DateTimeFormat(locale, { timeStyle: "short", hourCycle: "h23", timeZone }).format(at),
    }
  }
  test.each([
    ["write", "en", "Review before {day}, {time}. After that, these blocks are deleted."],
    ["write", "fr", "À relire avant le {day} à {time}. Ensuite, ces blocs sont supprimés."],
    ["translation", "en", "Review before {day}, {time}. After that, this translation is deleted."],
    ["translation", "fr", "À relire avant le {day} à {time}. Ensuite, cette traduction est supprimée."],
  ] as const)("a done %s job in %s says when its result is deleted", (kind, locale, text) => {
    const job = makeJob({ kind, state: "done", units: [unit(0, "saved")] })
    renderCard(job, { locale })
    const { day, time } = parts(job.expiresAt, locale)
    const line = screen.getByTestId("job-deadline")
    expect(line).toHaveTextContent(text.replace("{day}", day).replace("{time}", time))
    expect(line).not.toHaveAttribute("data-slot", "amber-notice")
    expect(line).toHaveClass("text-muted-foreground")
  })
  test("the line is the amber notice in the last 48 hours", () => {
    renderCard(makeJob({ state: "done", expiresAt: Date.now() + 47 * 60 * 60 * 1000 }))
    expect(screen.getByTestId("job-deadline")).toHaveAttribute("data-slot", "amber-notice")
  })
  test.each(["canceled", "failed", "capped"] as const)("a %s job with a saved block says when Resume ends", (state) => {
    const job = makeJob({ state, canResume: true })
    renderCard(job)
    const { day, time } = parts(job.expiresAt, "en")
    expect(screen.getByTestId("job-deadline")).toHaveTextContent(
      `Resume before ${day}, ${time}. After that, the saved blocks are deleted.`
    )
  })
  test("French stopped job line", () => {
    const job = makeJob({ state: "canceled", canResume: true })
    renderCard(job, { locale: "fr" })
    const { day, time } = parts(job.expiresAt, "fr")
    expect(screen.getByTestId("job-deadline")).toHaveTextContent(
      `À reprendre avant le ${day} à ${time}. Ensuite, les blocs enregistrés sont supprimés.`
    )
  })
  test.each([
    ["canceled", "en", "Resume before {day}, {time}. After that, the saved translation is deleted."],
    ["failed", "en", "Resume before {day}, {time}. After that, the saved translation is deleted."],
    ["capped", "en", "Resume before {day}, {time}. After that, the saved translation is deleted."],
    ["canceled", "fr", "Reprenez avant le {day} à {time}. Ensuite, la traduction enregistrée est supprimée."],
  ] as const)("a %s translation job with a saved unit in %s has its own line", (state, locale, text) => {
    const job = makeJob({ kind: "translation", state, canResume: true })
    renderCard(job, { locale })
    const { day, time } = parts(job.expiresAt, locale)
    expect(screen.getByTestId("job-deadline")).toHaveTextContent(
      text.replace("{day}", day).replace("{time}", time)
    )
  })
  // Round B repair 2, finding 3: the server refused Resume (canResume false), yet the card
  // offered it and promised it in the deadline. Expiry wording approved by the owner, 2026-12-19.
  test.each([
    ["write", "en", "On {day}, {time}, the saved blocks are deleted."],
    ["write", "fr", "Le {day} à {time}, les blocs enregistrés sont supprimés."],
    ["translation", "en", "On {day}, {time}, the saved translation is deleted."],
    ["translation", "fr", "Le {day} à {time}, la traduction enregistrée est supprimée."],
  ] as const)("a stopped %s job that cannot resume (%s) disables Resume and keeps only the expiry", (kind, locale, text) => {
    const job = makeJob({ kind, state: "canceled", canResume: false })
    renderCard(job, { locale })
    const { day, time } = parts(job.expiresAt, locale)
    const resume = screen.getByTestId("resume-job")
    expect(resume).toBeDisabled()
    fireEvent.click(resume)
    expect(mutation("cms/aiJobs:resumePageJob")).not.toHaveBeenCalled()
    const line = screen.getByTestId("job-deadline")
    expect(line).toHaveTextContent(text.replace("{day}", day).replace("{time}", time))
    expect(line).not.toHaveTextContent(/Resume|Repren|repren/)
  })
  test("a local stopped job that cannot resume calls no local action", () => {
    render(
      <NextIntlClientProvider timeZone="America/Toronto" formats={adminDateTimeFormats({ clock: "h23", dateStyle: "medium" })} locale="en" messages={en}>
        <LocalRouteProvider assistant="pageCreator" routeData={{ engine: "claude", ready: true }}>
          <PageJobCard job={makeJob({ localTool: { engine: "claude" }, state: "failed", canResume: false })} otherJobActive={false} />
        </LocalRouteProvider>
      </NextIntlClientProvider>
    )
    fireEvent.click(screen.getByTestId("resume-job"))
    expect(screen.getByTestId("resume-job")).toBeDisabled()
    expect(resumeLocalPageJob).not.toHaveBeenCalled()
  })
  test.each([
    ["running", [unit(0, "saved")]],
    ["canceling", [unit(0, "saved")]],
    ["canceled", [unit(0, "waiting")]],
    ["expired", []],
  ] as const)("a %s job without anything waiting has no expiry line", (state, units) => {
    renderCard(makeJob({ state, units: [...units] }))
    expect(screen.queryByTestId("job-deadline")).not.toBeInTheDocument()
  })
  test("the card id matches the hash the Settings › Modules refusal links to", () => {
    // components/admin/modules/modules-settings.tsx builds `#ai-page-job-<id>`.
    expect(pageJobCardId("job-1")).toBe("ai-page-job-job-1")
  })
})

test("Page creator follows the live offered-tuple readiness fact", () => {
  const assistant = "pageCreator"
  const status = (apiTupleOffered?: boolean) => ({ assistants: [{ id: assistant, provider: "openai", ready: true, apiTupleOffered }], connections: [] })
  mocks.data["cms/aiSettings:status"] = status(true)
  const { result, rerender } = renderHook(() => usePageJobState(assistant))
  expect(result.current.ready).toBe(true)
  mocks.data["cms/aiSettings:status"] = status(false)
  rerender()
  expect(result.current.ready).toBe(false)
  mocks.data["cms/aiSettings:status"] = status()
  rerender()
  expect(result.current.ready).toBe(false)
  mocks.data["cms/aiSettings:status"] = status(true)
  rerender()
  expect(result.current.ready).toBe(true)
})

// Page creator readiness must not expand the existing Translation contract.
test("the Page creator tuple check leaves Translation readiness unchanged", () => {
  mocks.data["cms/aiSettings:status"] = { assistants: [{ id: "translation", provider: "openai", ready: true }], connections: [] }
  const { result } = renderHook(() => usePageJobState("translation"))
  expect(result.current.ready).toBe(true)
})


describe("R3 overflow refusal copy", () => {
  test.each(["en", "fr"] as const)("%s names the block and recovery without server codes or paths", async (locale) => {
    mutation("cms/aiJobs:acceptPageJob").mockRejectedValue(new ConvexError({
      code: "AI_JOB_REQUIRED_FIELDS_MISSING",
      gaps: [{ code: "list_overflow", blockType: bannerType, path: "items", field: "content.en.blocks.screen-banner.items" }],
    }))
    renderCard(makeJob({ state: "done" }), { locale })
    fireEvent.click(screen.getByRole("button", { name: locale === "en" ? "Review blocks" : "Relire les blocs" }))
    fireEvent.click(screen.getByTestId("accept-chosen"))
    const error = await screen.findByTestId("save-error")
    expect(error).toHaveTextContent(locale === "en"
      ? "The AI wrote more items than Banner allows. Untick this block or run Page creator again."
      : "L’IA a écrit plus d’éléments que Bandeau n’en permet. Décochez ce bloc ou relancez le Créateur de pages.")
    expect(error).toHaveAttribute("role", "alert")
    for (const raw of ["AI_JOB_REQUIRED_FIELDS_MISSING", "list_overflow", "content.en.blocks", bannerType]) expect(error.textContent).not.toContain(raw)
    expect(screen.getAllByRole("checkbox").every((box) => box.getAttribute("aria-checked") === "true")).toBe(true)
    expect(mocks.push).not.toHaveBeenCalled()
  })
  test.each(["en", "fr"] as const)("%s preserves the existing required-field fallback for old or unknown gap details", async (locale) => {
    mutation("cms/aiJobs:acceptPageJob").mockRejectedValue(new ConvexError({
      code: "AI_JOB_REQUIRED_FIELDS_MISSING",
      gaps: [{ code: "list_overflow", blockType: "provider-private-diagnostic", field: "private.field.path" }],
    }))
    renderCard(makeJob({ state: "done" }), { locale })
    fireEvent.click(screen.getByRole("button", { name: locale === "en" ? "Review blocks" : "Relire les blocs" }))
    fireEvent.click(screen.getByTestId("accept-chosen"))
    const error = await screen.findByTestId("save-error")
    expect(error).toHaveTextContent(locale === "en" ? "Some sections are missing required text. Untick them or try again." : "Certaines sections ne contiennent pas le texte requis. Décochez-les ou réessayez.")
    expect(error.textContent).not.toContain("provider-private-diagnostic")
    expect(error.textContent).not.toContain("private.field.path")
  })
})

describe("P5 review gaps use the editor checklist", () => {
  test.each(["en", "fr"] as const)("%s renders one shared, human-readable line per saved-block gap", blockProfile([]), async (locale) => {
    const { createSampleBlock } = await import("@/lib/blocks/sample")
    const { EMPTY_PM_DOC, PLACEHOLDER_IMAGE_URL } = await import("@/convex/lib/blocks/primitives")
    const { PrePublishChecklistContent } = await import("../page-editor/components/pre-publish-checklist")
    const sample = createSampleBlock(bannerType)
    const eyebrow = "A studio for good ideas"
    // Owner 2026-12-06: isolate the description/image gaps with complete siblings and a list row.
    const block = { ...sample, primary: { ...sample.primary, eyebrow, eyebrowLinkLabel: "Learn more", eyebrowLink: { type: "external" as const, url: "https://owner.test/about" }, description: EMPTY_PM_DOC, image: { url: PLACEHOLDER_IMAGE_URL } }, items: sample.items }
    mocks.data["cms/aiJobs:pageJobResult"] = { ...RESULT, locale, sections: [{ ...RESULT.sections[0], blockType: block.type, block, fields: [{ label: "Eyebrow", text: eyebrow }] }] }
    mutation("cms/aiJobs:acceptPageJob").mockResolvedValue({ pageId: "page-9" })
    renderCard(makeJob({ state: "done" }), { locale })
    fireEvent.click(screen.getByRole("button", { name: locale === "en" ? "Review blocks" : "Relire les blocs" }))
    const lines = screen.getAllByTestId("review-gap")
    expect(lines).toHaveLength(2)
    const blockLabel = locale === "en" ? "Banner" : "Bandeau"
    expect(within(screen.getByTestId("review-row")).getByRole("checkbox")).toHaveAccessibleName(`${locale === "en" ? "Section 1: " : "Section 1 : "}${blockLabel}`)
    for (const line of lines) expect(line.textContent?.startsWith(`${blockLabel} › `)).toBe(true)
    expect(lines.every((line) => line.classList.contains("text-muted-foreground"))).toBe(true)
    expect(lines[0].parentElement).toHaveClass("min-w-0")
    const messages = locale === "en" ? en : fr
    // The grey box is the editor's warning, not a blocker (owner 2026-11-30).
    const editor = render(<NextIntlClientProvider timeZone="America/Toronto" formats={adminDateTimeFormats({ clock: "h23", dateStyle: "medium" })} locale={locale} messages={messages}><PrePublishChecklistContent warningsAcknowledged={false} checklist={{
      canPublish: false,
      blockers: [
        { code: "missing_required_block_field", severity: "blocker", message: "", params: { blockType: block.type, blockId: block.id, fieldName: "description" }, field: `content.${locale}.blocks.${block.type}.primary.description`, locales: [locale] },
      ],
      warnings: [
        { code: "placeholder_image", severity: "warning", message: "", params: { blockType: block.type, blockId: block.id, fieldName: "image", variant: "image" }, field: `content.${locale}.blocks.${block.type}.primary.image`, locales: [locale] },
      ],
    }} /></NextIntlClientProvider>)
    for (const line of lines) {
      expect(within(editor.container).getByText(line.textContent!)).toBeInTheDocument()
      expect(line.textContent).not.toMatch(/content\.|primary\.|placeholder_image|required_empty/)
      expect(line.textContent).not.toContain(block.type)
    }
    expect(lines[1]).toHaveTextContent(locale === "en" ? `${blockLabel} › Image: still the grey placeholder image.` : `${blockLabel} › Image : encore l’image grise provisoire.`)
    // A grey box only warns, and Accept remains available.
    fireEvent.click(screen.getByTestId("accept-chosen"))
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith(`/admin/pages/page-9?locale=${locale}`))
    expect(mutation("cms/aiJobs:acceptPageJob")).toHaveBeenCalledWith({ jobId: "job-1", chosen: [0] })
  })

  test("an Accept refusal marks only the named review row without clearing choices", async () => {
    const { createSampleBlock } = await import("@/convex/lib/blocks/sample")
    const block = createSampleBlock(bannerType)
    mocks.data["cms/aiJobs:pageJobResult"] = { ...RESULT, sections: [{ ...RESULT.sections[0], block }, ...RESULT.sections.slice(1)] }
    mutation("cms/aiJobs:acceptPageJob").mockRejectedValue(new ConvexError({ code: "AI_JOB_REQUIRED_FIELDS_MISSING", gaps: [{ blockId: block.id, blockType: block.type, field: "private.path" }] }))
    renderCard(makeJob({ state: "done" }))
    fireEvent.click(screen.getByRole("button", { name: "Review blocks" }))
    fireEvent.click(screen.getByTestId("accept-chosen"))
    await screen.findByTestId("save-error")
    const rows = screen.getAllByTestId("review-row")
    expect(rows[0]).toHaveAttribute("data-invalid", "true")
    expect(within(rows[0]).getByRole("checkbox")).toHaveAttribute("aria-invalid", "true")
    for (const row of rows.slice(1)) expect(row).not.toHaveAttribute("data-invalid")
    expect(screen.getAllByRole("checkbox").every((box) => box.getAttribute("aria-checked") === "true")).toBe(true)
    expect(screen.getByTestId("save-error").textContent).not.toContain("private.path")
  })
})

type RefusalSelection = {
  locale: "en" | "fr"
  chosen: number[]
  position: number
  idMode: "stable" | "missing" | "empty" | "unknown"
  overflow: boolean
  order?: number[]
  local?: boolean
}

async function expectSelectedRefusal({ locale, chosen, position, idMode, overflow, order = [0, 1, 2], local = false }: RefusalSelection) {
  const { createSampleBlock } = await import("@/convex/lib/blocks/sample")
  const type = RESULT.sections[0].blockType as Parameters<typeof createSampleBlock>[0]
  const sections = order.map((index) => ({ ...RESULT.sections[0], index, blockType: type, purpose: `Selection ${index}`, block: { ...createSampleBlock(type), id: `selection-${index}` } }))
  const target = sections.find((section) => section.index === chosen[position])!
  const gap = {
    locale, blockIndex: position, blockType: type, field: `content.${locale}.blocks.${type}.primary.description`,
    ...(overflow ? { code: "list_overflow", path: "items" } : {}),
    ...(idMode === "missing" ? {} : { blockId: idMode === "empty" ? "" : idMode === "unknown" ? "unmatched-id" : target.block.id }),
  }
  mocks.data["cms/aiJobs:pageJobResult"] = { ...RESULT, locale, sections }
  mutation("cms/aiJobs:acceptPageJob").mockRejectedValue(new ConvexError({ code: "AI_JOB_REQUIRED_FIELDS_MISSING", gaps: [gap] }))
  const reviewJob = makeJob({ state: "done", locale, units: [unit(0, "saved"), unit(1, "saved"), unit(2, "saved")] })
  if (local) {
    render(<NextIntlClientProvider timeZone="America/Toronto" formats={adminDateTimeFormats({ clock: "h23", dateStyle: "medium" })} locale={locale} messages={locale === "fr" ? fr : en}><LocalRouteProvider assistant="pageCreator" routeData={{ engine: "claude" }}><PageJobCard job={reviewJob} otherJobActive={false} /></LocalRouteProvider></NextIntlClientProvider>)
  } else renderCard(reviewJob, { locale })
  fireEvent.click(screen.getByRole("button", { name: locale === "en" ? "Review blocks" : "Relire les blocs" }))
  const rows = screen.getAllByTestId("review-row")
  for (const [position, section] of sections.entries()) {
    if (!chosen.includes(section.index)) fireEvent.click(within(rows[position]).getByRole("checkbox"))
  }
  fireEvent.click(screen.getByTestId("accept-chosen"))
  await screen.findByTestId("save-error")
  expect(mutation("cms/aiJobs:acceptPageJob")).toHaveBeenCalledWith({ jobId: "job-1", chosen: [...chosen].sort((a, b) => a - b) })
  for (const [position, section] of sections.entries()) {
    const invalid = idMode !== "unknown" && section.index === target.index
    expect(rows[position].getAttribute("data-invalid")).toBe(invalid ? "true" : null)
    const checkbox = within(rows[position]).getByRole("checkbox")
    expect(checkbox.getAttribute("aria-invalid")).toBe(invalid ? "true" : null)
    expect(checkbox).toHaveAttribute("aria-checked", String(chosen.includes(section.index)))
  }
  expect(mocks.push).not.toHaveBeenCalled()
}

const selectedRefusals: RefusalSelection[] = (["en", "fr"] as const).flatMap((locale) =>
  [[1], [2], [0, 2], [1, 2]].flatMap((chosen) => chosen.flatMap((_, position) =>
    (["stable", "missing"] as const).flatMap((idMode) => [false, true].map((overflow) => ({ locale, chosen, position, idMode, overflow }))))))

test.each(selectedRefusals)("Fix4 selected refusal $locale chosen=$chosen position=$position id=$idMode overflow=$overflow", expectSelectedRefusal)

test.each((["en", "fr"] as const).flatMap((locale) => (["empty", "unknown"] as const).map((idMode) => ({ locale, idMode }))))(
  "Fix4 exclusive identity $locale id=$idMode", async ({ locale, idMode }) => expectSelectedRefusal({ locale, idMode, chosen: [2], position: 0, overflow: false })
)

test("Fix4 local-route positional refusal uses the submitted numeric subset despite display order", async () => {
  await expectSelectedRefusal({ locale: "fr", chosen: [0, 2], position: 1, idMode: "missing", overflow: true, order: [2, 0, 1], local: true })
})

test.each(["en", "fr"] as const)("Fix4 review emits exact canonical addresses %s", blockProfile([]), async (locale) => {
  const blocks = await import("@/convex/lib/blocks")
  const { group, list, text, image, PLACEHOLDER_IMAGE_URL } = await import("@/convex/lib/blocks/primitives")
  const { validate } = await import("convex-helpers/validators")
  const { createSampleBlock } = await import("@/lib/blocks/sample")
  const targets = await import("../page-editor/lib/checklist-target-label")
  const resolve = vi.spyOn(targets, "resolveChecklistTarget")
  const type = bannerType
  const original = blocks.readBlockDefinition(type)!
  const row = group({ body: text() })
  const primary = group({ title: text(), buttons: list(group({ label: text() })), cards: list(group({ rows: list(row) })), photo: image() })
  const items = list(group({ caption: text(), rows: list(row) }))
  const block = { ...createSampleBlock(type), primary: { title: "", buttons: [{ label: "" }], cards: [{ rows: [{ body: "Live" }, { body: "" }] }], photo: { url: PLACEHOLDER_IMAGE_URL } }, items: [{ caption: "", rows: [{ body: "Live" }, { body: "" }] }] }
  expect(validate(primary.validator, block.primary, { throw: true })).toBe(true)
  expect(validate(items.validator, block.items, { throw: true })).toBe(true)
  Reflect.set(blocks.blockDefs, type, { ...original, primary, items })
  try {
    mocks.data["cms/aiJobs:pageJobResult"] = { ...RESULT, locale, sections: [{ ...RESULT.sections[0], blockType: type, block, fields: [] }] }
    renderCard(makeJob({ state: "done" }), { locale })
    fireEvent.click(screen.getByRole("button", { name: locale === "en" ? "Review blocks" : "Relire les blocs" }))
    expect(screen.getAllByTestId("review-gap")).toHaveLength(6)
    const fields = [...new Set(resolve.mock.calls.map(([item]) => item.field).filter((field): field is string => typeof field === "string"))].sort()
    expect(fields).toEqual([
      "primary.title", "primary.buttons[0].label", "primary.cards[0].rows[1].body", "primary.photo", "items[0].caption", "items[0].rows[1].body",
    ].map((path) => `content.${locale}.blocks.${type}.${path}`).sort())
  } finally {
    Reflect.set(blocks.blockDefs, type, original)
    resolve.mockRestore()
  }
})
