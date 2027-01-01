import { notFound } from "next/navigation"
import { api } from "@/convex/_generated/api"
import { MenuBlocksFrame } from "@/components/admin/menu/menu-blocks-frame"
import { fetchAuthQuery } from "@/lib/auth/server"
import { drawMenuPreview } from "./actions"

export const dynamic = "force-dynamic"

/** The blocks of a menu panel in the menu editor. They arrive only from the editor around this frame. */
export default async function MenuBlocksFramePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params
  const [config] = await Promise.all([
    fetchAuthQuery(api.cms.settings.getSiteConfig, {}),
    // Refuses everyone but the owner.
    fetchAuthQuery(api.cms.menus.listSlugs, {}),
  ])
  if (!config.enabledLocales.includes(locale)) notFound()
  return <MenuBlocksFrame locale={locale} defaultLocale={config.defaultLocale} draw={drawMenuPreview} />
}
