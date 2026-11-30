import type { ReactNode } from "react"
import { getTranslations } from "next-intl/server"
import { OptionalModuleRoute } from "@/components/admin/optional-module-route"

export default async function InboxLayout({ children }: { children: ReactNode }) {
  const t = await getTranslations("submissionsRoute")
  const common = await getTranslations("inventory.redirects")
  return <OptionalModuleRoute moduleId="inbox" title={t("title")} offNotice={t("offNotice")}
    errorText={common("loadFailed")} errorDescription={common("loadFailedDescription")}
    retryLabel={common("retry")} needsSetup="render">{children}</OptionalModuleRoute>
}
