import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { ArrowLeft } from "lucide-react"
import { getTranslations } from "next-intl/server"
import { ADMIN_AI_SETTINGS_SERVER_BINDING } from "@/components/admin/contributions/ai-settings.server"
import { CreateBlockBrief } from "@/components/admin/blocks/create-block-brief"
import { Button } from "@/components/ui/button"
import { getBlockCatalog } from "@/lib/blocks/catalog"
import { resolveBlockVerificationScenario } from "@/lib/blocks/verification"
import { CreateBlockRoute } from "./create-block-route"

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("blocks.create")
  return {
    title: t("metadata.title"),
    description: t("metadata.description"),
  }
}

export default async function AdminCreateBlockPage({
  searchParams,
}: {
  searchParams?: Promise<{ verify?: string | string[] }>
}) {
  if (process.env.NODE_ENV === "production") notFound()

  const catalog = getBlockCatalog()
  const verificationScenario = resolveBlockVerificationScenario(
    (await searchParams)?.verify
  )
  const devAiReady =
    verificationScenario !== null ||
    ((await ADMIN_AI_SETTINGS_SERVER_BINDING?.resolveBlockCreatorReady()) ??
      false)
  const t = await getTranslations("blocks.create")

  return (
    <CreateBlockRoute>
      <Button asChild variant="ghost" size="sm" className="-ml-2">
        <Link href="/admin/blocks">
          <ArrowLeft className="size-4" />
          {t("page.back")}
        </Link>
      </Button>

      <CreateBlockBrief
        catalog={catalog}
        devAiReady={devAiReady}
        verificationScenario={verificationScenario ?? undefined}
      />
    </CreateBlockRoute>
  )
}
