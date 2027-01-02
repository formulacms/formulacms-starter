import {
  isColumnPanel,
  mapPanelSections,
  menuConversionBaseline,
  panelBlocks,
  panelSections,
  type PanelSection,
  type L10n,
  type LocalePanelSection,
  type LocaleNavItem,
  type NavItem,
  type NavLink,
  type Target,
} from "@/convex/lib/menu"
import { menuTextKey, menuTextLeaves } from "@/convex/lib/menu/canonical"
import type { Block } from "@/convex/lib/blocks"
import { blockIdsIn } from "@/convex/lib/blocks/identity"
import type { StoredBlock } from "@/convex/lib/blocks/keptFields"
import { withOwnConsents } from "@/components/admin/block-editor-text"

// Editor-only presence metadata: ordinary blank text still means omission.
// A section spread retains this symbol; canonical writes select known leaves.
const altPresence = Symbol("menuAltPresence")
type AltPresence = { [altPresence]?: boolean }

export function withAuthoredAlt(
  section: Extract<LocalePanelSection, { kind: "featured" }>,
  alt: string
) {
  return { ...section, [altPresence]: true, image: { ...section.image, alt } }
}

// Keep the shared URL intact; the locale editor owns only its scoped override.
function projectTarget(
  target: Target,
  locale: string,
  defaultLocale: string
): Target {
  if (target.type !== "external") return target
  const { localizedUrls, ...shared } = target
  return {
    ...shared,
    localizedUrls: locale !== defaultLocale && localizedUrls?.[locale]
      ? { [locale]: localizedUrls[locale] }
      : {},
  }
}

function sharedTarget(target: Target | undefined): Target | undefined {
  if (target?.type !== "external") return target
  const { localizedUrls: _localizedUrls, ...shared } = target
  void _localizedUrls
  return shared
}

function mergeTarget(target: Target, edited: Target, locale: string): Target {
  if (target.type !== "external" || edited.type !== "external") return target
  const localizedUrls = withOptionalLocale(target.localizedUrls, locale, edited.localizedUrls?.[locale])
  const { localizedUrls: _localizedUrls, ...shared } = target
  void _localizedUrls
  return localizedUrls ? { ...shared, localizedUrls } : shared
}

function defaultTarget(
  edited: Target,
  existing: Target | undefined,
  defaultLocale: string
): Target {
  if (edited.type !== "external") return edited
  const { localizedUrls: _localizedUrls, ...shared } = edited
  void _localizedUrls
  const localizedUrls = withOptionalLocale(
    existing?.type === "external" ? existing.localizedUrls : undefined,
    defaultLocale,
    undefined
  )
  return localizedUrls && Object.keys(localizedUrls).length > 0
    ? { ...shared, localizedUrls }
    : shared
}

function projectSection(
  section: PanelSection,
  locale: string,
  defaultLocale: string,
  texts: Map<string, string | undefined>,
  textLocale: string
): LocalePanelSection & AltPresence {
  const key = (field: string) => menuTextKey("section", section.id, field)
  if (section.kind === "linkGroup") {
    return {
      ...section,
      heading: texts.get(key("heading")),
      links: section.links.map((link) => ({
        ...link,
        target: projectTarget(link.target, locale, defaultLocale),
        label: texts.get(menuTextKey("link", link.id, "label")) ?? "",
        description: texts.get(menuTextKey("link", link.id, "description")),
      })),
    }
  }
  if (section.kind === "dynamicList") {
    return {
      ...section,
      heading: texts.get(key("heading")),
      seeAll: section.seeAll
        ? { ...section.seeAll, target: projectTarget(section.seeAll.target, locale, defaultLocale), label: texts.get(key("seeAll/label")) ?? "" }
        : undefined,
    }
  }
  return {
    ...section,
    target: section.target ? projectTarget(section.target, locale, defaultLocale) : undefined,
    [altPresence]: section.image ? Object.hasOwn(section.image.alt, textLocale) : false,
    image: section.image
      ? { ...section.image, alt: texts.get(key("image/alt")) ?? "" }
      : undefined,
    link: section.link
      ? { ...section.link, target: projectTarget(section.link.target, locale, defaultLocale), label: texts.get(key("link/label")) ?? "" }
      : undefined,
    heading: texts.get(key("heading")) ?? "",
    description: texts.get(key("description")),
  }
}

/** The blocks of another language for a panel of `locale`. Each consent keeps the sentence that `own` has, or starts without one.
 * In a menu a copy has the identifier of the other language, so here the own blocks get the one that a copy has on a page. */
