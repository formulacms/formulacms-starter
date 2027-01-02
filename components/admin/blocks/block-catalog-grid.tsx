"use client"

import { readBlockMetadata } from "@/lib/blocks/builder"

import { useTranslations } from "next-intl"
import { useEffect, useEffectEvent, useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import Image from "next/image"
import { useQuery } from "convex/react"
import {
  Archive,
  ArrowRight,
  Check,
  FileQuestion,
  ImageOff,
  Search,
  Sparkles,
} from "lucide-react"
import { api } from "@/convex/_generated/api"
import type { BlockStates } from "@/lib/blocks/authoring/readiness"
import type { BlockCatalogItem } from "@/lib/blocks/catalog"
import { BLOCK_GROUPS } from "@/lib/blocks/builder"
import { adminBlockGroupLabel } from "@/lib/i18n/admin-metadata"
import { BlockStateNote, useBlockStates } from "@/components/admin/blocks/block-states"
import { BlockCardActions } from "@/components/admin/blocks/block-card-actions"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"

/**
 * Catalog item with its snapshot existence resolved on the server: a missing
 * `public/block-sim/<type>.png` (e.g. a freshly-authored block that has not
 * been captured yet) arrives as `thumbnailUrl: null` so the tile can fall back
 * to the block's icon plate instead of a broken-image glyph. `archived` is the
 * owner's curation state (siteSettings) — archived tiles move to the Archived
 * tab and out of the authoring picker.
 */
export type BlockCatalogTile = Omit<BlockCatalogItem, "thumbnailUrl"> & {
  thumbnailUrl: string | null
  /** `null` means the authoritative archive read failed. */
  archived: boolean | null
  /** Whether this block is marked to ship to formulacms-starter (engine-only). */
  shipped: boolean
}

/** The one results pane every tab controls. */
const RESULTS_ID = "block-results"

type Origin = BlockCatalogItem["origin"]
/** One tab row: the two origins (blocks you can still add) plus Archived. */
type Tab = Origin | "archived"

/** Which tile actions this reader and this install can perform. Resolved once
 *  for the whole grid — `canManage` is one permission read, not one per tile. */
type TileCapabilities = {
  canManage: boolean
  canShip: boolean
}

/** One continuous grid reads best in category order; the sort is stable, so
 *  blocks keep their catalog order inside a category. */
function inCategoryOrder(items: BlockCatalogTile[]): BlockCatalogTile[] {
  const rank = (item: BlockCatalogTile) =>
    BLOCK_GROUPS.findIndex((group) => group.id === item.group)
  return [...items].sort((a, b) => rank(a) - rank(b))
}

export function BlockCatalogGrid({
  items,
  initialTab,
  canShip = false,
  isEngine = false,
}: {
  items: BlockCatalogTile[]
  /** From the address (`?tab=`), so a full reload and an old link open the right tab. Without it: the first tab with a block. */
  initialTab?: Tab
  /** Engine-only: the ship-list resolves *and* this is a local dev server. */
  canShip?: boolean
  /** This checkout is the engine, where authoring a block produces a System
   *  block rather than one of the owner's own. Distinct from `canShip`, which
   *  additionally requires a local dev server to write the ship-list. */
  isEngine?: boolean
}) {
  const t = useTranslations("blocks.catalog")
  const [query, setQuery] = useState("")
  const has = (origin: Origin) => items.some((item) => !item.archived && item.origin === origin)
  const firstTab: Tab = !has("system") && has("user") ? "user" : "system"
  const [tab, setTab] = useState<Tab>(initialTab ?? firstTab)
  const router = useRouter()
  const { states } = useBlockStates()
  // A block that another tab made: once for each new answer, until the server sends its card.
  const showNewBlocks = useEffectEvent((types: string[]) => {
    if (types.some((type) => !items.some((item) => item.type === type))) router.refresh()
  })
  useEffect(() => showNewBlocks(Object.keys(states)), [states])

  const owner = useQuery(api.cms.owner.getOwnerSession)
  const caps: TileCapabilities = {
    canManage: owner !== undefined && owner !== null,
    canShip,
  }

  function openTab(next: Tab) {
    setTab(next)
    const address = new URL(window.location.href)
    if (next === firstTab) address.searchParams.delete("tab")
    else address.searchParams.set("tab", next)
    window.history.replaceState(null, "", address)
  }

  const q = query.trim().toLowerCase()
  const matchesQuery = (item: BlockCatalogTile) =>
    !q ||
    [item.label, item.type, item.description, item.group]
      .join(" ")
      .toLowerCase()
      .includes(q)

  const lifecycleUnavailable = items.some((item) => item.archived === null)

  if (lifecycleUnavailable) {
    // The archive authority failed: one flat, read-only grid. No lifecycle
    // tabs and no tile actions, so nothing pretends every type is active.
    const matchingItems = inCategoryOrder(items.filter(matchesQuery))

    return (
      <div className="space-y-6">
        <CatalogSearch query={query} onQueryChange={setQuery} />
        <div
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive/5 p-4"
        >
          <p className="text-sm font-medium">{t("unavailable")}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("unavailableHint")}
          </p>
        </div>
        {matchingItems.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("noMatch", { query })}
          </p>
        ) : (
          <TileGrid items={matchingItems} states={states} />
        )}
      </div>
    )
  }

  // Core / Custom count what you can still add (not archived); Archived counts
  // the archived blocks of both origins. The search looks in every block.
  const belongsTo = (item: BlockCatalogTile, t: Tab) =>
    t === "archived" ? !!item.archived : !item.archived && item.origin === t
  const countFor = (t: Tab) => items.filter((item) => belongsTo(item, t)).length
  const found = items.filter(matchesQuery)
  const shown = q
    ? [false, true].flatMap((archived) => inCategoryOrder(found.filter((item) => item.archived === archived)))
    : inCategoryOrder(items.filter((item) => belongsTo(item, tab)))

  // Owner-authored blocks: invite the first one, but only where authoring one
  // would actually land here. In the engine every block authored is part of
  // what formulacms ships, so the invitation would promise something that
  // never happens.
  const invitesFirstOwn = tab === "user" && !isEngine

  return (
    <div className="space-y-6">
      <CatalogSearch query={query} onQueryChange={setQuery} />

      {!q && <Tabs value={tab} onValueChange={(value) => openTab(value as Tab)}>
        <TabsList aria-label={t("originTabs")}>
          <TabsTrigger value="system" aria-controls={RESULTS_ID}>
            {t("system")} <CountBadge count={countFor("system")} />
          </TabsTrigger>
          <TabsTrigger value="user" aria-controls={RESULTS_ID}>
            {t("yourBlocks")} <CountBadge count={countFor("user")} />
          </TabsTrigger>
          <TabsTrigger value="archived" aria-controls={RESULTS_ID}>
            {t("archived")} <CountBadge count={countFor("archived")} />
          </TabsTrigger>
        </TabsList>
      </Tabs>}

      <div id={RESULTS_ID} className="space-y-6">
        {shown.length > 0 ? (
          <TileGrid items={shown} caps={caps} states={states} showOrigin={!!q || tab === "archived"} />
        ) : q ? (
          <p className="text-sm text-muted-foreground">
            {t("noMatch", { query })}
          </p>
        ) : tab === "archived" ? (
          <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed bg-muted/20 px-6 py-10 text-center">
            <Archive className="size-6 text-muted-foreground/60" />
            <p className="text-sm font-medium">{t("emptyArchive")}</p>
            <p className="max-w-sm text-sm text-muted-foreground">
              {t("emptyArchiveHint")}{" "}
            </p>
          </div>
        ) : invitesFirstOwn ? (
          <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed bg-muted/20 px-6 py-10 text-center">
            <Sparkles className="size-6 text-muted-foreground/60" />
            <p className="text-sm font-medium">{t("emptyOwn")}</p>
            <p className="max-w-sm text-sm text-muted-foreground">
              {t("emptyOwnHint")}{" "}
            </p>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed bg-muted/20 px-6 py-10 text-center">
            <Sparkles className="size-6 text-muted-foreground/60" />
            <p className="text-sm font-medium">
              {tab === "user" ? t("emptyCustom") : t("emptyCore")}
            </p>
          </div>
        )}
      </div>
    </div>
  )
}

