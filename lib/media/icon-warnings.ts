import type { Doc } from "../../convex/_generated/dataModel"
import { countSvgCode } from "./svg-code"

export type IconWarning =
  | { type: "code"; scripts: number; links: number }
  | { type: "jpeg" }
  | { type: "small"; w: number | undefined; h: number | undefined }

export type IconWarningInput = {
  kind?: Doc<"media">["kind"]
  mimeType: string
  width?: number
  height?: number
  svgText?: string
}

function normalizedMimeType(mimeType: string): string {
  return mimeType.split(";", 1)[0].trim().toLowerCase()
}

/** Shared policy for upload and file details; missing Kind means Image. */
export function iconWarnings(input: IconWarningInput): IconWarning[] {
  const mimeType = normalizedMimeType(input.mimeType)
  if (mimeType === "image/svg+xml") {
    const counts = countSvgCode(input.svgText ?? "")
    return counts.scripts || counts.links ? [{ type: "code", ...counts }] : []
  }
  if (input.kind !== "icon") return []
  if (mimeType === "image/jpeg") return [{ type: "jpeg" }]
  if (
    mimeType === "image/png" &&
    ((input.width !== undefined && input.width < 96) ||
      (input.height !== undefined && input.height < 96))
  ) {
    return [{ type: "small", w: input.width, h: input.height }]
  }
  return []
}

export function fileTypeLabel(mimeType: string): string {
  const normalized = normalizedMimeType(mimeType)
  if (normalized === "image/svg+xml") return "SVG"
  return (normalized.split("/").pop() ?? normalized).toUpperCase()
}
