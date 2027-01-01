import { v, Infer } from "convex/values"
import type { GenericValidator } from "convex/values"
import type { Id } from "../_generated/dataModel"
import type { PublicRelationCard } from "./contentTypes/publicProjection"
import { imageField } from "./blocks/fields"
import { menuBlockValidator } from "./blocks/keptFields"
import { icon } from "./blocks/primitives"

export const DEFAULT_MENU_SLUGS = ["primary", "footer", "mobile"] as const

export const MENU_ICON_NAMES = [
  "FileText",
  "Users",
  "Building",
  "Briefcase",
  "Phone",
  "Mail",
  "Calendar",
  "Clock",
  "MapPin",
  "Star",
  "Heart",
  "Award",
  "BookOpen",
  "Video",
  "Image",
  "Camera",
  "Mic",
  "Music",
  "Settings",
  "HelpCircle",
  "Info",
  "AlertCircle",
  "CheckCircle",
  "ArrowRight",
  "ExternalLink",
  "Download",
  "Upload",
  "Share",
  "Home",
  "User",
  "Search",
  "Menu",
  "X",
  "Plus",
  "Minus",
  "ChevronRight",
  "ChevronDown",
  "ChevronUp",
  "ChevronLeft",
  "Scissors",
  "Sparkles",
  "Zap",
  "Shield",
  "Lock",
  "Unlock",
] as const

export type MenuIconName = (typeof MENU_ICON_NAMES)[number]

// ---- canonical static panel model ---------------------------

export const l10nValidator = v.record(v.string(), v.string())
export type L10n = Infer<typeof l10nValidator>

export const targetValidator = v.union(
  v.object({ type: v.literal("internal"), pageId: v.id("pages") }),
  v.object({
    type: v.literal("external"),
    url: v.string(),
    openInNewTab: v.optional(v.boolean()),
    localizedUrls: v.optional(l10nValidator),
  }),
  v.object({ type: v.literal("anchor"), anchor: v.string() }),
  v.object({ type: v.literal("placeholder") })
)
export type Target = Infer<typeof targetValidator>

// `imageField` already owns scalar `alt`; canonical menus replace only that
// leaf with a locale bag while deriving every other image field from the
// shared primitive.
export const menuImageValidator = imageField
  .omit("alt")
  .extend({ alt: l10nValidator })
export type MenuImage = Infer<typeof menuImageValidator>

const sectionSpanValidator = v.union(
  v.literal(1),
  v.literal(2),
  v.literal(3),
  v.literal(4)
)

/**
 * One validator factory owns the canonical authoring and future resolved
 * trees. Separate generic parameters keep label, target, and image inference
 * concrete instead of collapsing the leaves to a common supertype.
 */
const menuIconValidator = icon().validator
const iconPlacementValidator = v.union(v.literal("left"), v.literal("right"))
const resolvedMenuIconValidator = v.union(v.string(), imageField.extend({
  iconColour: v.optional(v.union(
    v.object({ one: v.literal(false) }),
    v.object({ one: v.literal(true), light: v.string() })
  )),
}))

export function buildNavTree<
  L extends GenericValidator,
  T extends GenericValidator,
  I extends GenericValidator,
  C extends GenericValidator,
  B extends GenericValidator,
>(label: L, target: T, image: I, iconValue: C, blocks: B) {
  const link = v.object({
    id: v.string(),
    label,
    description: v.optional(label),
    icon: v.optional(iconValue),
    iconPlacement: v.optional(iconPlacementValidator),
    target,
    isDisabled: v.optional(v.boolean()),
  })
  const section = v.union(
    v.object({
      id: v.string(),
      kind: v.literal("linkGroup"),
      span: v.optional(sectionSpanValidator),
      heading: v.optional(label),
      links: v.array(link),
    }),
    v.object({
      id: v.string(),
      kind: v.literal("featured"),
      span: v.optional(sectionSpanValidator),
      image: v.optional(image),
      heading: label,
      description: v.optional(label),
      target: v.optional(target),
      link: v.optional(v.object({ label, target })),
    }),
    v.object({
      id: v.string(),
      kind: v.literal("dynamicList"),
      span: v.optional(sectionSpanValidator),
      heading: v.optional(label),
      source: v.object({
        pageType: v.string(),
        limit: v.number(),
      }),
      seeAll: v.optional(
        v.object({
          label,
          target,
        })
      ),
    })
  )
  const sectionRegion = v.object({ sections: v.array(section) })

  return v.object({
    id: v.string(),
    label,
    target: v.optional(target),
    icon: v.optional(iconValue),
    iconPlacement: v.optional(iconPlacementValidator),
    panel: v.optional(
      v.union(
        v.object({
          columns: sectionSpanValidator,
          sections: v.array(section),
          footer: v.optional(sectionRegion),
          blocks: v.optional(blocks),
        }),
        v.object({
          layout: v.literal("columns"),
          columns: v.array(
            v.object({
              id: v.string(),
              sections: v.array(section),
            })
          ),
          footer: v.optional(sectionRegion),
          title: v.optional(label),
          description: v.optional(label),
        })
      )
    ),
    isDisabled: v.optional(v.boolean()),
  })
}

