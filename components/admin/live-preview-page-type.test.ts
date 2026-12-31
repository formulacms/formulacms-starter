import { describe, expect, it } from "vitest"
import {
  CONTENT_TYPES,
  REGISTERED_CONTENT_TYPES,
  contentTypeDefs,
  isActiveContentType,
  type ContentType,
} from "@/convex/lib/contentTypes"
import { isRoutableContentType } from "@/convex/lib/contentTypes/routing"
import { supportsLivePreviewFrame } from "./live-preview-page-type"

/**
 * Owner rule, 2026-11-20: every content type has a live preview. A type
 * without a block body and without an address has no page to preview, so the
 * frame refuses it. That every previewed type has the renderer of its kind is
 * checked in `live-preview-frame-runtime.test.tsx` (it needs a DOM runner).
 */
const hasBlockBody = (type: ContentType) =>
  contentTypeDefs[type].capabilities.blockBody

describe("live preview gate covers the content-type registry", () => {
  it.each(CONTENT_TYPES.filter(hasBlockBody))(
    "previews the selected type %s",
    (type) => {
      expect(supportsLivePreviewFrame(type)).toBe(true)
    }
  )

  it.each(REGISTERED_CONTENT_TYPES)(
    "matches selection, block body and address for registered type %s",
    (type) => {
      expect(supportsLivePreviewFrame(type)).toBe(
        isActiveContentType(type) &&
          (hasBlockBody(type) || isRoutableContentType(type))
      )
    }
  )
})

it.each(["", "unknown", "toString", undefined, null, 3])(
  "refuses %j",
  (type) => {
    expect(supportsLivePreviewFrame(type)).toBe(false)
  }
)
