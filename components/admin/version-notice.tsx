import { getTranslations } from "next-intl/server"
import { AmberNotice } from "@/components/admin/amber-notice"
import { isLocalToolRequest } from "@/lib/local-request"
import { newerVersion, siteVersion } from "@/lib/newest-version"

/** One line on the Dashboard, only when a newer version of formulacms is out. */
export async function VersionNotice() {
  const version = await newerVersion()
  if (!version) return null
  const t = await getTranslations("dashboard.newVersion")
  return (
    <AmberNotice testId="version-notice">
      {t("available", { version, siteVersion })}{" "}
      {!(await isLocalToolRequest()) && `${t("liveSite")} `}
      <a
        href={`https://github.com/formulacms/formulacms-starter/releases/tag/v${version}`}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-block font-medium underline underline-offset-4"
      >
        {t("link")}
      </a>
    </AmberNotice>
  )
}