export const navItemValidator = buildNavTree(
  l10nValidator,
  targetValidator,
  menuImageValidator,
  menuIconValidator,
  // Each language has its own blocks, as on a page.
  v.record(v.string(), v.array(menuBlockValidator))
)
export type NavItem = Infer<typeof navItemValidator>
export type Panel = NonNullable<NavItem["panel"]>
export type LegacyPanel = Extract<Panel, { columns: number }>
export type ColumnPanel = Extract<Panel, { layout: "columns" }>
export type PanelSection = LegacyPanel["sections"][number]
export type NavLink = Extract<PanelSection, { kind: "linkGroup" }>["links"][number]
export type DynamicListSource = Extract<
  PanelSection,
  { kind: "dynamicList" }
>["source"]

export const localeMenuImageValidator = imageField
  .omit("alt")
  .extend({ alt: v.string() })
export const localeNavItemValidator = buildNavTree(
  v.string(),
  targetValidator,
  localeMenuImageValidator,
  menuIconValidator,
  v.array(menuBlockValidator)
)
export type LocaleNavItem = Infer<typeof localeNavItemValidator>
export type LocalePanelSection = Extract<
  NonNullable<LocaleNavItem["panel"]>,
  { columns: number }
>["sections"][number]

export const canonicalResolvedTargetValidator = v.union(
  v.object({
    type: v.literal("internal"),
    url: v.optional(v.string()),
  }),
  v.object({
    type: v.literal("external"),
    url: v.string(),
    openInNewTab: v.optional(v.boolean()),
  }),
  v.object({ type: v.literal("anchor"), url: v.string() }),
  v.object({ type: v.literal("placeholder"), url: v.literal("#") })
)
export const canonicalResolvedImageValidator = v.object({
  url: v.optional(v.string()),
  alt: v.string(),
})
export const canonicalResolvedNavItemValidator = buildNavTree(
  v.string(),
  canonicalResolvedTargetValidator,
  canonicalResolvedImageValidator,
  resolvedMenuIconValidator,
  v.array(menuBlockValidator)
)
export type CanonicalResolvedNavItem = Infer<
  typeof canonicalResolvedNavItemValidator
>

export type ResolvedPanelSection = Extract<
  NonNullable<CanonicalResolvedNavItem["panel"]>,
  { columns: number }
>["sections"][number]

export type MenuCardsBySource = Record<string, PublicRelationCard[]>

export function dynamicListSourceKey(source: DynamicListSource): string {
  return `${source.pageType}:${source.limit}`
}

export function collectDynamicListSources(
  ...navTrees: ReadonlyArray<readonly (NavItem | CanonicalResolvedNavItem)[]>
): DynamicListSource[] {
  const sources = new Map<string, DynamicListSource>()
  for (const nav of navTrees) {
    for (const item of nav) {
      for (const { section } of panelSections<PanelSection | ResolvedPanelSection>(item.panel)) {
        if (section.kind === "dynamicList")
          sources.set(dynamicListSourceKey(section.source), section.source)
      }
    }
  }
  return [...sources.values()]
}

export type MenuReferenceTarget = {
  targetId: Id<"pages">
  path: string
}

export function menuNodeSegment(id: string): string {
  return `id:${encodeURIComponent(id)}`
}

