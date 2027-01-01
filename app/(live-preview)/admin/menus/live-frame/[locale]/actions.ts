"use server"

import type { StoredBlock } from "@/convex/lib/blocks/keptFields"
import { api } from "@/convex/_generated/api"
import { currentBlocks } from "@/convex/lib/blocks/current"
import { fetchAuthQuery } from "@/lib/auth/server"
import { drawMenuBlocks } from "@/lib/blocks/menu-blocks.server"

/** The unsaved blocks of a menu panel as a visitor will see them. Stores nothing. */
export async function drawMenuPreview(locale: string, blocks: StoredBlock[]) {
  // Refuses everyone but the owner.
  await fetchAuthQuery(api.cms.menus.listSlugs, {})
  const config = await fetchAuthQuery(api.cms.settings.getSiteConfig, {})
  if (!config.enabledLocales.includes(locale)) return null
  return await drawMenuBlocks(currentBlocks(blocks, locale) as StoredBlock[], { locale, config, isPreview: true })
}
