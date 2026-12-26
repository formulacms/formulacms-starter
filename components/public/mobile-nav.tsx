"use client"

import type {
  ShownPanelSection,
  ShownNavItem,
  ShownTarget,
} from "@/lib/admin/menu/public-visibility"
import { safeHref, safeMenuHref } from "@/lib/navigation/safe-href"
import { opensInNewTab } from "@/lib/menu/link-target"
import { getPublicMessages } from "@/lib/i18n/public-messages"
import { usePresentationLocale } from "@/components/public/presentation-locale"
import { resolveNavigationPathname } from "@/lib/i18n/presentation-locale"
import { useId, useState } from "react"
import Image from "next/image"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { Menu } from "lucide-react"
import { VisuallyHidden } from "@radix-ui/react-visually-hidden"
import {
  dynamicListSourceKey,
  isColumnPanel,
  type MenuCardsBySource,
} from "@/convex/lib/menu"
import { HeaderAuthControls } from "@/components/public/header-auth-controls"
import { cn } from "@/lib/utils"
import { MenuLabel } from "@/components/menu-icons"
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion"
import { Button } from "@/components/ui/button"
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet"

interface MobileNavProps {
  items: ShownNavItem[]
  logoSlot?: React.ReactNode
  cardsBySource?: MenuCardsBySource
}

