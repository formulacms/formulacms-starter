import {
  dynamicListSourceKey,
  isColumnPanel,
  mapPanelSections,
  panelBlocks,
  panelSections,
  type ResolvedPanelSection,
  type CanonicalResolvedNavItem,
  type MenuCardsBySource,
  type PanelTree,
} from "@/convex/lib/menu"

type Reason =
  | "Switched off"
  | "No address"
  | "No published items"
  | "Empty"
  | "parent hidden"
  | null
type Kind = "item" | "panel" | "column" | "section" | "link" | "seeAll" | "image"
export type MenuDecision = { kind: Kind; shown: boolean; reason: Reason }
type ResolvedTarget = NonNullable<CanonicalResolvedNavItem["target"]>
type ResolvedPanel = NonNullable<CanonicalResolvedNavItem["panel"]>

export type ShownTarget = ResolvedTarget & { url: string }

type ShownLink<T> = Omit<T, "target"> & { target: ShownTarget }
type LinkGroup = Extract<ResolvedPanelSection, { kind: "linkGroup" }>
type Featured = Extract<ResolvedPanelSection, { kind: "featured" }>
type DynamicList = Extract<ResolvedPanelSection, { kind: "dynamicList" }>
export type ShownPanelSection =
  | (Omit<LinkGroup, "links"> & {
      links: ShownLink<LinkGroup["links"][number]>[]
    })
  | (Omit<Featured, "target" | "link"> & {
      target?: ShownTarget
      link?: ShownLink<NonNullable<Featured["link"]>>
    })
  | (Omit<DynamicList, "seeAll"> & {
      seeAll?: ShownLink<NonNullable<DynamicList["seeAll"]>>
    })
/** The decision leaves out the blocks of a panel: the header gets them drawn (`publicMenu`). */
export type ShownNavItem<Blocks = undefined> = Omit<CanonicalResolvedNavItem, "target" | "panel"> &
  (
    | { target: ShownTarget; panel?: undefined }
    | { target?: ShownTarget; panel: PanelTree<ShownPanelSection, string, Blocks> }
  )

function withoutBlocks(panel: ResolvedPanel): PanelTree<ResolvedPanelSection, string, undefined> {
  if (isColumnPanel(panel)) return panel
  const { blocks: _blocks, ...rest } = panel
  void _blocks
  return rest
}

/**
 * Public visibility owns no language/publication reads: it consumes the resolved
 * locale tree and published cards. Missing text is already omitted upstream.
 * Anonymous leaves use parent-relative IDs (:panel, :link, :seeAll, :image).
 * Empty containers retain their children's own reasons; explicit ancestor
 * suppression wins over a descendant's own switch/address/content reason.
 */
export function decideMenu(
  items: CanonicalResolvedNavItem[],
  cardsBySource: MenuCardsBySource
): { items: ShownNavItem[]; nodes: Map<string, MenuDecision> } {
  const nodes = new Map<string, MenuDecision>()
  const put = (id: string, kind: Kind, reason: Reason) => {
    nodes.set(id, { kind, shown: reason === null, reason })
    return reason === null
  }
  const gate = (dead: boolean, own: Reason): Reason =>
    dead ? "parent hidden" : own
  const addressReason = (target?: ResolvedTarget): Reason => {
    if (!target?.url?.trim()) return "No address"
    // Keep authored labels visible. Renderers guard hrefs and show unsafe
    // destinations as plain text, while missing addresses remain omitted.
    return null
  }
  const admitTarget = (
    target: ResolvedTarget | undefined,
    id: string,
    dead: boolean,
    kind: "link" | "seeAll" = "link"
  ): ShownTarget | undefined => {
    if (!target) return undefined
    if (!put(id, kind, gate(dead, addressReason(target)))) return undefined
    if (target.type === "internal") {
      const url = target.url
      return url === undefined ? undefined : { ...target, url }
    }
    return target
  }
  const link = <T extends { target: ResolvedTarget; isDisabled?: boolean }>(
    value: T,
    id: string,
    kind: "link" | "seeAll",
    dead: boolean
  ): ShownLink<T> | undefined => {
    if (value.isDisabled) {
      put(id, kind, gate(dead, "Switched off"))
      return undefined
    }
    const target = admitTarget(value.target, id, dead, kind)
    return target ? { ...value, target } : undefined
  }

  const section = (
    value: ResolvedPanelSection,
    dead: boolean
  ): ShownPanelSection | undefined => {
    const off = gate(dead, null)
    if (value.kind === "linkGroup") {
      const links = value.links
        .map((entry) => link(entry, entry.id, "link", dead))
        .filter((entry) => entry !== undefined)
      return put(value.id, "section", off ?? (links.length ? null : "Empty"))
        ? { ...value, links }
        : undefined
    }
    if (value.kind === "dynamicList") {
      const reason =
        off ??
        ((cardsBySource[dynamicListSourceKey(value.source)]?.length ?? 0)
          ? null
          : "No published items")
      const seeAll =
        value.seeAll &&
        link(value.seeAll, `${value.id}:seeAll`, "seeAll", reason !== null)
      return put(value.id, "section", reason) ? { ...value, seeAll } : undefined
    }
    // A card's destination is optional; only ancestor/disabled state can
    // suppress its content, image, and independently resolved Link.
    const { target: rawTarget, ...card } = value
    const target = admitTarget(rawTarget, `${value.id}:target`, dead)
    const featuredLink =
      value.link && link(value.link, `${value.id}:link`, "link", off !== null)
    if (value.image)
      put(`${value.id}:image`, "image", off ? "parent hidden" : null)
    if (!put(value.id, "section", off)) return undefined
    return { ...card, ...(target ? { target } : {}), link: featuredLink }
  }
  const panel = (
    value: ResolvedPanel,
    id: string,
    dead: boolean
  ): PanelTree<ShownPanelSection, string, undefined> | undefined => {
    const blocks = panelBlocks(value)
    let result: PanelTree<ShownPanelSection, string, undefined> = mapPanelSections(withoutBlocks(value), (sections) =>
      sections.flatMap((entry) => {
        const shown = section(entry, dead)
        return shown ? [shown] : []
      })
    )
    if (isColumnPanel(result)) {
      result = {
        ...result,
        columns: result.columns.filter((col) =>
          put(col.id, "column", gate(dead, col.sections.length ? null : "Empty"))
        ),
      }
    }
    if (result.footer?.sections.length === 0) delete result.footer
    return put(
      id,
      "panel",
      gate(dead, panelSections(result).length || blocks?.length ? null : "Empty")
    )
      ? result
      : undefined
  }

  // Both launch surfaces keep panels. Footer-only suppression is deferred R2.
  const shown = items.flatMap((item): ShownNavItem[] => {
    const off: Reason = item.isDisabled ? "Switched off" : null
    const { target: rawTarget, ...value } = item
    const target = admitTarget(rawTarget, `${item.id}:target`, off !== null)
    const shownPanel =
      item.panel && panel(item.panel, `${item.id}:panel`, off !== null)
    const reason =
      off ?? (shownPanel || target ? null : item.panel ? "Empty" : "No address")
    if (!put(item.id, "item", reason)) return []
    if (shownPanel)
      return [{ ...value, ...(target ? { target } : {}), panel: shownPanel }]
    return target ? [{ ...value, target, panel: undefined }] : []
  })
  return { items: shown, nodes }
}
