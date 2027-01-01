"use client"

import { getPublicMessages } from "@/lib/i18n/public-messages"
import { usePresentationLocale } from "@/components/public/presentation-locale"
import { MenuLink } from "@/components/public/behaviour/menu-link"
import { useMenuPathname } from "@/components/public/behaviour/use-menu-pathname"
import { usePhoneMenu } from "@/components/public/behaviour/use-phone-menu"
import { useId } from "react"
import Image from "next/image"
import Link from "next/link"
import { Menu } from "lucide-react"
import { VisuallyHidden } from "@radix-ui/react-visually-hidden"
import {
  isColumnPanel,
  listCards,
  type PublicMenu,
  type PublicMenuCards,
  type PublicMenuSection,
} from "@/lib/menu/public-contract"
import { HeaderAuthControls } from "./account-buttons"
import { cn } from "@/lib/utils"
import { MenuLabel } from "@/components/menu-icons"
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
  Button,
  Sheet,
  SheetContent,
  SheetTitle,
  SheetTrigger,
} from "@/lib/site/parts.generated"

type MobileNavProps = Pick<PublicMenu, "items"> &
  Partial<PublicMenu> & { logoSlot?: React.ReactNode }

function MobileSection({
  section,
  pathname,
  onNavigate,
  cardsBySource,
}: {
  section: PublicMenuSection
  pathname: string
  onNavigate: () => void
  cardsBySource: PublicMenuCards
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
          <MenuLink
            target={section.link.target}
            pathname={pathname}
            onNavigate={onNavigate}
          >
            {section.link.label}
          </MenuLink>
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
      <MenuLink
        target={section.target}
        pathname={pathname}
        onNavigate={onNavigate}
        className={className}
      >
        {content}
      </MenuLink>
    ) : (
      <div className={className}>{content}</div>
    )
  }

  if (section.kind === "dynamicList") {
    const cards = listCards(section, cardsBySource)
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
              {card.href ? (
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
          <MenuLink
            target={section.seeAll.target}
            pathname={pathname}
            onNavigate={onNavigate}
            className="mt-stack inline-block text-body font-semibold text-brand"
          >
            {section.seeAll.label}
          </MenuLink>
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
            <MenuLink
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
            </MenuLink>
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
  const messages = getPublicMessages(usePresentationLocale().locale).chrome
  const { open, setOpen, close } = usePhoneMenu()
  const pathname = useMenuPathname()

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
        {/* The right padding keeps the name clear of the Close button;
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
                          <MenuLink
                            target={item.target}
                            pathname={pathname}
                            onNavigate={close}
                            className="block text-body font-semibold text-on-surface hover:text-brand"
                          >
                            <MenuLabel item={item} />
                          </MenuLink>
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
                        {"blocks" in item.panel && item.panel.blocks}
                      </AccordionContent>
                    </AccordionItem>
                  </Accordion>
                </li>
              ) : (
                <li key={item.id}>
                  <MenuLink
                    target={item.target}
                    pathname={pathname}
                    onNavigate={close}
                    className="text-lead font-medium text-on-surface hover:text-brand"
                  >
                    <MenuLabel item={item} />
                  </MenuLink>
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