function blocksFrom(source: readonly StoredBlock[], own: readonly StoredBlock[] = [], locale: string) {
  const ids = blockIdsIn(own, locale)
  return withOwnConsents(source as Block[], own.map((block, at) => ({ ...block, id: ids[at] }) as Block)) as StoredBlock[]
}

export function projectLocale(
  nav: readonly NavItem[],
  locale: string,
  defaultLocale: string,
  textLocale: string = locale
): LocaleNavItem[] {
  const texts = new Map(
    menuTextLeaves(nav).map((leaf) => {
      // Text copy changes only this lookup; targets remain owned by `locale`.
      const value = leaf.bag?.[textLocale]
      return [
        leaf.path,
        leaf.kind === "optional" && !value?.trim() ? undefined : value,
      ] as const
    })
  )
  return nav.map((item) => {
    const panel =
      item.panel &&
      mapPanelSections(item.panel, (values) =>
        values.map((section) => projectSection(section, locale, defaultLocale, texts, textLocale))
      )

    return {
      ...item,
      target: item.target ? projectTarget(item.target, locale, defaultLocale) : undefined,
      label: texts.get(menuTextKey("item", item.id, "label")) ?? "",
      panel:
        panel && isColumnPanel(panel)
          ? {
              ...panel,
              title: texts.get(menuTextKey("panel", item.id, "title")),
              description: texts.get(
                menuTextKey("panel", item.id, "description")
              ),
            }
          : panel && {
              ...panel,
              // A copy brings the blocks of the other language; without any, the own ones stay.
              blocks: textLocale !== locale && panel.blocks?.[textLocale]
                ? blocksFrom(panel.blocks[textLocale], panel.blocks[locale], locale)
                : panel.blocks?.[locale],
            },
    }
  })
}

/** The blocks of all languages, with those of one language as the editor has them. */
function withLocaleBlocks(
  panel: NavItem["panel"],
  locale: string,
  blocks: StoredBlock[] | undefined
) {
  const { [locale]: _previous, ...others } = panelBlocks(panel) ?? {}
  void _previous
  const next = blocks?.length ? { ...others, [locale]: blocks } : others
  return Object.keys(next).length > 0 ? { blocks: next } : {}
}

/** The languages whose blocks go with the panel of `item`: those of the saved menu, and `locale` with blocks on the screen. */
export function panelBlockLocales(saved: NavItem | undefined, item: LocaleNavItem, locale: string): string[] {
  const stored = Object.entries(panelBlocks(saved?.panel) ?? {}).filter(([, blocks]) => blocks.length).map(([language]) => language)
  return [...new Set([...(panelBlocks(item.panel)?.length || stored.includes(locale) ? [locale] : []), ...stored])]
}

export function localesWithMenuText(nav: readonly NavItem[]): Set<string> {
  return new Set(
    menuTextLeaves(nav).flatMap((leaf) => Object.keys(leaf.bag ?? {}))
  )
}

/** Track edits from the structure editor just as the localized alt input does. */
export function retainAuthoredAlt(
  previous: readonly LocaleNavItem[],
  next: LocaleNavItem[]
): LocaleNavItem[] {
  const oldSections = new Map(
    previous
      .flatMap((item) => panelSections(item.panel).map((entry) => entry.section))
      .map((section) => [section.id, section])
  )
  const sections = (values: LocalePanelSection[]) =>
    values.map((section) => {
      const old = oldSections.get(section.id)
      return section.kind === "featured" &&
        old?.kind === "featured" &&
        section.image &&
        old.image?.alt !== section.image.alt
        ? withAuthoredAlt(section, section.image.alt)
        : section
    })
  return next.map((item) => ({
    ...item,
    panel: item.panel ? mapPanelSections(item.panel, sections) : undefined,
  }))
}

function withLocale(value: L10n, locale: string, text: string): L10n {
  if (text.trim().length > 0) return { ...value, [locale]: text }
  const next = { ...value }
  delete next[locale]
  return next
}

function withAltLocale(
  value: L10n,
  locale: string,
  text: string,
  authored: boolean | undefined
): L10n {
  if (
    text.trim().length > 0 ||
    authored === true ||
    (authored === undefined &&
      Object.prototype.hasOwnProperty.call(value, locale))
  )
    return { ...value, [locale]: text }
  return withLocale(value, locale, "")
}

