export const BLOCK_WRITE_ERROR_PREFIX = "FORMULACMS_BLOCK_WRITE_REFUSED:"
/** Safe, finite block-write problems shared by the terminal and admin error area. */
export type BlockWriteProblem = {
  kind: "place" | "busy" | "pending" | "archived"
  block?: string
  startedAt?: string
}
export type BlockWriteTranslate = (
  key:
    | "write.place"
    | "write.archived"
    | "write.busyToday"
    | "write.busyEarlier"
    | "write.pending"
    | "write.recovered"
    | "write.kept"
    | "write.more",
  values?: Record<string, string | number>
) => string

export function blockWriteDate(
  startedAt: string,
  locale: string,
  timeOnly = false
): string {
  return new Intl.DateTimeFormat(locale, {
    ...(timeOnly
      ? {}
      : ({ year: "numeric", month: "long", day: "numeric" } as const)),
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(startedAt))
}

export function blockWriteMessage(
  problem: BlockWriteProblem,
  t: BlockWriteTranslate,
  locale = "en",
  now = new Date()
): string {
  if (problem.kind === "place") return t("write.place")
  if (problem.kind === "archived") return t("write.archived")
  if (problem.kind === "pending")
    return t("write.pending", { block: problem.block ?? "?" })
  const started = new Date(problem.startedAt!)
  const today = started.toDateString() === now.toDateString()
  return today
    ? t("write.busyToday", {
        time: blockWriteDate(started.toISOString(), locale, true),
      })
    : t("write.busyEarlier", {
        date: blockWriteDate(started.toISOString(), locale),
      })
}

export function blockRecoveryMessage(
  result: { block: string; startedAt: string; kept: readonly string[] },
  t: BlockWriteTranslate,
  locale = "en"
): string {
  const message = t("write.recovered", {
    block: result.block,
    date: blockWriteDate(result.startedAt, locale),
  })
  if (!result.kept.length) return message
  const list =
    result.kept.length <= 2
      ? new Intl.ListFormat(locale, {
          style: "long",
          type: "conjunction",
        }).format(result.kept)
      : `${result.kept.slice(0, 2).join(", ")}${t("write.more", { count: result.kept.length - 2 })}`
  return `${message} ${t("write.kept", { list })}`
}

/** Only our structured refusal can select this text; arbitrary errors stay private. */
export function blockWriteProblem(data: unknown): BlockWriteProblem | null {
  if (
    data instanceof Error &&
    data.message.startsWith(BLOCK_WRITE_ERROR_PREFIX)
  ) {
    try {
      data = JSON.parse(data.message.slice(BLOCK_WRITE_ERROR_PREFIX.length))
    } catch {
      return null
    }
  } else if (
    data instanceof Error &&
    "code" in data &&
    data.code === "BLOCK_WRITE_REFUSED" &&
    "problem" in data &&
    data.problem &&
    typeof data.problem === "object"
  ) {
    data = { code: "BLOCK_WRITE_REFUSED", ...data.problem }
  } else if (data && typeof data === "object" && "data" in data)
    data = (data as { data: unknown }).data
  if (!data || typeof data !== "object") return null
  const value = data as Record<string, unknown>
  if (value.code !== "BLOCK_WRITE_REFUSED") return null
  if (value.kind === "place" || value.kind === "archived") return { kind: value.kind }
  if (
    value.kind === "pending" &&
    typeof value.block === "string" &&
    value.block.length <= 1024
  )
    return { kind: "pending", block: value.block }
  if (
    value.kind === "busy" &&
    typeof value.startedAt === "string" &&
    Number.isFinite(Date.parse(value.startedAt))
  )
    return { kind: "busy", startedAt: value.startedAt }
  return null
}
