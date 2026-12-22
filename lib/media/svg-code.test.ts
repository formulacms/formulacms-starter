import { describe, expect, test } from "vitest"
import { countSvgCode } from "./svg-code"
import { MAX_MEDIA_FILE_SIZE } from "./image-client"

describe("countSvgCode", () => {
  test.each([
    ["script element", '<svg><script>alert("hello")</script></svg>', 1, 0],
    ["event attribute", '<svg onload="start()"><path ONCLICK=go() /></svg>', 2, 0],
    ["foreignObject element", '<svg><foreignObject><div>Hi</div></foreignObject></svg>', 1, 0],
    ["mixed-case elements", '<SVG><ScRiPt/><FOREIGNOBJECT ONLOAD="x"/></SVG>', 3, 0],
    ["javascript href", '<svg><a href="javascript:go()"/></svg>', 0, 1],
    ["obfuscated javascript href", '<svg><a XLINK:HREF=" \tJaVa\nScR\u0000iPt :go() "/></svg>', 0, 1],
    ["https href", '<svg><image href="https://example.com/logo.png"/></svg>', 0, 1],
    ["http href", '<svg><a href="http://example.com"/></svg>', 0, 1],
    ["network href", '<svg><image href="//example.com/logo.png"/></svg>', 0, 1],
    ["data href", '<svg><image href="data:image/png;base64,AAAA"/></svg>', 0, 1],
    ["other scheme", '<svg><a href="mailto:owner@example.com"/></svg>', 0, 1],
    ["relative file href", '<svg><use href="icons.svg#star"/></svg>', 0, 1],
    ["single-quoted and unquoted hrefs", "<svg><a href='https://example.com'/><a href=javascript:go() /></svg>", 0, 2],
    ["fragment references", '<svg><use href="#id"/><use xlink:href=" #other "/><a href=""/></svg>', 0, 0],
    ["quoted attribute text", '<svg aria-label="onload=go() href=https://example.com"><path d="M0 0"/></svg>', 0, 0],
    ["comments and CDATA", '<svg><!-- <script onload="x"/> --><![CDATA[<a href="https://example.com"/>]]></svg>', 0, 0],
    ["greater-than in a value", '<svg aria-label="1 > 0" onload="go()"><a href="https://example.com?q=1>0"/></svg>', 1, 1],
  ])("counts %s", (_name, text, scripts, links) => {
    expect(countSvgCode(text)).toEqual({ scripts, links })
  })

  test("Lucide-like file has no code", () => {
    expect(countSvgCode(`<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-check"><path d="M20 6 9 17l-5-5"/></svg>`)).toEqual({ scripts: 0, links: 0 })
  })

  test("Inkscape-like file with metadata and local reuse has no code", () => {
    expect(countSvgCode(`<?xml version="1.0" encoding="UTF-8"?>
      <svg xmlns="http://www.w3.org/2000/svg" xmlns:svg="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" width="96" height="96" viewBox="0 0 96 96" inkscape:version="1.4">
        <metadata><rdf:RDF><rdf:Description rdf:about="https://example.com/art"/></rdf:RDF></metadata>
        <defs><linearGradient id="paint"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#222"/></linearGradient><path id="mark" d="M8 48h80"/></defs>
        <g inkscape:label="Layer 1"><use xlink:href="#mark" fill="url(#paint)"/></g>
      </svg>`)).toEqual({ scripts: 0, links: 0 })
  })

  test("combines script elements, events, foreignObject and links independently", () => {
    expect(countSvgCode('<svg onload="go()"><script/><foreignObject onfocus="go()"/><a href="javascript:go()"/><image href="https://example.com/x.png"/></svg>'))
      .toEqual({ scripts: 4, links: 2 })
  })

  test("bounds its own scan at the existing media byte limit, including UTF-8", () => {
    expect(countSvgCode(" ".repeat(MAX_MEDIA_FILE_SIZE) + "<script/>"))
      .toEqual({ scripts: 0, links: 0 })
    const prefix = "é".repeat(MAX_MEDIA_FILE_SIZE / 2 - 5)
    expect(countSvgCode(prefix + "<script/>" + "<script/>"))
      .toEqual({ scripts: 1, links: 0 })
  })
})