/**
 * The place of a block in a panel, for the stored list of what a language change
 * touches. The type stands in the path, not in a field of its own: the database of
 * an older version refuses a new field, and the list stays after the blocks are gone.
 */
export const menuBlockNodePath = (itemId: string, type: string, blockId: string): string =>
  `${menuNodeSegment(itemId)}/blocks/${menuNodeSegment(type)}/${menuNodeSegment(blockId)}`

/** The type of the block that such a path names. Undefined for an item or a link, and when the path was cut before the end of the type. */
export function menuNodeBlockType(nodePath: string): string | undefined {
  const type = /^id:[^/]*\/blocks\/id:([^/]+)\//.exec(nodePath)?.[1]
  return type && decodeURIComponent(type)
}

export function walkCanonicalMenuTargets(
  nav: readonly NavItem[]
): MenuReferenceTarget[] {
  const targets: MenuReferenceTarget[] = []
  mapCanonicalMenuTargets(nav, (target, path) => {
    if (target.type === "internal") targets.push({ targetId: target.pageId, path })
    return target
  })
  return targets
}

/** Stable node IDs own targets; physical paths locate materialized references. */
export function mapCanonicalMenuTargets(
  nav: readonly NavItem[],
  map: (target: Target, path: string, nodeId: string) => Target
): NavItem[] {
  const visitSection = (
    section: PanelSection,
    sectionPath: string
  ): PanelSection => {
    if (section.kind === "linkGroup") {
      return {
        ...section,
        links: section.links.map((link) => ({
          ...link,
          target: map(
            link.target,
            `${sectionPath}/links/${menuNodeSegment(link.id)}/target`,
            link.id
          ),
        })),
      }
    }
    if (section.kind === "dynamicList") {
      return {
        ...section,
        ...(section.seeAll ? {
          seeAll: {
            ...section.seeAll,
            target: map(section.seeAll.target, `${sectionPath}/seeAll/target`, section.id),
          },
        } : {}),
      }
    }
    if (section.link) {
      return {
        ...section,
        link: {
          ...section.link,
          target: map(section.link.target, `${sectionPath}/link/target`, section.id),
        },
      }
    }
    return section.target
      ? { ...section, target: map(section.target, `${sectionPath}/target`, section.id) }
      : section
  }
  return nav.map((item) => {
    const itemPath = `nav/${menuNodeSegment(item.id)}`
    const paths = new Map(
      panelSections(item.panel).map(({ section, path }) => [section, path])
    )
    return {
      ...item,
      ...(item.target ? {
        target: map(item.target, `${itemPath}/target`, item.id),
      } : {}),
      ...(item.panel ? {
        panel: mapPanelSections(item.panel, (sections) => sections.map((section) =>
          visitSection(section, `${itemPath}/panel/${paths.get(section)!}`)
        )),
      } : {}),
    }
  })
}

export function generateMenuId(): string {
  return `menu_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`
}

/** A panel with B in place of its sections, L in place of its own texts, and K in place of its blocks. */
type WithSections<T, B, L, K> = T extends readonly (infer Entry)[]
  ? WithSections<Entry, B, L, K>[]
  : T extends object
    ? {
        [Field in keyof T]: Field extends "sections"
          ? B[]
          : Field extends "title" | "description"
            ? L
            : Field extends "blocks"
              ? K
              : WithSections<T[Field], B, L, K>
      }
    : T

/** The two persisted layouts share one traversal and mapping boundary. */
export type PanelTree<B, L = unknown, K = unknown> = WithSections<Panel, B, L, K>

/** The blocks of a panel: for each language its own in the stored menu, and one list in the menu of one language. */
export function panelBlocks<K>(panel: PanelTree<unknown, unknown, K> | undefined): K | undefined {
  return panel && !isColumnPanel(panel) ? panel.blocks : undefined
}

export function isColumnPanel<P extends { columns: unknown }>(
  panel: P
): panel is Extract<P, { layout: "columns" }> {
  return "layout" in panel && panel.layout === "columns"
}

