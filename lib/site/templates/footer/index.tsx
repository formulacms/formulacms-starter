import { getPublicMessages } from "@/lib/i18n/public-messages"
import { MenuLink } from "@/components/public/behaviour/menu-link"
import Image from "next/image"
import Link from "next/link"
import {
  Mail,
  Phone,
  MapPin,
  Globe,
  MessageCircle,
  Rss,
  Code,
} from "lucide-react"
import { Separator } from "@/lib/site/parts.generated"
import {
  isColumnPanel,
  listCards,
  type PublicFooterProps,
  type PublicMenuCards,
  type PublicMenuSection,
} from "@/lib/menu/public-contract"
import { cn } from "@/lib/utils"
import { MenuLabel } from "@/components/menu-icons"

const columnClass = {
  1: "grid-cols-1",
  2: "grid-cols-1 sm:grid-cols-2",
  3: "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3",
  4: "grid-cols-1 sm:grid-cols-2 lg:grid-cols-4",
} as const

function FooterSection({
  section,
  cardsBySource,
}: {
  section: PublicMenuSection
  cardsBySource: PublicMenuCards
}) {
  if (section.kind === "featured") {
    if (section.link)
      return (
        <div>
          <FooterSection
            section={{ ...section, link: undefined }}
            cardsBySource={cardsBySource}
          />
          <MenuLink target={section.link.target}>{section.link.label}</MenuLink>
        </div>
      )
    const content = (
      <>
        {section.image?.url && (
          <span className="relative mb-2 block aspect-video w-full overflow-hidden rounded-md">
            <Image
              src={section.image.url}
              alt={section.image.alt}
              fill
              sizes="(max-width: 768px) 100vw, 320px"
              className="object-cover"
            />
          </span>
        )}
        {section.heading}
        {section.description && (
          <span className="mt-1 block text-caption">{section.description}</span>
        )}
      </>
    )
    const className = cn(
      "block text-body text-on-surface-muted hover:text-on-surface"
    )
    return section.target ? (
      <MenuLink target={section.target} className={className}>
        {content}
      </MenuLink>
    ) : (
      <div className={className}>{content}</div>
    )
  }
  if (section.kind === "dynamicList") {
    const cards = listCards(section, cardsBySource)
    return (
      <section>
        {section.heading && (
          <h2 className="mb-stack text-body font-semibold text-on-surface">
            {section.heading}
          </h2>
        )}
        <ul className="space-y-stack">
          {cards.map((card) => (
            <li key={card.pageId}>
              {card.href ? (
                <Link
                  href={card.href}
                  className="text-body text-on-surface-muted hover:text-on-surface"
                >
                  {card.title}
                </Link>
              ) : (
                <span className="text-body text-on-surface-muted">
                  {card.title}
                </span>
              )}
            </li>
          ))}
        </ul>
        {section.seeAll && (
          <MenuLink
            target={section.seeAll.target}
            className="mt-stack inline-block text-body font-semibold text-brand hover:underline"
          >
            {section.seeAll.label}
          </MenuLink>
        )}
      </section>
    )
  }
  return (
    <section>
      {section.heading && (
        <h2 className="mb-stack text-body font-semibold text-on-surface">
          {section.heading}
        </h2>
      )}
      <ul className="space-y-stack">
        {section.links.map((link) => (
          <li key={link.id}>
            <MenuLink
              target={link.target}
              className="flex items-start gap-2 text-body text-on-surface-muted hover:text-on-surface"
            >
              <span>
                <MenuLabel item={link} />{" "}
                {link.description && (
                  <span className="block text-caption">{link.description}</span>
                )}
              </span>
            </MenuLink>
          </li>
        ))}
      </ul>
    </section>
  )
}

/**
 * The footer of every public page. It renders on the server.
 *
 * An error in `SiteFooter` itself leaves only the place of the footer empty, but an error in a component
 * inside it, while the server renders, stops `next build` or answers a page made per request with status 500.
 */