function CatalogSearch({
  query,
  onQueryChange,
}: {
  query: string
  onQueryChange: (query: string) => void
}) {
  const t = useTranslations("blocks.catalog")
  return (
    <div className="relative max-w-sm">
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        type="search"
        placeholder={t("searchPlaceholder")}
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
        className="pl-9"
        aria-label={t("search")}
      />
    </div>
  )
}

function CountBadge({ count }: { count: number }) {
  return (
    <Badge variant="secondary" className="ml-1.5 rounded-full tabular-nums">
      {count}
    </Badge>
  )
}

/** One continuous grid, so the columns fill evenly whatever the categories. */
function TileGrid({
  items,
  caps,
  states,
  showOrigin = false,
}: {
  items: BlockCatalogTile[]
  states: BlockStates["states"]
  /** Omitted where the archive authority failed to load — tiles stay readable
   *  but carry no lifecycle actions. */
  caps?: TileCapabilities
  /** The Archived tab and a search mix both origins, so each card names its own. */
  showOrigin?: boolean
}) {
  return (
    <div
      data-testid="block-grid"
      className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3"
    >
      {items.map((item) => (
        <BlockTile
          key={item.type}
          item={item}
          caps={caps}
          states={states}
          showOrigin={showOrigin}
        />
      ))}
    </div>
  )
}

