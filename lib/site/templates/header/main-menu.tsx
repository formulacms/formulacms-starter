"use client"

import { getPublicMessages } from "@/lib/i18n/public-messages"
import { usePresentationLocale } from "@/components/public/presentation-locale"
import { menuAddress, MenuLink } from "@/components/public/behaviour/menu-link"
import {
  keepInWindow,
  useMenuPanels,
} from "@/components/public/behaviour/use-menu-panels"
import { useMenuPathname } from "@/components/public/behaviour/use-menu-pathname"
import { useId, type ComponentProps } from "react"
import Image from "next/image"
import Link from "next/link"
import {
  isColumnPanel,
  listCards,
  panelSections,
  type PublicMenu,
  type PublicMenuCards,
  type PublicMenuSection,
} from "@/lib/menu/public-contract"
import { MenuLabel } from "@/components/menu-icons"
import { cn } from "@/lib/utils"
import {
  NavigationMenu,
  NavigationMenuContent,
  NavigationMenuItem,
  NavigationMenuLink,
  NavigationMenuList,
  NavigationMenuTrigger,
} from "@/lib/site/parts.generated"

/** Text (an unsafe address) stays outside Radix: the keyboard does not stop at it. */
function TargetLink(props: ComponentProps<typeof MenuLink>) {
  const { href, current } = menuAddress(props.target, props.pathname)
  const link = <MenuLink {...props} />
  if (href === null) return link
  return (
    // The class goes to both: here it replaces a class of the menu link.
    <NavigationMenuLink asChild active={current} className={props.className}>
      {link}
    </NavigationMenuLink>
  )
}

const spanClass = {
  1: "col-span-1",
  2: "col-span-2",
  3: "col-span-3",
  4: "col-span-4",
} as const

const panelWidthClass = {
  1: "w-64 md:w-64",
  2: "w-128 md:w-128",
  3: "w-192 md:w-192",
  4: "w-256 md:w-256",
} as const

const columnClass = {
  1: "grid-cols-1",
  2: "grid-cols-2",
  3: "grid-cols-3",
  4: "grid-cols-4",
} as const

function PanelSectionView({
  section,
  pathname,
  cardsBySource,
}: {
  section: PublicMenuSection
  pathname: string
  cardsBySource: PublicMenuCards
}) {
  const headingId = `menu-section-${useId().replace(/:/g, "")}`
  if (section.kind === "featured") {
    if (section.link)
      return (
        <div>
          <PanelSectionView
            section={{ ...section, link: undefined }}
            pathname={pathname}
            cardsBySource={cardsBySource}
          />
          <TargetLink target={section.link.target} pathname={pathname}>
            {section.link.label}
          </TargetLink>
        </div>
      )
    const content = (
      <>
        {section.image?.url && (
          <span className="relative block aspect-video w-full">
            <Image
              src={section.image?.url}
              alt={section.image.alt}
              fill
              sizes="(max-width: 768px) 100vw, 320px"
              className="object-cover"
            />
          </span>
        )}
        <span className="block px-3 py-2 text-sm font-medium">
          {section.heading}
          {section.description && (
            <span className="mt-1 block text-xs text-on-surface-muted">
              {section.description}
            </span>
          )}
        </span>
      </>
    )
    const className = cn(
      "block overflow-hidden rounded-md border p-0 hover:opacity-90",
      spanClass[section.span ?? 1]
    )
    return section.target ? (
      <TargetLink
        target={section.target}
        pathname={pathname}
        className={className}
      >
        {content}
      </TargetLink>
    ) : (
      <div className={className}>{content}</div>
    )
  }

  if (section.kind === "dynamicList") {
    const cards = listCards(section, cardsBySource)
    return (
      <section
        className={spanClass[section.span ?? 1]}
        role="group"
        aria-labelledby={section.heading ? headingId : undefined}
      >
        {section.heading && (
          <h2
            id={headingId}
            className="mb-2 text-xs font-semibold tracking-wider text-on-surface-muted uppercase"
          >
            {section.heading}
          </h2>
        )}
        <ul className="space-y-1">
          {cards.map((card) => (
            <li key={card.pageId}>
              {card.href ? (
                <Link
                  href={card.href}
                  className="block rounded-md px-2 py-1.5 text-sm hover:bg-muted hover:text-foreground"
                >
                  <span className="block font-medium">{card.title}</span>
                  {card.excerpt && (
                    <span className="block text-xs text-on-surface-muted">
                      {card.excerpt}
                    </span>
                  )}
                </Link>
              ) : (
                <span className="block px-2 py-1.5 text-sm">{card.title}</span>
              )}
            </li>
          ))}
        </ul>
        {section.seeAll && (
          <TargetLink
            target={section.seeAll.target}
            pathname={pathname}
            className="mt-2 inline-block text-sm font-medium text-brand hover:underline"
          >
            {section.seeAll.label}
          </TargetLink>
        )}
      </section>
    )
  }

  return (
    <section
      className={spanClass[section.span ?? 1]}
      role="group"
      aria-labelledby={section.heading ? headingId : undefined}
    >
      {section.heading && (
        <h2
          id={headingId}
          className="mb-2 text-xs font-semibold tracking-wider text-on-surface-muted uppercase"
        >
          {section.heading}
        </h2>
      )}
      <ul className="space-y-1">
        {section.links.map((link) => (
          <li key={link.id}>
            <TargetLink
              target={link.target}
              pathname={pathname}
              className="flex items-start gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted hover:text-foreground"
            >
              <span>
                <span className="block"><MenuLabel item={link} /></span>{" "}
                {link.description && (
                  <span className="block text-xs text-on-surface-muted">
                    {link.description}
                  </span>
                )}
              </span>
            </TargetLink>
          </li>
        ))}
      </ul>
    </section>
  )
}

