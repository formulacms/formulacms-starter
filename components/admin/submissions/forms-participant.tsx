"use client"

import { useTranslations } from "next-intl"
import { useQuery } from "convex/react"
import { Inbox } from "lucide-react"
import { api } from "@/convex/_generated/api"
import type {
  AdminFormsBrowserBinding,
  AdminFormsSidebarStatusProps,
} from "@/components/admin/contributions/forms"

/**
 * Forms (M08) admin participant: the Submissions navigation item and its
 * unread badge. Core admin surfaces reach it only through
 * `ADMIN_FORMS_BROWSER_BINDING`.
 */

function SubmissionsSidebarStatus({ ownerReady }: AdminFormsSidebarStatusProps) {
  const t = useTranslations("sidebar")
  // Keep the query off the wire until the owner context has resolved.
  const counts = useQuery(
    api.cms.formSubmissions.getCounts,
    ownerReady ? {} : "skip"
  )
  const unread = counts?.unread ?? 0
  if (unread === 0) return null
  return (
    <span
      className="ml-auto inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[10px] font-semibold text-primary-foreground"
      aria-label={unread > 99 ? t("inboxUnreadOverflow") : t("inboxUnread", { count: unread })}
    >
      {unread > 99 ? "99+" : unread}
    </span>
  )
}

export const FORMS_BROWSER_PARTICIPANT = {
  navigationItem: {
    name: "Inbox",
    href: "/admin/submissions",
    icon: Inbox,
    keywords: ["contact", "form", "inbox", "messages"],
    moduleId: "inbox",
  },
  SidebarStatus: SubmissionsSidebarStatus,
} satisfies AdminFormsBrowserBinding
