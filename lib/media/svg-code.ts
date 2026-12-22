/**
 * Warning-only text scan, never a sanitizer or an execution-safety guarantee.
 * Covers literal script/foreignObject elements, on* attributes (any case), and
 * href/xlink:href outside this file, including whitespace-obfuscated schemes.
 * Skips comments and CDATA. Misses XML entity expansion, encoded names, malformed
 * markup and other parser/CDATA tricks; it does not inspect CSS or fetch links.
 * Cost of a miss: a missing warning. Consumers must render SVG through <img>,
 * never inline. A direct raw storage URL retains the accepted D14 execution risk.
 * Work is bounded to the first 10 MiB of UTF-8 text (the existing media limit).
 */
const MAX_SCAN_BYTES = 10 * 1024 * 1024

function boundedText(text: string): string {
  let bytes = 0
  let end = 0
  while (end < text.length && bytes < MAX_SCAN_BYTES) {
    const point = text.codePointAt(end)!
    const size = point <= 0x7f ? 1 : point <= 0x7ff ? 2 : point <= 0xffff ? 3 : 4
    if (bytes + size > MAX_SCAN_BYTES) break
    bytes += size
    end += point > 0xffff ? 2 : 1
  }
  return text.slice(0, end)
}

export function countSvgCode(text: string): { scripts: number; links: number } {
  let scripts = 0
  let links = 0
  // Quoted values may contain >; tags in comments/CDATA are not elements.
  const tags = /<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[[\s\S]*?(?:\]\]>|$)|<([a-z][\w:.-]*)(?=[\s/>])((?:"[^"]*"|'[^']*'|[^'"<>])*)>/gi
  for (const tag of boundedText(text).matchAll(tags)) {
    if (!tag[1]) continue
    const name = tag[1].toLowerCase()
    if (name === "script" || name === "foreignobject") scripts++
    const attributes = /([^\s=/'"<>`]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
    for (const attribute of tag[2].matchAll(attributes)) {
      const attrName = attribute[1].toLowerCase()
      if (attrName.startsWith("on")) scripts++
      if (attrName !== "href" && attrName !== "xlink:href") continue
      const value = (attribute[2] ?? attribute[3] ?? attribute[4] ?? "")
        .replace(/[\s\x00-\x1f\x7f-\x9f]/g, "")
        .toLowerCase()
      // Empty and fragment-only references stay within the file. Relative
      // paths, network paths, data and every scheme can leave it.
      if (value && !value.startsWith("#")) links++
    }
  }
  return { scripts, links }
}