function withOptionalLocale(
  value: L10n | undefined,
  locale: string,
  text: string | undefined
): L10n | undefined {
  if (text !== undefined && text.trim().length > 0) {
    return { ...(value ?? {}), [locale]: text }
  }
  if (!value || !Object.prototype.hasOwnProperty.call(value, locale)) {
    return value
  }
  const next = { ...value }
  delete next[locale]
  return Object.keys(next).length > 0 ? next : undefined
}

function sharedShape(nav: readonly NavItem[] | readonly LocaleNavItem[]) {
  const sectionShape = (section: PanelSection | LocalePanelSection) => {
    if (section.kind === "linkGroup") {
      return {
        id: section.id,
        kind: section.kind,
        span: section.span,
        links: section.links.map((link) => ({
          id: link.id,
          icon: link.icon,
          iconPlacement: link.iconPlacement,
          target: sharedTarget(link.target),
          isDisabled: link.isDisabled,
        })),
      }
    }
    if (section.kind === "dynamicList") {
      return {
        id: section.id,
        kind: section.kind,
        span: section.span,
        source: section.source,
        seeAll: section.seeAll ? { target: sharedTarget(section.seeAll.target) } : undefined,
      }
    }
    return {
      id: section.id,
      kind: section.kind,
      span: section.span,
      image:
        section.image &&
        Object.fromEntries(
          Object.entries(section.image).filter(([key]) => key !== "alt")
        ),
      target: sharedTarget(section.target),
      link: section.link ? { target: sharedTarget(section.link.target) } : undefined,
    }
  }
  return nav.map((item) => ({
    id: item.id,
    icon: item.icon,
    iconPlacement: item.iconPlacement,
    target: sharedTarget(item.target),
    isDisabled: item.isDisabled,
    panel: item.panel
      ? (() => {
          const panel = mapPanelSections<
            PanelSection | LocalePanelSection,
            ReturnType<typeof sectionShape>,
            unknown,
            unknown
          >(item.panel, (values) => values.map(sectionShape))
          if (!isColumnPanel(panel)) {
            const { blocks: _blocks, ...shape } = panel
            void _blocks
            return shape
          }
          const { title: _title, description: _description, ...shape } = panel
          void _title
          void _description
          return shape
        })()
      : undefined,
  }))
}

function requireMatchingSharedShape(
  nav: readonly NavItem[],
  edited: readonly LocaleNavItem[]
): void {
  if (
    JSON.stringify(sharedShape(nav)) !== JSON.stringify(sharedShape(edited))
  ) {
    throw new Error(
      "Localized menu edits cannot change shared structure or targets"
    )
  }
}

function mergeSectionLocale(
  section: PanelSection,
  edited: LocalePanelSection,
  locale: string
): PanelSection {
  if (section.kind !== edited.kind || section.id !== edited.id) {
    throw new Error("Localized menu section IDs and kinds must match")
  }
  if (section.kind === "linkGroup" && edited.kind === "linkGroup") {
    return {
      ...section,
      heading: withOptionalLocale(section.heading, locale, edited.heading),
      links: section.links.map((link, index) => {
        const editedLink = edited.links[index]
        if (!editedLink || editedLink.id !== link.id) {
          throw new Error("Localized menu link IDs and order must match")
        }
        return {
          ...link,
          target: mergeTarget(link.target, editedLink.target, locale),
          label: withLocale(link.label, locale, editedLink.label),
          description: withOptionalLocale(
            link.description,
            locale,
            editedLink.description
          ),
        }
      }),
    }
  }
  if (section.kind === "featured" && edited.kind === "featured") {
    return {
      ...section,
      target: section.target && edited.target ? mergeTarget(section.target, edited.target, locale) : undefined,
      image:
        section.image && edited.image
          ? {
              ...section.image,
              alt: withAltLocale(
                section.image.alt,
                locale,
                edited.image.alt,
                (edited as typeof edited & AltPresence)[altPresence]
              ),
            }
          : undefined,
      link:
        section.link && edited.link
          ? {
              ...section.link,
              target: mergeTarget(section.link.target, edited.link.target, locale),
              label: withLocale(section.link.label, locale, edited.link.label),
            }
          : undefined,
      heading: withLocale(section.heading, locale, edited.heading),
      description: withOptionalLocale(
        section.description,
        locale,
        edited.description
      ),
    }
  }
  if (section.kind === "dynamicList" && edited.kind === "dynamicList") {
    return {
      ...section,
      heading: withOptionalLocale(section.heading, locale, edited.heading),
      seeAll:
        section.seeAll && edited.seeAll
          ? {
              ...section.seeAll,
              target: mergeTarget(section.seeAll.target, edited.seeAll.target, locale),
              label: withLocale(
                section.seeAll.label,
                locale,
                edited.seeAll.label
              ),
            }
          : undefined,
    }
  }
  throw new Error("Localized menu section kinds must match")
}

