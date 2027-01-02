import { fetchQuery } from "convex/nextjs"
import { api } from "@/convex/_generated/api"

/**
 * The site configuration for the pages that visitors read. An update builds its pages before it updates the backend
 * (docs/starter/put-online.md), and a backend from before 0.8 has no `publicLocales`: there every enabled language is
 * public.
 */
export async function readPublicConfig() {
  const config = await fetchQuery(api.cms.settings.getSiteConfig, {})
  const publicLocales: string[] | undefined = config.publicLocales
  return { ...config, publicLocales: publicLocales ?? config.enabledLocales }
}