/** Panel-relative location for references; never a translation identity. */
export function panelSections<B extends { id: string }>(
  panel: PanelTree<B> | undefined
) {
  const entries: { section: B; path: string }[] = []
  if (!panel) return entries
  const add = (sections: B[], path: string) => {
    for (const section of sections)
      entries.push({
        section,
        path: `${path}/${menuNodeSegment(section.id)}`,
      })
  }
  if (isColumnPanel(panel)) {
    for (const col of panel.columns)
      add(
        col.sections,
        `columns/${menuNodeSegment(col.id)}/sections`
      )
  } else add(panel.sections, "sections")
  add(panel.footer?.sections ?? [], "footer/sections")
  return entries
}

/** Transform section values without changing their region, order or column metadata. */
export function mapPanelSections<B, R, L, K>(
  panel: PanelTree<B, L, K>,
  map: (sections: B[]) => R[]
): PanelTree<R, L, K> {
  // Visit the body before the footer, just like panelSections. Do not add
  // absent optional fields while mapping otherwise unchanged stored values.
  const { footer, ...panelBody } = panel
  const body = isColumnPanel(panelBody)
    ? {
        ...panelBody,
        columns: panelBody.columns.map((col) => ({
          ...col,
          sections: map(col.sections),
        })),
      }
    : { ...panelBody, sections: map(panelBody.sections) }
  return footer
    ? { ...body, footer: { ...footer, sections: map(footer.sections) } }
    : body
}

/** The menu without each item and each link that is switched off. */
export const switchedOn = (nav: readonly NavItem[]): NavItem[] =>
  nav.filter((item) => !item.isDisabled).map((item) => item.panel
    ? {
        ...item,
        panel: mapPanelSections(item.panel, (sections) => sections.map((section) =>
          section.kind === "linkGroup" ? { ...section, links: section.links.filter((link) => !link.isDisabled) } : section
        )),
      }
    : item)

/** Explicit editor conversion only: legacy rows keep their start-column ownership. */
export function legacyToColumns(panel: LegacyPanel): ColumnPanel {
  const copy = structuredClone(panel)
  const convertSection = (section: PanelSection): PanelSection => {
    delete section.span
    if (section.kind === "featured" && section.target) {
      section.link = { label: { ...section.heading }, target: section.target }
      delete section.target
    }
    return section
  }
  const completeRow =
    panel.sections.reduce((sum, section) => sum + (section.span ?? 1), 0) ===
    panel.columns
  const columns: ColumnPanel["columns"] = completeRow
    ? copy.sections.map((section, index) => ({
        id: `column-${index + 1}`,
        sections: [convertSection(section)],
      }))
    : Array.from({ length: panel.columns }, (_, index) => ({
        id: `column-${index + 1}`,
        sections: [],
      }))
  if (!completeRow) {
    let start = 0
    for (const section of copy.sections) {
      const span = section.span ?? 1
      if (start + span > panel.columns) start = 0
      columns[start]!.sections.push(convertSection(section))
      start += span
      if (start >= panel.columns) start = 0
    }
  }
  return {
    layout: "columns",
    columns,
    ...(copy.footer
      ? { footer: { sections: copy.footer.sections.map(convertSection) } }
      : {}),
  }
}

/** Compare both save paths against the same stored conversion, without mutation. */
export function menuConversionBaseline(
  existing: readonly NavItem[],
  next: readonly { id: string; panel?: PanelTree<{ id: string }> }[]
): NavItem[] {
  const nextItems = new Map(next.map((item) => [item.id, item]))
  const nextColumnSections = new Set(
    next.flatMap((item) =>
      item.panel && isColumnPanel(item.panel)
        ? panelSections(item.panel).map(({ section }) => section.id)
        : []
    )
  )
  return existing.map((item) => {
    if (!item.panel || isColumnPanel(item.panel)) return item
    const originalSections = new Map(
      panelSections(item.panel).map(({ section }) => [section.id, section])
    )
    const converted = legacyToColumns(item.panel)
    const convertedSections = new Map(
      panelSections(converted).map(({ section }) => [section.id, section])
    )
    // Item identity owns panel layout; only destination section identity seeds text.
    const nextPanel = nextItems.get(item.id)?.panel
    return {
      ...item,
      panel: mapPanelSections(
        nextPanel && isColumnPanel(nextPanel) ? converted : item.panel,
        (sections) =>
          sections.map((section) =>
            nextColumnSections.has(section.id)
              ? convertedSections.get(section.id)!
              : originalSections.get(section.id)!
          )
      ),
    }
  })
}
