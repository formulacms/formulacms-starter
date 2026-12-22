import { notFound } from "next/navigation"
import { isLocalDevelopment } from "@/lib/assert-local-dev"
import { previewOwnerOrNotFound } from "../owner"

export default async function PreviewPage({ params, searchParams }: {
  params: Promise<{ nonce: string }>
  searchParams: Promise<{ theme?: string | string[] }>
}) {
  if (!isLocalDevelopment()) notFound()
  await previewOwnerOrNotFound()
  const { theme = "light" } = await searchParams
  if (theme !== "light" && theme !== "dark") {
    const { current } = await import("../scratch")
    current()
    notFound()
  }
  const { renderPreview } = await import("../render")
  return renderPreview((await params).nonce, theme)
}