function PanelRegion({
  sections,
  columns,
  pathname,
  className,
  cardsBySource,
}: {
  sections: PublicMenuSection[]
  columns: 1 | 2 | 3 | 4
  pathname: string
  className?: string
  cardsBySource: PublicMenuCards
}) {
  return (
    <div className={cn("grid gap-6", columnClass[columns], className)}>
      {sections.map((section) => (
        <PanelSectionView
          key={section.id}
          section={section}
          pathname={pathname}
          cardsBySource={cardsBySource}
        />
      ))}
    </div>
  )
}

export function MainNav({
  items,
  cardsBySource = {},
}: Pick<PublicMenu, "items"> & Partial<PublicMenu>) {
  const messages = getPublicMessages(usePresentationLocale().locale).chrome
  const pathname = useMenuPathname()
  const panels = useMenuPanels()

  return (
    <NavigationMenu
      {...panels}
      viewport={false}
      aria-label={messages.mainNavigation}
      // A submenu does not open without JavaScript. The plain links of the
      // header are then the menu.
      className={cn(
        "max-w-none justify-start",
        items.some(({ panel }) => panel) && "noscript:hidden"
      )}
    >
      <NavigationMenuList className="justify-start noscript:flex-wrap">
        {items.map((item) =>
          item.panel ? (
            <NavigationMenuItem key={item.id}>
              <NavigationMenuTrigger>{item.label}</NavigationMenuTrigger>
              <NavigationMenuContent
                ref={keepInWindow}
                style={{
                  maxWidth:
                    "min(var(--container-content), calc(100vw - 3rem))",
                }}
                className={cn(
                  "end-0 start-auto z-50 min-w-64 border bg-surface-3 p-4 text-on-surface shadow-md",
                  "max-w-content",
                  // A short slide from item to item: a longer one leaves the
                  // window, and the page could then slide sideways. With the
                  // state it is stronger than the slide of the shared part.
                  "data-[state=open]:data-[motion=from-end]:slide-in-from-right-4 data-[state=open]:data-[motion=from-start]:slide-in-from-left-4 data-[state=closed]:data-[motion=to-end]:slide-out-to-right-4 data-[state=closed]:data-[motion=to-start]:slide-out-to-left-4",
                  panelWidthClass[
                    isColumnPanel(item.panel)
                      ? ((item.panel.columns.length || 1) as 1 | 2 | 3 | 4)
                      : item.panel.columns
                  ]
                )}
              >
                {item.target && (
                  <TargetLink
                    target={item.target}
                    pathname={pathname}
                    className="mb-4 flex font-medium"
                  >
                    <MenuLabel item={item} />
                  </TargetLink>
                )}
                {isColumnPanel(item.panel) ? (
                  <div
                    className={cn(
                      "grid gap-6",
                      columnClass[
                        (item.panel.columns.length || 1) as 1 | 2 | 3 | 4
                      ]
                    )}
                  >
                    {item.panel.columns.map((column) => (
                      <div key={column.id}>
                        {column.sections.map((section) => (
                          <PanelSectionView
                            key={section.id}
                            section={section}
                            pathname={pathname}
                            cardsBySource={cardsBySource}
                          />
                        ))}
                      </div>
                    ))}
                  </div>
                ) : (
                  <PanelRegion
                    sections={item.panel.sections}
                    columns={item.panel.columns}
                    pathname={pathname}
                    cardsBySource={cardsBySource}
                  />
                )}
                {item.panel.footer && (
                  <PanelRegion
                    sections={item.panel.footer.sections}
                    columns={isColumnPanel(item.panel) ? 1 : item.panel.columns}
                    pathname={pathname}
                    className="mt-4 border-t pt-4"
                    cardsBySource={cardsBySource}
                  />
                )}
                {"blocks" in item.panel && item.panel.blocks && (
                  <div className={cn(panelSections(item.panel).length > 0 && "mt-6")}>
                    {item.panel.blocks}
                  </div>
                )}
              </NavigationMenuContent>
            </NavigationMenuItem>
          ) : (
            <NavigationMenuItem key={item.id}>
              <TargetLink
                target={item.target}
                pathname={pathname}
                className="rounded-md px-3 py-2 text-sm font-medium hover:bg-muted hover:text-foreground"
              >
                <MenuLabel item={item} />
              </TargetLink>
            </NavigationMenuItem>
          )
        )}
      </NavigationMenuList>
    </NavigationMenu>
  )
}
