import { panelSections, type L10n, type NavItem } from "./menu"

/** Nullable segments let the admin translate unnamed nodes when displaying a breadcrumb. */
export type MenuNodeLabel = (string | null)[]

function localizedLabel(
  locale: string,
  defaultLocale: string,
  ...bags: (L10n | undefined)[]
): string | null {
  for (const language of [locale, defaultLocale]) {
    for (const bag of bags) {
      const text = bag?.[language]?.trim()
      if (text) return text
    }
  }
  return null
}

/** Same id-chain identity and panel/footer order as the menu disclosure walk. */
export function menuNodeLabels(
  nav: readonly NavItem[],
  menuName: string,
  locale: string,
  defaultLocale: string
): Map<string, MenuNodeLabel> {
  const labels = new Map<string, MenuNodeLabel>()
  for (const item of nav) {
    const itemLabel = [
      menuName,
      localizedLabel(locale, defaultLocale, item.label),
    ]
    labels.set(item.id, itemLabel)
    for (const { section } of panelSections(item.panel)) {
      const sectionPath = `${item.id}/${section.id}`
      const sectionLabel = [
        ...itemLabel,
        localizedLabel(
          locale,
          defaultLocale,
          section.heading,
          section.kind === "featured"
            ? section.link?.label
            : section.kind === "dynamicList"
              ? section.seeAll?.label
              : undefined
        ),
      ]
      labels.set(sectionPath, sectionLabel)
      if (section.kind !== "linkGroup") continue
      for (const link of section.links) {
        labels.set(`${sectionPath}/${link.id}`, [
          ...itemLabel,
          localizedLabel(locale, defaultLocale, link.label),
        ])
      }
    }
  }
  return labels
}