function normalizePath(path: string): string {
  const withoutQuery = path.split(/[?#]/, 1)[0] || "/"
  return withoutQuery.length > 1
    ? withoutQuery.replace(/\/+$/, "")
    : withoutQuery
}

function TargetLink({
  target,
  pathname,
  onNavigate,
  className,
  children,
}: {
  target: ShownTarget
  pathname: string
  onNavigate: () => void
  className?: string
  children: React.ReactNode
}) {
  const href = safeMenuHref(target)
  if (href === null) return <span className={className}>{children}</span>
  const current =
    Boolean(pathname) &&
    href.startsWith("/") &&
    normalizePath(href) === normalizePath(pathname)
  const shared = {
    className,
    onClick: onNavigate,
    "aria-current": current ? ("page" as const) : undefined,
  }
  return target.type === "external" ? (
    <a
      href={href}
      {...shared}
      {...(opensInNewTab(target)
        ? { target: "_blank", rel: "noopener noreferrer" }
        : {})}
    >
      {children}
    </a>
  ) : (
    <Link href={href} {...shared}>
      {children}
    </Link>
  )
}

function MobileSection({
  section,
  pathname,
  onNavigate,
  cardsBySource,
}: {
  section: ShownPanelSection
  pathname: string
  onNavigate: () => void
  cardsBySource: MenuCardsBySource
}) {
  const headingId = `mobile-menu-section-${useId().replace(/:/g, "")}`
  if (section.kind === "featured") {
    if (section.link)
      return (
        <div>
          <MobileSection
            section={{ ...section, link: undefined }}
            pathname={pathname}
            onNavigate={onNavigate}
            cardsBySource={cardsBySource}
          />
          <TargetLink
            target={section.link.target}
            pathname={pathname}
            onNavigate={onNavigate}
          >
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
              sizes="90vw"
              className="object-cover"
            />
          </span>
        )}
        <span className="block p-2 font-medium">
          {section.heading}
          {section.description && (
            <span className="block text-xs text-on-surface-muted">
              {section.description}
            </span>
          )}
        </span>
      </>
    )
    const className = cn("block overflow-hidden rounded-md border")
    return section.target ? (
      <TargetLink
        target={section.target}
        pathname={pathname}
        onNavigate={onNavigate}
        className={className}
      >
        {content}
      </TargetLink>
    ) : (
      <div className={className}>{content}</div>
    )
  }

  if (section.kind === "dynamicList") {
    const cards = cardsBySource[dynamicListSourceKey(section.source)] ?? []
    return (
      <section aria-labelledby={section.heading ? headingId : undefined}>
        {section.heading && (
          <h3
            id={headingId}
            className="mb-stack text-caption font-semibold tracking-wider text-on-surface-muted uppercase"
          >
            {section.heading}
          </h3>
        )}
        <ul className="space-y-stack">
          {cards.map((card) => (
            <li key={card.pageId}>
              {card.href && safeHref(card.href) ? (
                <Link
                  href={card.href}
                  onClick={onNavigate}
                  className="block text-body font-medium text-on-surface hover:text-brand"
                >
                  {card.title}
                  {card.excerpt && (
                    <span className="block text-caption font-normal text-on-surface-muted">
                      {card.excerpt}
                    </span>
                  )}
                </Link>
              ) : (
                <span className="block text-body font-medium">
                  {card.title}
                </span>
              )}
            </li>
          ))}
        </ul>
        {section.seeAll && (
          <TargetLink
            target={section.seeAll.target}
            pathname={pathname}
            onNavigate={onNavigate}
            className="mt-stack inline-block text-body font-semibold text-brand"
          >
            {section.seeAll.label}
          </TargetLink>
        )}
      </section>
    )
  }

  return (
    <section aria-labelledby={section.heading ? headingId : undefined}>
      {section.heading && (
        <h3
          id={headingId}
          className="mb-stack text-caption font-semibold tracking-wider text-on-surface-muted uppercase"
        >
          {section.heading}
        </h3>
      )}
      <ul
        aria-labelledby={section.heading ? headingId : undefined}
        className="space-y-stack"
      >
        {section.links.map((link) => (
          <li key={link.id}>
            <TargetLink
              target={link.target}
              pathname={pathname}
              onNavigate={onNavigate}
              className="flex items-start gap-2 text-body font-medium text-on-surface hover:text-brand"
            >
              <span>
                <span className="block"><MenuLabel item={link} /></span>{" "}
                {link.description && (
                  <span className="block text-caption font-normal text-on-surface-muted">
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

export function MobileNav({
  items,
  logoSlot,
  cardsBySource = {},
}: MobileNavProps) {
  const presentation = usePresentationLocale()
  const messages = getPublicMessages(presentation.locale).chrome
  const [open, setOpen] = useState(false)
  const routePathname = usePathname()
  const pathname = resolveNavigationPathname(routePathname, presentation)
  const close = () => setOpen(false)

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button size="icon" variant="outline" aria-label={messages.openMenu}>
          <Menu className="size-5" />
        </Button>
      </SheetTrigger>
      <SheetContent
        closeLabel={messages.close}
        className="overflow-y-auto bg-surface px-6 py-6"
      >
        <VisuallyHidden>
          <SheetTitle>{messages.navigationMenu}</SheetTitle>
        </VisuallyHidden>
        {/* B903: the right padding keeps the name clear of the Close button;
            a text name takes its size from the width that is left, at every
            window width (`data-menu-button`). */}
        {logoSlot && (
          <div
            data-menu-button=""
            className="mb-stack pr-10 [--site-name-room:100cqi] max-sm:@container"
          >
            {logoSlot}
          </div>
        )}
        <nav aria-label={messages.siteNavigation} className="mt-section">
          <ul className="flex flex-col gap-stack">
            {items.map((item) =>
              item.panel ? (
                <li key={item.id}>
                  <Accordion type="single" collapsible>
                    <AccordionItem value={item.id}>
                      <AccordionTrigger className="text-lead">
                        {item.label}
                      </AccordionTrigger>
                      <AccordionContent className="space-y-6">
                        {item.target && (
                          <TargetLink
                            target={item.target}
                            pathname={pathname}
                            onNavigate={close}
                            className="block text-body font-semibold text-on-surface hover:text-brand"
                          >
                            <MenuLabel item={item} />
                          </TargetLink>
                        )}
                        {isColumnPanel(item.panel) ? (
                          <div className="flex flex-col gap-6">
                            {item.panel.columns.map((column) => (
                              <div key={column.id}>
                                {column.sections.map((section) => (
                                  <MobileSection
                                    key={section.id}
                                    section={section}
                                    pathname={pathname}
                                    onNavigate={close}
                                    cardsBySource={cardsBySource}
                                  />
                                ))}
                              </div>
                            ))}
                          </div>
                        ) : (
                          item.panel.sections.map((section) => (
                            <MobileSection
                              key={section.id}
                              section={section}
                              pathname={pathname}
                              onNavigate={close}
                              cardsBySource={cardsBySource}
                            />
                          ))
                        )}
                        {item.panel.footer && (
                          <div className="space-y-6 border-t pt-6">
                            {item.panel.footer.sections.map((section) => (
                              <MobileSection
                                key={section.id}
                                section={section}
                                pathname={pathname}
                                onNavigate={close}
                                cardsBySource={cardsBySource}
                              />
                            ))}
                          </div>
                        )}
                      </AccordionContent>
                    </AccordionItem>
                  </Accordion>
                </li>
              ) : (
                <li key={item.id}>
                  <TargetLink
                    target={item.target}
                    pathname={pathname}
                    onNavigate={close}
                    className="text-lead font-medium text-on-surface hover:text-brand"
                  >
                    <MenuLabel item={item} />
                  </TargetLink>
                </li>
              )
            )}
          </ul>
        </nav>
        <div className="mt-section border-t border-border pt-6">
          <HeaderAuthControls variant="mobile" onNavigate={close} />
        </div>
      </SheetContent>
    </Sheet>
  )
}