export function SiteFooter({
  menu: { items: navItems, cardsBySource },
  chrome,
  logoUrl,
  locale,
  homeHref,
}: PublicFooterProps) {
  const messages = getPublicMessages(locale).chrome
  const siteName = chrome?.siteName

  const hasContact =
    !!chrome?.contactEmail || !!chrome?.contactPhone || !!chrome?.contactAddress
  const hasSocial =
    !!chrome?.socialFacebook ||
    !!chrome?.socialInstagram ||
    !!chrome?.socialX ||
    !!chrome?.socialLinkedin

  return (
    <footer className="border-t border-border bg-surface-2">
      <div className="mx-auto max-w-content px-6 py-section">
        <div className="grid grid-cols-1 gap-section md:grid-cols-2 lg:grid-cols-3">
          {/* Brand + contact column */}
          <div className="flex flex-col gap-stack">
            <Link
              href={homeHref}
              aria-label={siteName ?? messages.homeLabel}
              className="inline-block"
            >
              {logoUrl ? (
                <Image
                  src={logoUrl}
                  alt={siteName ?? messages.siteLogo}
                  width={120}
                  height={32}
                  className="w-auto object-contain"
                />
              ) : siteName ? (
                <span className="text-heading font-semibold text-on-surface">
                  {siteName}
                </span>
              ) : null}
            </Link>

            {hasContact && (
              <address className="flex flex-col gap-stack text-caption text-on-surface-muted not-italic">
                {chrome?.contactEmail && (
                  <a
                    href={`mailto:${chrome.contactEmail}`}
                    className="flex items-center gap-stack hover:text-on-surface"
                  >
                    <Mail className="size-4 shrink-0" />
                    <span>{chrome.contactEmail}</span>
                  </a>
                )}
                {chrome?.contactPhone && (
                  <a
                    href={`tel:${chrome.contactPhone}`}
                    className="flex items-center gap-stack hover:text-on-surface"
                  >
                    <Phone className="size-4 shrink-0" />
                    <span>{chrome.contactPhone}</span>
                  </a>
                )}
                {chrome?.contactAddress && (
                  <p className="flex items-start gap-stack">
                    <MapPin className="size-4 shrink-0 translate-y-px" />
                    <span>{chrome.contactAddress}</span>
                  </p>
                )}
              </address>
            )}
          </div>

          {/* Footer nav links */}
          {navItems.length > 0 && (
            <nav
              aria-label={messages.footerNavigation}
              className="flex flex-col gap-stack lg:col-span-2"
            >
              <ul className="grid gap-6 md:grid-cols-2">
                {navItems.map((item) => {
                  return (
                    <li key={item.id} className="space-y-6">
                      {item.target ? (
                        <MenuLink
                          target={item.target}
                          className="text-body font-semibold text-on-surface hover:text-brand"
                        >
                          <MenuLabel item={item} />
                        </MenuLink>
                      ) : (
                        <h2 className="text-body font-semibold text-on-surface hover:text-brand">
                          {item.label}
                        </h2>
                      )}
                      {item.panel && (
                        <>
                          <div className="grid gap-6 sm:grid-cols-2">
                            {isColumnPanel(item.panel) ? (
                              <div
                                className={`col-span-full grid gap-6 ${columnClass[(item.panel.columns.length || 1) as 1 | 2 | 3 | 4]}`}
                              >
                                {item.panel.columns.map((column) => (
                                  <div key={column.id}>
                                    {column.sections.map((section) => (
                                      <FooterSection
                                        key={section.id}
                                        section={section}
                                        cardsBySource={cardsBySource}
                                      />
                                    ))}
                                  </div>
                                ))}
                              </div>
                            ) : (
                              item.panel.sections.map((section) => (
                                <FooterSection
                                  key={section.id}
                                  section={section}
                                  cardsBySource={cardsBySource}
                                />
                              ))
                            )}
                          </div>
                          {item.panel.footer && (
                            <div className="grid gap-6 border-t pt-6 sm:grid-cols-2">
                              {item.panel.footer.sections.map((section) => (
                                <FooterSection
                                  key={section.id}
                                  section={section}
                                  cardsBySource={cardsBySource}
                                />
                              ))}
                            </div>
                          )}
                        </>
                      )}
                    </li>
                  )
                })}
              </ul>
            </nav>
          )}
        </div>

        <Separator className="my-6" />

        {/* Bottom bar: copyright + social icons */}
        <div className="flex flex-col gap-stack md:flex-row md:items-center md:justify-between">
          <span
            className="text-caption text-on-surface-muted"
            suppressHydrationWarning
          >
            &copy; {new Date().getFullYear()}
            {siteName ? ` ${siteName}` : ""}. {messages.rightsReserved}
          </span>

          {hasSocial && (
            <div className="flex flex-wrap items-center gap-6 text-on-surface-muted">
              {chrome?.socialFacebook && (
                <a
                  href={chrome.socialFacebook}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Facebook"
                  className="hover:text-on-surface"
                >
                  <Globe className="size-5" />
                </a>
              )}
              {chrome?.socialInstagram && (
                <a
                  href={chrome.socialInstagram}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Instagram"
                  className="hover:text-on-surface"
                >
                  <MessageCircle className="size-5" />
                </a>
              )}
              {chrome?.socialX && (
                <a
                  href={chrome.socialX}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="X"
                  className="hover:text-on-surface"
                >
                  <Rss className="size-5" />
                </a>
              )}
              {chrome?.socialLinkedin && (
                <a
                  href={chrome.socialLinkedin}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="LinkedIn"
                  className="hover:text-on-surface"
                >
                  <Code className="size-5" />
                </a>
              )}
            </div>
          )}
        </div>
      </div>
    </footer>
  )
}
