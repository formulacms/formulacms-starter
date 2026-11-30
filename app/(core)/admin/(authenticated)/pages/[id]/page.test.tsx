import { getFunctionName } from "convex/server"
import { expect, test, vi } from "vitest"

vi.mock("convex/nextjs", () => ({
  fetchQuery: async () => ({ defaultLocale: "en", enabledLocales: ["en", "fr"] }),
}))
vi.mock("@/lib/auth/server", () => ({
  fetchAuthQuery: async (reference: unknown) =>
    getFunctionName(reference as never) === "cms/pages:getForEdit"
      ? { page: { _id: "copy" }, publication: {}, hasStaging: false }
      : null,
}))
vi.mock("@/components/admin/page-editor", () => ({ PageEditor: () => null }))
vi.mock("@/components/admin/contributions/ai-translation.server", () => ({ ADMIN_AI_TRANSLATION_SERVER_BINDING: undefined }))
vi.mock("@/components/admin/contributions/ai-writing.server", () => ({ ADMIN_AI_WRITING_SERVER_BINDING: undefined }))
vi.mock("@/components/admin/contributions/authoring-tools.server", () => ({ ADMIN_AUTHORING_TOOLS_SERVER_BINDING: undefined }))

import PageEditorPage from "./page"

test.each(["en", "fr"])("a duplicate URL opens Page settings in the returned %s locale", async (locale) => {
  const query = new URLSearchParams(`locale=${locale}&panel=settings`)
  const editor = await PageEditorPage({
    params: Promise.resolve({ id: "copy" }),
    searchParams: Promise.resolve(Object.fromEntries(query)),
  })
  expect(editor.props.initialPanel).toBe("settings")
  expect(editor.props.requestedLocale).toBe(locale)
})

test.each([undefined, "unknown", ["settings", "blocks"]])("ordinary or invalid panel requests retain Content blocks (%s)", async (panel) => {
  const editor = await PageEditorPage({
    params: Promise.resolve({ id: "copy" }),
    searchParams: Promise.resolve({ panel }),
  })
  expect(editor.props.initialPanel).toBe("blocks")
})
