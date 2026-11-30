import type { Metadata } from "next"
import { connection } from "next/server"
import { getTranslations } from "next-intl/server"
import { SubmissionsListClient } from "@/components/admin/submissions/submissions-list-client"

import { api } from "@/convex/_generated/api"
import { fetchAuthQuery } from "@/lib/auth/server"
import { hasTrustedAddressSource } from "@/lib/forms/client-ip"

export const dynamic = "force-dynamic"

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("submissionsRoute")
  return { title: t("title") }
}

export default async function SubmissionsPage() {
  await connection()
  const t = await getTranslations("submissionsRoute")

  // Match the detail page: the layout owns the disabled-module notice.
  const modules = await fetchAuthQuery(api.cms.modules.effective, {})
  if (modules.modules.find((module) => module.id === "inbox")?.outcome !== "on") return null
  const setup = await fetchAuthQuery(api.cms.formSubmissions.getContactSetupForAdmin, {})
  const secretMissing = setup.secretMissing || !process.env.CONTACT_IP_PROOF_SECRET
  const sharedLimit = process.env.NODE_ENV === "production" && !hasTrustedAddressSource({
    vercel: process.env.VERCEL,
    trustedProxyHops: process.env.FORMULACMS_TRUSTED_PROXY_HOPS,
  })

  return (
    <div className="space-y-6 max-w-5xl">
      <h1 className="text-2xl font-semibold">{t("title")}</h1>
      {secretMissing && (
        <div role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 p-4 text-sm">
          {t(process.env.NODE_ENV === "production" ? "setup.secretMissingHosted" : "setup.secretMissing")}
        </div>
      )}
      {sharedLimit && <p className="text-sm">{t("setup.sharedLimit")}</p>}
      <SubmissionsListClient />
    </div>
  )
}
