import type { TweakTargetMetadata } from "./tweak-target"

type Marked = Pick<TweakTargetMetadata, "loc" | "sourceHash" | "component">

/** Each element with a mark of the block: the loc of a tag, or the class of a part (tweak-loc-stamp.cjs). */
export const MARK = '[data-tweak-loc],[class*="tweak-part-"]'
/** The class that the Block editor adds to the tag of a part: the element that has it takes the classes of that tag. */
export function partMark({ loc, sourceHash }: Marked) {
  const [, line, column] = /:(\d+):(\d+)$/.exec(loc) ?? []
  return `tweak-part-${line}-${column}-${sourceHash.slice(0, 8)}`
}

export type Fiber = { return: Fiber | null; alternate: Fiber | null; memoizedProps: Record<string, unknown> | null }
const fiberOf = (el: Element) => {
  const name = Object.keys(el).find((key) => key.startsWith("__reactFiber$"))
  return name ? (el as unknown as Record<string, Fiber>)[name] : null
}
/** The tag in the code that drew this element, one for each time that it is drawn.
 *  Only React's own tree knows it; without it, null. */
export function drawnBy(el: Element, loc: string): Fiber | null {
  let top: Fiber | null = null
  for (let fiber = fiberOf(el); fiber; fiber = fiber.return) {
    const own = fiber.memoizedProps?.["data-tweak-loc"]
    if (own === loc) top = fiber
    else if (own && top) break
  }
  return top
}
/** The elements that share their tag with no other: one tag drawn on two elements is no place for a look. */
function drawnOnce(elements: Element[], loc: string) {
  const drawn = elements.map((el) => drawnBy(el, loc))
  return elements.filter((_, index) => {
    const own = drawn[index]
    return !own || !drawn.some((other, at) => at !== index && other && (other === own || other === own.alternate))
  }) as HTMLElement[]
}

/** The elements that take the classes of this part, one for each time that it is drawn. */
const facesOf = (root: ParentNode, target: Marked) => drawnOnce([...root.querySelectorAll(`.${partMark(target)}`)], target.loc)

/** The part whose classes this element takes, or else the tag of the block that drew it. Of two parts
 *  on one element (a button that draws itself as a link) it is the outer one: its classes dress the other. */
export function targetOn<T extends Marked>(el: Element, targets: readonly T[]): T | undefined {
  const parts = !el.classList.value.includes("tweak-part-") ? [] : targets.filter((target) => target.component === "part" && el.classList.contains(partMark(target)) && facesOf(el.ownerDocument, target).includes(el as HTMLElement))
  let part = parts[0]
  if (parts.length > 1) for (let fiber = fiberOf(el); fiber; fiber = fiber.return) part = parts.find(({ loc }) => loc === fiber!.memoizedProps?.["data-tweak-loc"]) ?? part
  const own = part ?? targets.find(({ loc }) => loc === el.getAttribute("data-tweak-loc"))
  return own !== part && own?.component === "part" ? undefined : own
}

/** The elements whose look a class on this tag changes. */
export function elementsOf(root: ParentNode, target: Marked): HTMLElement[] {
  return target.component === "part" ? facesOf(root, target)
    : [...root.querySelectorAll<HTMLElement>("[data-tweak-loc]")].filter((el) => el.dataset.tweakLoc === target.loc)
}
/** Whether the same tag drew both elements. */
export const isSameTag = (a: Element, b: Element) => {
  const loc = a.getAttribute("data-tweak-loc")
  return (!!loc && loc === b.getAttribute("data-tweak-loc")) || [...a.classList].some((token) => token.startsWith("tweak-part-") && b.classList.contains(token))
}
