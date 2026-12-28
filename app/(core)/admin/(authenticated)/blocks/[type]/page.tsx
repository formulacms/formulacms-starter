import { duplicateBlockAction } from "../actions"
import { readBlockStatesAction } from "../state-actions"
import { getLocale, getTranslations } from "next-intl/server"
import Link from "next/link"
import { notFound, redirect } from "next/navigation"
import { connection } from "next/server"
import { ArrowLeft, CheckCircle2 } from "lucide-react"
import { api } from "@/convex/_generated/api"
import { ARCHIVED_BLOCK_TYPES } from "@/convex/lib/blocks"
import { fetchAuthQuery } from "@/lib/auth/server"
import { isLocalDevelopment } from "@/lib/assert-local-dev"
import { adminBlockMetadata } from "@/lib/i18n/admin-metadata"
import { getBlockCatalogItem } from "@/lib/blocks/catalog"
import { type BlockType } from "@/lib/blocks/builder"
import { getStarterShipList } from "@/lib/blocks/starter-ship"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { BlockPresentationPanel } from "@/components/admin/blocks/block-presentation-panel"
import { BlockReady } from "@/components/admin/blocks/block-ready"
import { BlockLifecyclePanel } from "@/components/admin/blocks/block-lifecycle-panel"
import { BlockWorkbenchPanel } from "@/app/(sim)/block-sim/[type]/block-workbench-panel"

type CreationNotes = {
  usedDefaultLayout: boolean
  unrenderedFields: string[]
}

// The Block creator opens this page with the creation notes in the address.
// The address is user-controllable, so keep only what the creator can send:
// "created=1", "defaultLayout=1" and at most 20 field names in the identifier
// form the block persist gate accepts (lib/blocks/authoring/persist.ts IDENT).
// Everything else is dropped and the note is not shown.
const MAX_NOTE_FIELDS = 20
const NOTE_FIELD_NAME = /^[A-Za-z_$][A-Za-z0-9_$]{0,63}$/

function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}

function readCreationNotes(
  query: Record<string, string | string[] | undefined>
): CreationNotes | null {
  if (firstParam(query.created) !== "1") return null
  const fields = (firstParam(query.fields) ?? "")
    .split(",")
    .filter((name) => NOTE_FIELD_NAME.test(name))
    .slice(0, MAX_NOTE_FIELDS)
  return {
    usedDefaultLayout: firstParam(query.defaultLayout) === "1",
    unrenderedFields: fields,
  }
}

export default async function AdminBlockDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ type: string }>
  searchParams?: Promise<Record<string, string | string[] | undefined>>
}) {
  if (process.env.NODE_ENV === "production") notFound()

  await connection()
  const { type } = await params
  const item = getBlockCatalogItem(type)
  if (!item) notFound()
  // An archived block has no page: an old link opens the list.
  if (ARCHIVED_BLOCK_TYPES.includes(type)) redirect("/admin/blocks?tab=archived")

  const label = adminBlockMetadata(type, await getLocale())?.label ?? item.label
  const t = await getTranslations("blocks.catalog")
  const query = (await searchParams) ?? {}
  const notes = readCreationNotes(query)
  const created = notes ? await getTranslations("blocks.create") : null
  const canMutate = isLocalDevelopment()
  const lifecycleSummaryPromise = fetchAuthQuery(
    api.cms.blockLibrary.getBlockUsageSummary,
    { type: item.type }
  ).catch(() => null)
  const shipListPromise = canMutate
    ? getStarterShipList()
    : Promise.resolve(null)
  const [lifecycleSummary, shipList] = await Promise.all([
    lifecycleSummaryPromise,
    shipListPromise,
  ])
  const starterState = shipList
    ? shipList.includes(item.type)
      ? "included"
      : "not-included"
    : null

  return (
    <div className="min-w-0 space-y-6">
      <Button asChild variant="ghost" size="sm" className="-ml-2">
        <Link href="/admin/blocks">
          <ArrowLeft className="size-4" />
          {t("title")}
        </Link>
      </Button>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold">{label}</h1>
            <Badge variant="outline" className="font-mono">
              {item.type}
            </Badge>
          </div>
        </div>
      </div>

      <BlockReady type={item.type} initial={canMutate ? await readBlockStatesAction() : null}>
      {notes && created && (
        <section className="space-y-4 rounded-xl border p-5 text-sm">
          <div className="flex gap-3">
            <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" />
            <div className="space-y-1">
              <h2 className="font-semibold text-foreground">
                {created("handoff.title", { label })}
              </h2>
              {notes.usedDefaultLayout ? (
                <p className="text-muted-foreground">
                  {created("handoff.defaultLayout")}
                </p>
              ) : notes.unrenderedFields.length > 0 ? (
                <p className="text-muted-foreground">
                  {created.rich("handoff.followUp", {
                    fields: notes.unrenderedFields.join(", "),
                    mono: (chunks) => (
                      <span className="font-mono">{chunks}</span>
                    ),
                  })}
                </p>
              ) : null}
            </div>
          </div>
        </section>
      )}
      </BlockReady>

      {canMutate && (
        <section aria-label={t("editor")} className="min-w-0">
          <BlockWorkbenchPanel
            type={item.type as BlockType}
            label={label}
            duplicateAction={lifecycleSummary ? duplicateBlockAction : undefined}
          />
        </section>
      )}

      {canMutate && (
        <BlockPresentationPanel key={item.type} type={item.type} />
      )}

      <div className="min-w-0">
          <BlockLifecyclePanel
            type={item.type}
            label={label}
            origin={item.origin}
            summary={lifecycleSummary}
            starterState={starterState}
            canShip={shipList !== null && canMutate}
          />

          {/* No field-model card here on purpose: the stored content shape is
              reference material for agents, which read it from the descriptor
              in convex/lib/blocks, not from this page. */}
      </div>
    </div>
  )
}
