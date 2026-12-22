import { dynamicListSourceKey, type MenuCardsBySource } from "@/convex/lib/menu"

export const placeholderTarget = {
  type: "placeholder" as const,
  url: "#" as const,
}
export const pageSource = { pageType: "page", limit: 2 }
export function pageCards({
  pageId = "page",
  title = "Page",
  href = "/page",
  excerpt,
}: {
  pageId?: string
  title?: string
  href?: string
  excerpt?: string
} = {}): MenuCardsBySource {
  return {
    [dynamicListSourceKey(pageSource)]: [
      {
        pageId: pageId as never,
        pageType: "page",
        title,
        href,
        ...(excerpt ? { excerpt } : {}),
      },
    ],
  }
}
