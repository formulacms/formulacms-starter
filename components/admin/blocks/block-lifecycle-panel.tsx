"use client"

import { useState, type ReactNode } from "react"
import { useTranslations } from "next-intl"
import {
  Check,
  CircleAlert,
  Loader2,
  Ship,
} from "lucide-react"
import { useRouter } from "next/navigation"
import { toast } from "@/lib/toast"
import { useCaughtError } from "@/lib/i18n/use-caught-error"
import { setStarterShippedAction } from "@/app/(core)/admin/(authenticated)/blocks/actions"
import {
  BlockUsePages,
  type BlockLifecycleSummary,
} from "@/components/admin/blocks/block-use-pages"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"

export function BlockLifecyclePanel({
  type,
  label,
  origin,
  summary,
  starterState,
  canShip,
}: {
  type: string
  label: string
  origin: "system" | "user"
  summary: BlockLifecycleSummary | null
  /** `null` means this install has no inspectable engine ship list. */
  starterState: "included" | "not-included" | null
  canShip: boolean
}) {
  const t = useTranslations("blocks")
  const tRow = useTranslations("pages.list.rowStatus")
  const caughtError = useCaughtError()
  const router = useRouter()
  const [isPending, setIsPending] = useState(false)
  const lifecycleReady = summary !== null

  async function toggleShipped() {
    if (!canShip || starterState === null || !lifecycleReady) return
    const shipped = starterState === "included"
    setIsPending(true)
    // react-doctor-disable-next-line react-hooks-js/todo -- React Compiler 1.0 cannot lower try/finally here; the finalizer is required to clear pending state on every outcome.
    try {
      await setStarterShippedAction({ type, shipped: !shipped })
      toast.success(
        shipped
          ? t("lifecycle.removedStarter", { label })
          : t("lifecycle.willShip", { label })
      )
      router.refresh()
    } catch (error) {
      toast.error(caughtError(error, t("lifecycle.shipFailed")))
    } finally {
      setIsPending(false)
    }
  }

  const shownLocales = summary
    ? [...new Set(summary.pages.flatMap((page) => page.locales))].sort()
    : []
  // At zero uses after a finished check the usage part disappears (4b).
  const showUsage =
    summary !== null && (summary.usageCount > 0 || !summary.complete)

  const shipHint = !lifecycleReady
    ? t("lifecycle.unavailable")
    : starterState === "included"
      ? t("lifecycle.stopShipHint")
      : t("lifecycle.shipHint")

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>{t("lifecycle.title")}</CardTitle>
          <div className="flex flex-wrap gap-1.5">
            <Badge variant="outline">
              {origin === "system"
                ? t("lifecycle.system")
                : t("lifecycle.yourBlock")}
            </Badge>
            {summary && (
              <Badge variant={summary.archived ? "secondary" : "default"}>
                {summary.archived
                  ? t("lifecycle.archived")
                  : t("lifecycle.active")}
              </Badge>
            )}
          </div>
        </div>
        <CardDescription>{t("lifecycle.description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5 empty:hidden">
        {!summary ? (
          <div
            role="alert"
            className="rounded-lg border border-destructive/30 bg-destructive/5 p-3"
          >
            <p className="flex items-center gap-2 text-sm font-medium">
              <CircleAlert className="size-4 text-destructive" />
              {t("lifecycle.unavailableTitle")}{" "}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              {t("lifecycle.unavailableDescription")}{" "}
            </p>
          </div>
        ) : (
          showUsage && (
            <>
              <dl className="grid grid-cols-2 gap-2">
                <SummaryStat
                  label={t("lifecycle.pages")}
                  value={summary.pageCount}
                />
                <SummaryStat
                  label={t("lifecycle.liveUses")}
                  value={summary.usageCount}
                />
                <SummaryStat
                  label={t("lifecycle.trashPages")}
                  value={summary.deletedPageCount}
                />
              </dl>
              {!summary.complete && (
                <p className="text-xs text-muted-foreground">
                  {t("lifecycle.usageCheckUnfinished")}
                </p>
              )}

              {summary.pages.length + summary.menus.length > 0 && (
                <div className="space-y-2">
                  <h2 className="text-sm font-medium">
                    {t("lifecycle.usage")}
                  </h2>
                  {/* Status labels say how to clear a use; a system block is
                      never deleted, so its rows carry none. */}
                  <BlockUsePages summary={summary} showStatus={origin === "user"} />
                  {shownLocales.length > 0 && (
                    <p className="text-xs text-muted-foreground">
                      {t("lifecycle.locales", {
                        locales: shownLocales
                          .map((locale) => locale.toUpperCase())
                          .join(", "),
                      })}
                    </p>
                  )}
                </div>
              )}
            </>
          )
        )}

        {starterState && (
          <div className="rounded-lg border p-3 text-sm">
            <div className="flex items-center justify-between gap-3">
              <span className="font-medium">{t("lifecycle.starter")}</span>
              <Badge
                variant={starterState === "included" ? "secondary" : "outline"}
              >
                {starterState === "included"
                  ? t("lifecycle.included")
                  : t("lifecycle.notIncluded")}
              </Badge>
            </div>
          </div>
        )}

        {canShip && starterState && (
          <div className="flex flex-wrap gap-2 border-t pt-4">
            <ActionTooltip hint={shipHint}>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void toggleShipped()}
                aria-disabled={!lifecycleReady || undefined}
                disabled={isPending}
                className={BLOCKED_CLASS}
              >
                {isPending ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : starterState === "included" ? (
                  <Check className="size-4" />
                ) : (
                  <Ship className="size-4" />
                )}
                {starterState === "included"
                  ? t("lifecycle.removeStarter")
                  : t("lifecycle.ship")}
              </Button>
            </ActionTooltip>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

/**
 * Wraps one lifecycle action in its explanation.
 *
 * The button it wraps is never natively `disabled` while it is merely blocked:
 * a disabled button drops out of the tab order and receives no pointer events,
 * which would put the reason it is blocked out of reach of exactly the readers
 * who need it. It carries `aria-disabled` instead, so it stays hoverable and
 * focusable, `aria-describedby` lands on the button itself, and the trigger
 * needs no focusable wrapper. Every handler already refuses the work when its
 * own preconditions fail, so a click that lands anyway is a no-op.
 */
function ActionTooltip({
  hint,
  children,
}: {
  hint: string
  children: ReactNode
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>{hint}</TooltipContent>
    </Tooltip>
  )
}

/** Blocked actions keep the disabled look without the disabled semantics. */
const BLOCKED_CLASS =
  "aria-disabled:pointer-events-auto aria-disabled:opacity-50 aria-disabled:cursor-not-allowed"

function SummaryStat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg border p-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-lg font-semibold tabular-nums">{value}</dd>
    </div>
  )
}
