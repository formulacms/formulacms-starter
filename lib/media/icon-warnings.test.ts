import { describe, expect, test } from "vitest"
import { fileTypeLabel, iconWarnings } from "./icon-warnings"

describe("iconWarnings", () => {
  test("JPEG warns only for Icon, including MIME case and parameters", () => {
    expect(
      iconWarnings({ kind: "icon", mimeType: "IMAGE/JPEG; quality=90" })
    ).toEqual([{ type: "jpeg" }])
    expect(iconWarnings({ kind: "image", mimeType: "image/jpeg" })).toEqual([])
    expect(iconWarnings({ mimeType: "image/jpeg" })).toEqual([])
  })

  test.each([
    [48, 48],
    [95, 96],
    [96, 95],
  ])("small PNG Icon %s x %s warns with both dimensions", (width, height) => {
    expect(
      iconWarnings({ kind: "icon", mimeType: "image/png", width, height })
    ).toEqual([{ type: "small", w: width, h: height }])
  })

  test("96 x 96 PNG and larger Icons need no warning", () => {
    for (const size of [96, 512]) {
      expect(
        iconWarnings({
          kind: "icon",
          mimeType: "image/png",
          width: size,
          height: size,
        })
      ).toEqual([])
    }
  })

  test("small PNG Image and legacy Image need no warning", () => {
    expect(
      iconWarnings({
        kind: "image",
        mimeType: "image/png",
        width: 48,
        height: 48,
      })
    ).toEqual([])
    expect(
      iconWarnings({ mimeType: "image/png", width: 48, height: 48 })
    ).toEqual([])
  })

  test("unknown dimensions do not invent a size; one known small side still warns", () => {
    expect(iconWarnings({ kind: "icon", mimeType: "image/png" })).toEqual([])
    expect(
      iconWarnings({ kind: "icon", mimeType: "image/png", width: 48 })
    ).toEqual([{ type: "small", w: 48, h: undefined }])
  })

  test.each([undefined, "image", "icon"] as const)(
    "SVG code warns with counts for Kind %s",
    (kind) => {
      expect(
        iconWarnings({
          kind,
          mimeType: "image/svg+xml; charset=utf-8",
          svgText:
            '<svg onload="go()"><script/><a href="https://example.com"/></svg>',
        })
      ).toEqual([{ type: "code", scripts: 2, links: 1 }])
      expect(
        iconWarnings({
          kind,
          mimeType: "image/svg+xml",
          svgText: '<svg><use href="#id"/></svg>',
        })
      ).toEqual([])
    }
  )

  test("SVG with links alone warns; missing source and non-SVG never invent code", () => {
    expect(
      iconWarnings({
        mimeType: "image/svg+xml",
        svgText: '<svg><a href="javascript:go()"/></svg>',
      })
    ).toEqual([{ type: "code", scripts: 0, links: 1 }])
    expect(iconWarnings({ mimeType: "image/svg+xml" })).toEqual([])
    expect(
      iconWarnings({
        kind: "icon",
        mimeType: "image/webp",
        width: 48,
        height: 48,
        svgText: "<script/>",
      })
    ).toEqual([])
  })
})

describe("fileTypeLabel", () => {
  test.each([
    ["image/svg+xml", "SVG"],
    ["IMAGE/SVG+XML", "SVG"],
    ["image/png", "PNG"],
    ["image/jpeg", "JPEG"],
    ["image/gif", "GIF"],
    ["image/webp", "WEBP"],
    ["image/avif", "AVIF"],
    ["application/pdf", "PDF"],
    ["image/vnd.example", "VND.EXAMPLE"],
    [" IMAGE/SVG+XML; charset=utf-8 ", "SVG"],
  ])("labels %s as %s", (mimeType, label) => {
    expect(fileTypeLabel(mimeType)).toBe(label)
  })
})