/**
 * Merge only locale-owned text leaves. Shared IDs, order, targets, images,
 * spans, disabled state, and every other locale bag remain byte-for-byte
 * owned by the canonical tree.
 */
export function mergeLocale(
  nav: readonly NavItem[],
  locale: string,
  edited: readonly LocaleNavItem[]
): NavItem[] {
  requireMatchingSharedShape(nav, edited)
  return nav.map((item, itemIndex) => {
    const editedItem = edited[itemIndex]
    if (!editedItem || editedItem.id !== item.id) {
      throw new Error("Localized menu item IDs and order must match")
    }
    const editedSections = new Map(
      panelSections(editedItem.panel).map((entry) => [
        entry.section.id,
        entry.section,
      ])
    )
    const panel =
      item.panel && editedItem.panel
        ? mapPanelSections(item.panel, (values) =>
            values.map((section) =>
              mergeSectionLocale(section, editedSections.get(section.id)!, locale)
            )
          )
        : undefined
    if (
      panel &&
      isColumnPanel(panel) &&
      editedItem.panel &&
      isColumnPanel(editedItem.panel)
    ) {
      panel.title = withOptionalLocale(
        panel.title,
        locale,
        editedItem.panel.title
      )
      panel.description = withOptionalLocale(
        panel.description,
        locale,
        editedItem.panel.description
      )
    }
    const ownPanel = panel && !isColumnPanel(panel)
      ? (({ blocks: _blocks, ...rest }) => {
          void _blocks
          return { ...rest, ...withLocaleBlocks(item.panel, locale, panelBlocks(editedItem.panel)) }
        })(panel)
      : panel
    return {
      ...item,
      target: item.target && editedItem.target ? mergeTarget(item.target, editedItem.target, locale) : undefined,
      label: withLocale(item.label, locale, editedItem.label),
      panel: ownPanel,
    }
  })
}

function defaultBag(
  existing: L10n | undefined,
  defaultLocale: string,
  text: string
): L10n {
  return withLocale(existing ?? {}, defaultLocale, text)
}

function optionalDefaultBag(
  existing: L10n | undefined,
  defaultLocale: string,
  text: string | undefined
): L10n | undefined {
  const next = { ...(existing ?? {}) }
  if (!text?.trim()) delete next[defaultLocale]
  else next[defaultLocale] = text
  return Object.keys(next).length > 0 ? next : undefined
}