function BlockTile({
  item,
  caps,
  states,
  showOrigin = false,
}: {
  item: BlockCatalogTile
  states: BlockStates["states"]
  caps?: TileCapabilities
  showOrigin?: boolean
}) {
  // A retired/removed block type may still have a catalog entry (e.g. from
  // stale usage data); fall back to a generic icon instead of crashing.
  const Icon = readBlockMetadata(item.type)?.icon ?? FileQuestion

  const t = useTranslations("blocks.catalog")
  const tMetadata = useTranslations("metadata")
  const picture = (
    <div className="relative aspect-video overflow-hidden border-b bg-muted/40">
      {item.thumbnailUrl ? (
        <Image
          src={item.thumbnailUrl}
          alt={t("previewAlt", { label: item.label })}
          fill
          sizes="(min-width: 1280px) 33vw, (min-width: 640px) 50vw, 100vw"
          className="object-cover object-top transition-transform duration-300 group-hover:scale-[1.02]"
          unoptimized
        />
      ) : (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-muted-foreground">
          <Icon className="size-8 text-muted-foreground/60" />
          <span className="flex items-center gap-1 text-xs">
            <ImageOff className="size-3.5 text-muted-foreground/60" />
            {t("noSnapshot")}{" "}
          </span>
        </div>
      )}
    </div>
  )
  // An archived block has no page, so its card has no link.
  return (
    <div
      data-testid="block-card"
      data-block-type={item.type}
      className="group flex flex-col overflow-hidden rounded-xl border bg-card transition-shadow hover:shadow-md"
    >
      {item.archived ? (
        picture
      ) : (
        <Link
          href={`/admin/blocks/${item.type}`}
          className="block focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          {picture}
        </Link>
      )}

      <div className="flex flex-1 flex-col gap-3 p-4">
        <div className="min-w-0 space-y-1">
          {/* One grid per tab, so the category sits on the card. */}
          <p
            data-testid="block-category"
            className="text-xs text-muted-foreground"
          >
            {adminBlockGroupLabel(
              item.group,
              BLOCK_GROUPS.find((group) => group.id === item.group)?.label ??
                item.group,
              tMetadata
            )}
          </p>
          {item.archived ? (
            <p className="truncate font-medium">{item.label}</p>
          ) : (
            <Link
              href={`/admin/blocks/${item.type}`}
              className="block truncate font-medium hover:underline"
            >
              {item.label}
            </Link>
          )}
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="outline" className="font-mono text-[11px]">
              {item.type}
            </Badge>
            {showOrigin && (
              <Badge
                data-testid="origin-chip"
                variant="secondary"
                className="text-[11px]"
              >
                {item.origin === "user" ? t("originCustom") : t("originCore")}
              </Badge>
            )}
            {item.shipped && (
              <Badge variant="secondary" className="gap-1 text-[11px]">
                <Check className="size-3" />
                {t("inStarter")}{" "}
              </Badge>
            )}
          </div>
        </div>

        {!item.archived && <BlockStateNote types={[item.type]} states={states} />}

        <div className="mt-auto flex flex-wrap items-center gap-2">
          {!item.archived && (
            <Button asChild size="sm" variant="outline">
              <Link href={`/admin/blocks/${item.type}`}>
                {t("open")} <ArrowRight className="size-4" />
              </Link>
            </Button>
          )}
          {caps && item.archived !== null && (
            <BlockCardActions
              type={item.type}
              label={item.label}
              archived={item.archived}
              canManage={caps.canManage}
              canDelete={item.origin === "user"}
              canShip={caps.canShip}
              shipped={item.shipped}
            />
          )}
        </div>
      </div>
    </div>
  )
}
