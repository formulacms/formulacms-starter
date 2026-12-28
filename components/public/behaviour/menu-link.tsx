import type { HTMLAttributes, MouseEvent } from "react"
import Link from "next/link"
import type { ShownTarget } from "@/lib/admin/menu/public-visibility"
import { opensInNewTab } from "@/lib/menu/link-target"
import { safeMenuHref } from "@/lib/navigation/safe-href"

function normalizePath(path: string): string {
  const withoutQuery = path.split(/[?#]/, 1)[0] || "/"
  return withoutQuery.length > 1
    ? withoutQuery.replace(/\/+$/, "")
    : withoutQuery
}

/**
 * Where a menu target leads: `href` is null when the address is not safe, and
 * `current` says that it is the page at `pathname` (see `useMenuPathname`).
 */
export function menuAddress(target: ShownTarget, pathname = "") {
  const href = safeMenuHref(target)
  const current =
    Boolean(pathname) &&
    href !== null &&
    href.startsWith("/") &&
    normalizePath(href) === normalizePath(pathname)
  return { href, current }
}

/**
 * One entry of a menu: a safe link, or plain text when its address is not safe.
 * Inside a Radix menu use it with `asChild`, and only when `menuAddress` gives
 * an `href`: text is not an entry for the keyboard.
 */
export function MenuLink({
  target,
  pathname,
  onNavigate,
  onClick,
  children,
  ...props
}: HTMLAttributes<HTMLElement> & {
  target: ShownTarget
  /** The page that is shown: its link gets `aria-current`. */
  pathname?: string
  /** Runs when the visitor follows the link, for example to close the phone menu. */
  onNavigate?: () => void
}) {
  const { href, current } = menuAddress(target, pathname)
  if (href === null) return <span {...props}>{children}</span>
  const shared = {
    ...props,
    // A header on the server has no function to give to the browser.
    onClick: onNavigate
      ? (event: MouseEvent<HTMLElement>) => {
          onClick?.(event)
          onNavigate()
        }
      : onClick,
    "aria-current": current ? ("page" as const) : props["aria-current"],
  }
  // The checked address comes last: no other prop can replace it.
  return target.type === "external" ? (
    <a
      {...shared}
      {...(opensInNewTab(target)
        ? { target: "_blank", rel: "noopener noreferrer" }
        : {})}
      href={href}
    >
      {children}
    </a>
  ) : (
    <Link {...shared} href={href}>
      {children}
    </Link>
  )
}
