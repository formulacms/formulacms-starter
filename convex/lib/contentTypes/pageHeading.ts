import { ConvexError } from "convex/values"
import type { ContentTypeDescriptor } from "./types"
import { buildPMDocForContract } from "../richtext/build"
import { resolveFieldContract } from "../richtext/contracts"
import { validateStrict } from "../richtext/strict"
import { readFieldText } from "../richtext/transitions"

const contract = resolveFieldContract({ contract: "title" })

/** Read only the Heading: missing Heading is never repaired by a reader. */
export function readPageHeading(localized: object): string {
  return "heading" in localized && typeof localized.heading === "string"
    ? readFieldText(undefined, localized.heading, "title")
    : ""
}

/** Heading owns title. Plain writers are upgraded at this one write boundary. */
export function writePageHeading(
  descriptor: Pick<ContentTypeDescriptor, "capabilities">,
  localized: Record<string, unknown>
): Record<string, unknown> {
  if (!descriptor.capabilities.pageHeading) return { ...localized }
  const heading = localized.heading === undefined
    ? JSON.stringify(buildPMDocForContract(
        typeof localized.title === "string" ? localized.title : "",
        { contract: "title" }
      ))
    : localized.heading
  if (typeof heading !== "string") throw new ConvexError("Invalid Heading")
  const checked = validateStrict(contract, heading)
  if (!checked.ok) throw new ConvexError(`Invalid Heading: ${checked.error}`)
  return { ...localized, heading, title: readPageHeading({ heading }) }
}
