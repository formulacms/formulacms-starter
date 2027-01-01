import {
  mapPanelSections,
  panelBlocks,
  panelSections,
  type CanonicalResolvedNavItem,
  type LocaleNavItem,
  type LocalePanelSection,
  type NavItem,
  type PanelSection,
  type ResolvedPanelSection,
  type Target,
} from "@/convex/lib/menu"
import { readBlockDefinition } from "@/convex/lib/blocks"
import { isBlockModuleRendered } from "@/convex/lib/blocks/identity"
import { isUploadedIconValue } from "@/convex/lib/blocks/primitives"
import type { StoredBlock } from "@/convex/lib/blocks/keptFields"
import { localizeCanonicalNav } from "@/convex/lib/menu/canonical"
import { mergeLocale, replaceDefaultLocale } from "./locale-projection"

type PublicTarget = NonNullable<CanonicalResolvedNavItem["target"]>
type Entry = { target?: Target | PublicTarget; icon?: CanonicalResolvedNavItem["icon"] | NavItem["icon"] }

/** Each part of a menu that has an address, by its id. */
function entries(nav: readonly (NavItem | CanonicalResolvedNavItem)[]): Map<string, Entry> {
  return new Map(nav.flatMap((item): [string, Entry][] => [
    [item.id, item],
    ...panelSections<PanelSection | ResolvedPanelSection>(item.panel).flatMap(({ section }): [string, Entry][] => {
      if (section.kind === "linkGroup") return section.links.map((link) => [link.id, link])
      if (section.kind === "dynamicList") return section.seeAll ? [[`${section.id}:seeAll`, section.seeAll]] : []
      return [[section.id, section], ...(section.link ? [[`${section.id}:link`, section.link] as [string, Entry]] : [])]
    }),
  ]))
}

/**
 * The menu that visitors get after Save: the draft goes through the steps of Save
 * and of the public query. `shown` is the saved menu as visitors get it now. Only
 * the server knows whether a page is published, so a page to which the saved menu
 * has no link counts as published until Save. `modules` says which modules of
 * blocks are on.
 */
export function menuAfterSave({ draft, saved, shown, modules, locale, defaultLocale }: {
  draft: readonly LocaleNavItem[]
  saved: readonly NavItem[]
  shown: readonly CanonicalResolvedNavItem[]
  modules?: Readonly<Record<string, boolean>>
  locale: string
  defaultLocale: string
}): CanonicalResolvedNavItem[] {
  // Visitors have no menu in this language.
  if (shown.length === 0 && localizeCanonicalNav(saved, locale).length > 0) return []
  let next = saved
  try {
    next = locale === defaultLocale ? replaceDefaultLocale(saved, defaultLocale, draft) : mergeLocale(saved, locale, draft)
  } catch {
    // The menu was changed elsewhere, and Save refuses this draft.
  }
  const publicEntries = entries(shown)
  const addresses = new Map<string, string | undefined>()
  for (const [id, { target }] of entries(saved)) {
    const found = publicEntries.get(id)?.target
    if (target?.type === "internal" && "pageId" in target && found?.type === "internal")
      addresses.set(target.pageId, "url" in found ? found.url : undefined)
  }
  const address = (target: Target): PublicTarget => {
    if (target.type === "internal") return { type: "internal", url: addresses.has(target.pageId) ? addresses.get(target.pageId) : "/" }
    if (target.type === "external") return { type: "external", url: target.localizedUrls?.[locale] || target.url }
    return target.type === "anchor" ? { type: "anchor", url: target.anchor } : { type: "placeholder", url: "#" }
  }
  // An uploaded icon has its address from the saved menu.
  const icon = (id: string, value: LocaleNavItem["icon"]) =>
    isUploadedIconValue(value) ? (publicEntries.get(id)?.icon as CanonicalResolvedNavItem["icon"]) : (value as string | undefined)
  const sections = (values: LocalePanelSection[]) => values.map((section): ResolvedPanelSection => {
    if (section.kind === "linkGroup")
      return { ...section, links: section.links.map((link) => ({ ...link, icon: icon(link.id, link.icon), target: address(link.target) })) }
    if (section.kind === "dynamicList")
      return { ...section, seeAll: section.seeAll && { ...section.seeAll, target: address(section.seeAll.target) } }
    return {
      ...section,
      image: section.image && { alt: section.image.alt },
      target: section.target && address(section.target),
      link: section.link && { ...section.link, target: address(section.link.target) },
    }
  })
  const isShown = (block: StoredBlock) => {
    const definition = readBlockDefinition(block.type)
    return block.enabled && definition !== undefined && isBlockModuleRendered(definition, { moduleAvailability: modules })
  }
  return localizeCanonicalNav(next, locale).map((item) => ({
    ...item,
    icon: icon(item.id, item.icon),
    target: item.target && address(item.target),
    panel: item.panel && {
      ...mapPanelSections(item.panel, sections),
      ...(panelBlocks(item.panel) && { blocks: panelBlocks(item.panel)!.filter(isShown) }),
    },
  }))
}
