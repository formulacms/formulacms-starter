export type TweakClassLiteral = {
  start: number
  end: number
  value: string
  quote: string
}

export type TweakClassNameShape =
  | { kind: "none" }
  | {
      kind: "literal"
      attributeStart: number
      attributeEnd: number
      literal: TweakClassLiteral
    }
  | {
      kind: "cn"
      attributeStart: number
      attributeEnd: number
      callClose: number
      needsComma: boolean
      conditionalClassValues: string[]
      literals: TweakClassLiteral[]
    }
  | {
      kind: "unsupported"
      attributeStart: number
      attributeEnd: number
    }

export type TweakLocationEntry = {
  loc: string
  file: string
  line: number
  column: number
  tag: string
  /** Only on a component tag: `next/link`, or a part: its own file has its styles, and the classes of the tag come after them. */
  component?: "link" | "part"
  start: number
  end: number
  insertAttributeAt: number
  templateWide: boolean
  /** Conservative binding for a directly rendered primary leaf. */
  contentPath?: string
  /** Qualified runtime block.items.map index from an explicit helper path. */
  contentPathExpression?: string
  /** The attribute that holds the classes. */
  attribute: "className" | "buttonClassName"
  className: TweakClassNameShape
}

export function enumerateTweakLocations(
  source: string,
  file: string
): TweakLocationEntry[]