function replaceDefaultSection(
  edited: LocalePanelSection,
  existing: PanelSection | undefined,
  existingLinks: ReadonlyMap<string, NavLink>,
  defaultLocale: string
): PanelSection {
  if (existing && existing.kind !== edited.kind)
    throw new Error("Use a new section to change its kind")
  if (edited.kind === "linkGroup") {
    const existingGroup = existing?.kind === "linkGroup" ? existing : undefined
    return {
      id: edited.id,
      kind: "linkGroup",
      ...(edited.span !== undefined ? { span: edited.span } : {}),
      ...(optionalDefaultBag(
        existingGroup?.heading,
        defaultLocale,
        edited.heading
      ) !== undefined
        ? {
            heading: optionalDefaultBag(
              existingGroup?.heading,
              defaultLocale,
              edited.heading
            ),
          }
        : {}),
      links: edited.links.map((link) => {
        const existingLink = existingLinks.get(link.id)
        return {
          id: link.id,
          label: defaultBag(existingLink?.label, defaultLocale, link.label),
          ...(optionalDefaultBag(
            existingLink?.description,
            defaultLocale,
            link.description
          ) !== undefined
            ? {
                description: optionalDefaultBag(
                  existingLink?.description,
                  defaultLocale,
                  link.description
                ),
              }
            : {}),
          ...(link.iconPlacement && { iconPlacement: link.iconPlacement }),
          ...(link.icon !== undefined ? { icon: link.icon } : {}),
          target: defaultTarget(link.target, existingLink?.target, defaultLocale),
          ...(link.isDisabled !== undefined
            ? { isDisabled: link.isDisabled }
            : {}),
        }
      }),
    }
  }

  if (edited.kind === "dynamicList") {
    const existingDynamic =
      existing?.kind === "dynamicList" ? existing : undefined
    const heading = optionalDefaultBag(
      existingDynamic?.heading,
      defaultLocale,
      edited.heading
    )
    return {
      id: edited.id,
      kind: "dynamicList",
      ...(edited.span !== undefined ? { span: edited.span } : {}),
      ...(heading !== undefined ? { heading } : {}),
      source: edited.source,
      ...(edited.seeAll
        ? {
            seeAll: {
              label: defaultBag(
                existingDynamic?.seeAll?.label,
                defaultLocale,
                edited.seeAll.label
              ),
              target: defaultTarget(edited.seeAll.target, existingDynamic?.seeAll?.target, defaultLocale),
            },
          }
        : {}),
    }
  }

  const existingFeatured = existing?.kind === "featured" ? existing : undefined
  const { alt, ...sharedImage } = edited.image ?? { alt: "" }
  return {
    id: edited.id,
    kind: "featured",
    ...(edited.span !== undefined ? { span: edited.span } : {}),
    image: edited.image
      ? {
          ...sharedImage,
          alt: withAltLocale(
            existingFeatured?.image?.alt ?? {},
            defaultLocale,
            alt,
            (edited as typeof edited & AltPresence)[altPresence] ??
              (existingFeatured ? undefined : true)
          ),
        }
      : undefined,
    heading: defaultBag(
      existingFeatured?.heading,
      defaultLocale,
      edited.heading
    ),
    ...(optionalDefaultBag(
      existingFeatured?.description,
      defaultLocale,
      edited.description
    ) !== undefined
      ? {
          description: optionalDefaultBag(
            existingFeatured?.description,
            defaultLocale,
            edited.description
          ),
        }
      : {}),
    target: edited.target ? defaultTarget(edited.target, existingFeatured?.target, defaultLocale) : undefined,
    link: edited.link
      ? {
          ...edited.link,
          target: defaultTarget(edited.link.target, existingFeatured?.link?.target, defaultLocale),
          label: defaultBag(
            existingFeatured?.link?.label,
            defaultLocale,
            edited.link.label
          ),
        }
      : undefined,
  }
}

/**
 * Replace the default locale's shared structure and text while carrying
 * translations forward only for nodes that retain the same stable ID.
 */
export function replaceDefaultLocale(
  nav: readonly NavItem[],
  defaultLocale: string,
  edited: readonly LocaleNavItem[]
): NavItem[] {
  const baseline = menuConversionBaseline(nav, edited)
  const existingItems = new Map(baseline.map((item) => [item.id, item]))
  const existingSections = new Map(
    baseline.flatMap((item) =>
      panelSections(item.panel).map(({ section }) => [section.id, section] as const)
    )
  )
  const existingLinks = new Map(
    baseline.flatMap((item) =>
      panelSections(item.panel).flatMap(({ section }) =>
        section.kind === "linkGroup"
          ? section.links.map((link) => [link.id, link] as const)
          : []
      )
    )
  )
  return edited.map((item) => {
    const existing = existingItems.get(item.id)
    const mapped =
      item.panel &&
      mapPanelSections(item.panel, (values) =>
        values.map((section) =>
          replaceDefaultSection(
            section,
            existingSections.get(section.id),
            existingLinks,
            defaultLocale
          )
        )
      )
    const oldPanel =
      existing?.panel && isColumnPanel(existing.panel)
        ? existing.panel
        : undefined
    const panel =
      mapped && isColumnPanel(mapped)
        ? {
            ...mapped,
            title: optionalDefaultBag(
              oldPanel?.title,
              defaultLocale,
              mapped.title
            ),
            description: optionalDefaultBag(
              oldPanel?.description,
              defaultLocale,
              mapped.description
            ),
          }
        : mapped && (({ blocks: own, ...rest }) => ({
            ...rest,
            ...withLocaleBlocks(existing?.panel, defaultLocale, own),
          }))(mapped)

    return {
      id: item.id,
      label: defaultBag(existing?.label, defaultLocale, item.label),
      ...(item.icon !== undefined && { icon: item.icon }),
      ...(item.iconPlacement && { iconPlacement: item.iconPlacement }),
      ...(item.target !== undefined ? { target: defaultTarget(item.target, existing?.target, defaultLocale) } : {}),
      ...(panel ? { panel } : {}),
      ...(item.isDisabled !== undefined ? { isDisabled: item.isDisabled } : {}),
    }
  })
}
