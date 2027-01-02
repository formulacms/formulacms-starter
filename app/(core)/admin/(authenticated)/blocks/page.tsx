import { getLocale, getTranslations } from "next-intl/server"
import { stat } from "node:fs/promises"
import { connection } from "next/server"
import { notFound } from "next/navigation"
import { ADMIN_AI_SETTINGS_BROWSER_BINDING } from "@/components/admin/contributions/ai-settings"
import { api } from "@/convex/_generated/api"
import { fetchAuthQuery } from "@/lib/auth/server"
import { isLocalDevelopment } from "@/lib/assert-local-dev"
import { getBlockCatalog } from "@/lib/blocks/catalog"
import { adminBlockMetadata } from "@/lib/i18n/admin-metadata"
import { getStarterShipList } from "@/lib/blocks/starter-ship"
import { thumbnail } from "@/lib/blocks/thumbnails"
import {
  BlockCatalogGrid,
  type BlockCatalogTile,
} from "@/components/admin/blocks/block-catalog-grid"
import { resolveBlockVerificationScenario } from "@/lib/blocks/verification"

/** The block guide, as shipped inside the owner's own project. */
const BLOCK_GUIDE_PATH = "docs/starter/content-model-authoring.md"

async function fileExists(absolutePath: string): Promise<boolean> {
  try {
    return (await stat(absolutePath)).isFile()
  } catch {
    return false
  }
}

export default async function AdminBlocksPage({
  searchParams,
}: {
  searchParams?: Promise<{ verify?: string | string[]; tab?: string | string[] }>
}) {
  if (process.env.NODE_ENV === "production") notFound()

  // Force dynamic rendering so the request's auth cookies reach the archived-
  // state read below (fetchAuthQuery → owner operation access). Without this the
  // page can render without auth and the read silently falls back to empty.
  await connection()

  const t = await getTranslations("blocks.catalog")
  const locale = await getLocale()
  const query = await searchParams
  const catalog = getBlockCatalog()

  // Archived Block Types come from the siteSettings singleton. A failed read
  // is an explicit unknown state: the catalog stays browsable, but it must not
  // claim every type is active or expose lifecycle mutations.
  const verificationScenario = resolveBlockVerificationScenario(query?.verify)
  const archivedTypeList =
    verificationScenario === "archive-read-failure"
      ? null
      : await fetchAuthQuery(api.cms.blocks.getArchivedBlockTypes, {}).catch(
          () => null
        )
  const archivedTypes = archivedTypeList ? new Set(archivedTypeList) : null

  const AddBlockEntry = ADMIN_AI_SETTINGS_BROWSER_BINDING?.BlocksAddEntry

  // Which blocks are marked to ship to formulacms-starter. `null` ⇒ the engine-only
  // ship-list file doesn't resolve (a generated starter / agency fork), so the
  // starter badge stays hidden because every tile resolves to `shipped: false`.
  const shipList = await getStarterShipList()
  const shippedTypes = new Set(shipList ?? [])

  const tiles: BlockCatalogTile[] = await Promise.all(
    catalog.map(async (item) => {
      const { url, file } = thumbnail(item.type)
      const shown = adminBlockMetadata(item.type, locale)
      return {
        ...item,
        label: shown?.label ?? item.label,
        description: shown?.description ?? item.description,
        thumbnailUrl: (await fileExists(file)) ? url : null,
        archived: archivedTypes?.has(item.type) ?? null,
        shipped: shippedTypes.has(item.type),
      }
    })
  )

  return (
    <div className="max-w-6xl space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold">{t("title")}</h1>
          <p
            data-testid="blocks-intro"
            className="mt-1 text-sm text-muted-foreground"
          >
            {t("intro")}{" "}
            <span className="font-medium text-foreground">
              {t.rich("guide", {
                path: BLOCK_GUIDE_PATH,
                code: (chunks) => <code>{chunks}</code>,
              })}
            </span>
          </p>
        </div>
        {AddBlockEntry && <AddBlockEntry />}
      </div>

      {/* Shipping writes the committed engine-only ship-list, so the toggle
          needs both a resolvable list and a local dev server — the same pair
          `setStarterShippedAction` enforces. */}
      <BlockCatalogGrid
        items={tiles}
        initialTab={query?.tab === "archived" || query?.tab === "user" || query?.tab === "system" ? query.tab : undefined}
        canShip={shipList !== null && isLocalDevelopment()}
        isEngine={shipList !== null}
      />
    </div>
  )
}
