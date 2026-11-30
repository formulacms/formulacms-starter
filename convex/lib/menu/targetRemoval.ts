import type { Id } from "../../_generated/dataModel"
import type { NavItem, Panel, PanelSection, Target } from "../menu"

/** Remove references with their text, without touching the caller's tree. */
export function removePageLinks(
  nav: NavItem[],
  pageIds: Id<"pages"> | ReadonlySet<Id<"pages">>
): { nav: NavItem[]; removed: number } {
  const ids = typeof pageIds === "string" ? new Set([pageIds]) : pageIds
  let removed = 0
  const matches = (target: Target | undefined) =>
    target?.type === "internal" && ids.has(target.pageId)
  const sections = (values: PanelSection[]): PanelSection[] => values.map((section) => {
    if (section.kind === "linkGroup") {
      const links = section.links.filter((link) => {
        if (!matches(link.target)) return true
        removed++
        return false
      })
      return links.length === section.links.length ? section : { ...section, links }
    }
    if (section.kind === "featured" && matches(section.link?.target ?? section.target)) {
      removed++
      const next = { ...section }
      // A featured card's link is optional; retain its image and heading.
      if (section.link) delete next.link
      else delete next.target
      return next
    }
    if (section.kind === "dynamicList" && matches(section.seeAll?.target)) {
      removed++
      const next = { ...section }
      delete next.seeAll
      return next
    }
    return section
  })
  const next = nav.flatMap((item): NavItem[] => {
    let result = item
    if (matches(item.target)) {
      removed++
      if (!item.panel) return []
      result = { ...item }
      delete result.target
    }
    if (result.panel) {
      const panel = result.panel
      const before = removed
      const mapped: Panel = "layout" in panel
        ? {
            ...panel,
            columns: panel.columns.map((column) => ({
              ...column,
              sections: sections(column.sections),
            })),
          }
        : { ...panel, sections: sections(panel.sections) }
      if (panel.footer) {
        mapped.footer = { ...panel.footer, sections: sections(panel.footer.sections) }
      }
      if (removed !== before) result = { ...result, panel: mapped }
    }
    return [result]
  })
  return { nav: removed ? next : nav, removed }
}
