import ts from "typescript"
import { Tokenizer, type Token } from "parse5"

const names = (value: string) => new Set(value.split(" "))
// Keep the C01 host/attribute/URL policy: these parsers return inert data.
export const hosts = names(
  "a abbr address article aside b bdi bdo blockquote br button caption cite code col colgroup data dd del details dfn div dl dt em figcaption figure footer h1 h2 h3 h4 h5 h6 header hgroup hr i img ins kbd li main mark nav ol p pre q rp rt ruby s samp section small span strong sub summary sup table tbody td tfoot th thead time tr u ul var wbr"
)
export const blocked = names(
  "script iframe object embed template noscript noembed noframes xmp plaintext math link meta base input source track audio video"
)
export const literals = names(
  "id class title style lang dir role alt width height colspan rowspan scope headers datetime open start reversed value type"
)
// React's documented unitless properties; numeric lengths are deliberately narrow.
export const unitless = names(
  "animationIterationCount aspectRatio borderImageOutset borderImageSlice borderImageWidth boxFlex boxFlexGroup boxOrdinalGroup columnCount columns flex flexGrow flexPositive flexShrink flexNegative flexOrder gridArea gridRow gridRowEnd gridRowSpan gridRowStart gridColumn gridColumnEnd gridColumnSpan gridColumnStart fontWeight lineClamp lineHeight opacity order orphans scale tabSize widows zIndex zoom fillOpacity floodOpacity stopOpacity strokeDasharray strokeDashoffset strokeMiterlimit strokeOpacity strokeWidth"
)

// Decode entity tokens only, never tokenize synthesized markup or round-trip HTML.
export function decode(value: string): string {
  return value.replace(
    /&(?:#[xX][\da-fA-F]+|#\d+|[a-zA-Z][\da-zA-Z]*);/g,
    (entity) => {
      let decoded = ""
      const chars = (token: Token.CharacterToken) => {
        decoded += token.chars
      }
      const noop = () => {}
      new Tokenizer(
        {},
        {
          onCharacter: chars,
          onWhitespaceCharacter: chars,
          onNullCharacter: chars,
          onComment: noop,
          onDoctype: noop,
          onStartTag: noop,
          onEndTag: noop,
          onEof: noop,
        }
      ).write(entity, true)
      return decoded
    }
  )
}

export function fold(value: string): string {
  const lines = value.replace(/\r\n?/g, "\n").split("\n")
  return lines
    .map((line, i) => {
      let text = line.replace(/\t/g, " ")
      if (i > 0) text = text.replace(/^ +/, "")
      if (i < lines.length - 1) text = text.replace(/ +$/, "")
      return text
    })
    .filter((line) => line !== "")
    .join(" ")
}

// Syntax that changes no value: parentheses, `!`, type assertions, `as`, `satisfies`.
export const transparent = (node: ts.Expression): ts.Expression => {
  while (ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node) || ts.isTypeAssertionExpression(node) ||
    ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) node = node.expression
  return node
}
export const isJsx = (node: ts.Node) =>
  ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node)
