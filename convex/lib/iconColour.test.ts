import { describe, expect, test } from "vitest"
import { classifyIconColour, ICON_COLOUR_MAX_BYTES } from "./iconColour"
const wrap = (body: string, attrs = "") => `<svg xmlns="http://www.w3.org/2000/svg" ${attrs}>${body}</svg>`
const encode = (svg: string) => new TextEncoder().encode(svg)
const classify = (body: string, attrs = "") => classifyIconColour(encode(wrap(body, attrs)))
const path = '<path d="M0 0h24v24z"/>'

describe("bounded stored SVG one-colour proof", () => {
  test.each([
    [path, "", "#ffffff"],
    [path, 'fill="#000"', "#ffffff"],
    [`<g fill="#abc"><g>${path}</g></g><circle fill="#aabbcc" r="2"/>`, "", undefined],
    [path, 'fill="currentColor"', "#ffffff"],
    ['<g fill="none" stroke="#123"><path d="M0 0L2 2"/><line x2="3" y2="4"/></g>', "", undefined],
    ['<polyline points="0,0 1,1"/><circle r="2" fill="#123"/>', "", undefined],
    ['<circle r="2"/><g fill="#f00"/>', "", "#ffffff"],
    ['<rect width="2" height="3" rx="1"/><ellipse rx="2" ry="3"/>', "", "#ffffff"],
    [path, 'fill="none" stroke="#123" stroke-width="2" transform="translate(1 2) scale(2)"', undefined],
  ])("accepts proven inherited/implicit paints: %s %s", (body, attrs, light) => {
    const result = classify(body, attrs)
    expect(result).toMatchObject({ one: true })
    if (result.one) expect(result.light).toMatch(/^#[0-9a-f]{6}$/)
    if (light) expect(result).toEqual({ one: true, light })
  })

  test.each([
    ['<circle r="2" fill="#f00"/><circle r="3" fill="#00f"/>', ""],
    [path, 'stroke="#f00"'], // implicit black fill is a second paint
    [path, 'fill="currentColor" stroke="#000"'],
    [path, 'fill="none"'],
    ['<g fill="#123"/>', ""],
    ['<line x2="3"/>', ""], // line has no fill
    [path, 'fill="none" stroke="#123" stroke-width="0"'],
    ['<circle r="2" fill="#123"/><circle r="2"/>', ""],
  ])("rejects mixed or unpainted content: %s %s", (body, attrs) => expect(classify(body, attrs)).toEqual({ one: false }))

  test.each([
    '<script>alert(1)</script>', '<style>path{fill:red}</style>', '<foreignObject/>',
    '<use href="#x"/>', '<image href="https://evil.test/a"/>', '<text>text</text>',
    '<a href="https://evil.test">'+path+'</a>', '<defs/>', '<linearGradient/>',
    '<filter/>', '<mask/>', '<animate/>', '<unknown/>',
    '<path d="M0 0h2v2z" onload="alert(1)"/>',
    '<path d="M0 0h2v2z" class="red"/>', '<path d="M0 0h2v2z" style="fill:red"/>',
    '<path d="M0 0h2v2z" fill="url(#x)"/>', '<path d="M0 0h2v2z" color="#123"/>',
    '<path d="M0 0h2v2z" fill="#1234"/>', '<path d="M0 0h2v2z" fill="rgb(0,0,0)"/>',
    '<path d="M0 0h2v2z" fill-opacity=".5"/>', '<path d="M0 0h2v2z" opacity="0"/>',
    '<g xmlns="http://evil.test">'+path+'</g>', '<g xmlns:x="http://evil.test"/>',
    '<svg>'+path+'</svg>', '<path d="M0 0h2v2z"><circle r="2"/></path>',
    '<path d="M0 0"/>', '<path d="M0 0L1"/>', '<path d="M0 0A2 2 0 2 1 3 3"/>',
    '<path d="M0 0Qjunk"/>', '<rect width="-1" height="2"/>', '<circle r="0"/>',
    '<polygon points="1 2 3"/>', '<g transform="bogus(1)"/>',
    '<g transform="translate(url(x))"/>', '<g stroke-dasharray="-1 2"/>',
    '<g title="unexpected"/>', '<circle r="2" fill="\u00a0#f00"/>', '\u00a0', 'non-whitespace', '<![CDATA[ ]]>', '&amp;', '&#32;',
  ])("fails closed for unsupported construct %s", (body) => expect(classify(body)).toEqual({ one: false }))

  test.each([
    '', '<svg/>', '<svg xmlns="http://evil.test"/>', '<svg xmlns="http://www.w3.org/2000/svg">',
    wrap(path) + wrap(path), wrap(path) + 'trailing',
    '<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]>'+wrap('&x;'),
    '<!DOCTYPE svg SYSTEM "https://evil.test/x">'+wrap(path),
    '<?xml-stylesheet href="https://evil.test/x"?>'+wrap(path),
    '<?foo bar?>'+wrap(path), '<?xml version="1.0" encoding="UTF-16"?>'+wrap(path),
    '<?xml version="1.1"?>'+wrap(path),
    wrap('<circle r="2" r="3"/>'), wrap('<g>'+path+'</svg>'),
    wrap('<circle r="2" xlink:href="#x"/>'),
  ])("rejects malformed XML, encodings and references %s", (xml) => expect(classifyIconColour(encode(xml))).toEqual({ one: false }))

  test("strict UTF-8; canonical UTF-8 declaration and comments are safe", () => {
    expect(classifyIconColour(new Uint8Array([0xc0, 0xaf]))).toEqual({ one: false })
    expect(classifyIconColour(new Uint8Array([0xff, 0xfe, 60, 0]))).toEqual({ one: false })
    expect(classifyIconColour(encode('<?xml version="1.0" encoding="UTF-8"?>'+wrap('<!-- kept -->'+path)))).toEqual({ one: true, light: '#ffffff' })
  })

  test("65,536 inclusive, +1 excluded; depth and element counts bounded", () => {
    const xml = wrap(path)
    const exact = xml + ' '.repeat(ICON_COLOUR_MAX_BYTES - encode(xml).byteLength)
    expect(classifyIconColour(encode(exact))).toEqual({ one: true, light: '#ffffff' })
    expect(classifyIconColour(encode(exact+' '))).toEqual({ one: false })
    expect(classify('<g>'.repeat(31)+path+'</g>'.repeat(31))).toEqual({ one: false })
    expect(classify('<circle r="1"/>'.repeat(1_024))).toEqual({ one: false })
    expect(classify('<g>'.repeat(30)+path+'</g>'.repeat(30))).toEqual({ one: true, light: '#ffffff' })
    expect(classify('<circle r="1"/>'.repeat(1_023))).toEqual({ one: true, light: '#ffffff' })
  })

  test("approved neutral threshold, leaf hue, capped chroma and sRGB gamut", () => {
    expect(classify(path, 'fill="#777"')).toEqual({ one: true, light: '#ffffff' })
    expect(classify(path, 'fill="#1f2937"')).toMatchObject({ one: true })
    // Independently measure emitted sRGB via the forward OKLab matrix.
    for (const original of ['#1f2937', '#b45309', '#0369a1', '#ff0000', '#00ff00', '#0000ff']) {
      const result = classify(path, `fill="${original}"`)
      expect(result.one).toBe(true)
      if (!result.one) continue
      const lab = (hex: string) => {
        const [r,g,b] = [1,3,5].map(i => {
          const x = parseInt(hex.slice(i,i+2),16)/255
          return x <= .04045 ? x/12.92 : ((x+.055)/1.055)**2.4
        })
        const l=Math.cbrt(.4122214708*r+.5363325363*g+.0514459929*b)
        const m=Math.cbrt(.2119034982*r+.6806995451*g+.1073969566*b)
        const s=Math.cbrt(.0883024619*r+.2817188376*g+.6299787005*b)
        return [.2104542553*l+.793617785*m-.0040720468*s,1.9779984951*l-2.428592205*m+.4505937099*s,.0259040371*l+.7827717662*m-.808675766*s]
      }
      const [l,a,b] = lab(result.light), [,oa,ob] = lab(original)
      expect(l).toBeCloseTo(.85, 2)
      expect(Math.hypot(a,b)).toBeLessThanOrEqual(.122)
      const angle = Math.atan2(b,a)-Math.atan2(ob,oa)
      expect(Math.abs(Math.atan2(Math.sin(angle),Math.cos(angle)))).toBeLessThan(.06)
      expect(result.light).not.toBe('#ffffff')
    }
  })
})
