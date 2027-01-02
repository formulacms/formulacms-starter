"use client"

import { useEffect, useRef, useState } from "react"
import { usePathname, useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { Loader2, TriangleAlert } from "lucide-react"
import { AmberNotice } from "@/components/admin/amber-notice"
import { useResilientQuery } from "@/components/admin/use-resilient-query"
import { Button } from "@/components/ui/button"
import { api } from "@/convex/_generated/api"
import { isPackageName } from "@/lib/blocks/authoring/package-name"
import type { BlockStates } from "@/lib/blocks/authoring/readiness"
import { readBlockMetadata } from "@/lib/blocks/builder"

const CHANNEL = "formulacms-block-states"
const PRESSED = "formulacms-new-block"
const AGAIN_MS = 3000
const NONE: BlockStates["states"] = {}
const NO_PACKAGES: NonNullable<BlockStates["packages"]> = {}

/** Tells every open screen of this browser that a block may have a new state. */
export function tellBlockStates() {
  const channel = new BroadcastChannel(CHANNEL)
  channel.postMessage(null)
  channel.close()
}

/** The state of the blocks, from the server. It asks again when Convex has other blocks, when a screen
 * tells of a change, every few seconds while a block waits or Convex is away, and, while a package is missing,
 * when the site owner comes back from the terminal. Only in development: a live
 * site gets its blocks with its code. `asked`: the first answer is there, also when it is "not known" (null). */
export function useBlockStates(initial?: BlockStates | null) {
  const local = process.env.NODE_ENV === "development"
  const live = useResilientQuery(api.cms.blocks.getBlockAuthoringState, local ? {} : "skip").data
  const [value, setValue] = useState(initial)
  const known = useRef(initial)
  useEffect(() => {
    if (!local) return
    let last = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const channel = new BroadcastChannel(CHANNEL)
    const ask = async (tell = false) => {
      const mine = ++last
      clearTimeout(timer)
      const next = await import("@/app/(core)/admin/(authenticated)/blocks/state-actions")
        .then((actions) => actions.readBlockStatesAction()).catch(() => null)
      // A late answer never replaces a newer one.
      if (mine !== last) return
      // The screen that finds news itself tells the others.
      if (tell && next && JSON.stringify(next) !== JSON.stringify(known.current)) channel.postMessage(null)
      // Not known: what was ready is not shown as ready any more.
      const now = known.current = next ?? (known.current ? {
        ...known.current, states: Object.fromEntries(Object.entries(known.current.states).filter(([, state]) => state !== "ready")),
      } : null)
      setValue(now)
      if (now && (now.away || now.writing || Object.values(now.states).includes("waiting")))
        timer = setTimeout(() => void ask(true), AGAIN_MS)
    }
    channel.onmessage = () => void ask()
    const back = () => { if (known.current?.packages) void ask(true) }
    window.addEventListener("focus", back)
    void ask()
    return () => {
      last = -1
      clearTimeout(timer)
      window.removeEventListener("focus", back)
      channel.close()
    }
  }, [local, live])
  return { value, states: value?.states ?? NONE, packages: value?.packages ?? NO_PACKAGES, asked: !local || value !== undefined }
}

/** What the script of a block needs, with the command when each name can stand in one. The same words in the Block creator, on the page of the block and in Page readiness. */
export function usePackageSentence() {
  const t = useTranslations("blocks.ready")
  return (names: readonly string[]) => `${t(names.every(isPackageName) ? "packages" : "packagesWithoutCommand", { count: names.length, names: names.map((name) => t("package", { name })).join(", "), all: names.join(" ") })} ${t("packageStart")}`
}

export function BlockPackagesNote({ names }: { names: readonly string[] }) {
  const sentence = usePackageSentence()
  return <AmberNotice testId="script-packages">{sentence(names)}</AmberNotice>
}

/** The sentence for blocks that are not ready, with "Try again" after three tries. */
export function BlockStateNote({ types, states }: { types: readonly string[]; states: BlockStates["states"] }) {
  const t = useTranslations("blocks.ready")
  const [pressed, setPressed] = useState(false)
  const failed = types.filter((type) => states[type] === "failed")
  if (failed.length === 0) {
    return types.some((type) => states[type] === "waiting") && (
      <p role="status" className="flex items-start gap-2 text-sm text-muted-foreground">
        <Loader2 className="mt-0.5 size-4 shrink-0 animate-spin" />
        {t("waiting")}
      </p>
    )
  }
  async function again() {
    setPressed(true)
    const { bringBlockToConvexAction } = await import("@/app/(core)/admin/(authenticated)/blocks/state-actions")
    // Refused: the state stays as it is, and the screen shows it.
    await Promise.all(failed.map((type) => bringBlockToConvexAction(type))).catch(() => {})
    tellBlockStates()
    setPressed(false)
  }
  return (
    <div role="alert" className="flex items-start gap-2 text-sm">
      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-600" />
      <div className="space-y-2">
        <p>{t("failed")}</p>
        <Button type="button" variant="outline" size="sm" disabled={pressed} onClick={() => void again()}>
          {t("again")}
        </Button>
      </div>
    </div>
  )
}

/** A reload of the page in development can come before the answer of Create or Duplicate. The type is noted
 * before the request and stays until the page of the block is there: there can be a second reload on the way.
 * After a reload of the same page the block, once it is written, is opened. Nothing is sent again. */
export function useNewBlock(value?: BlockStates | null) {
  const router = useRouter()
  const path = usePathname()
  const left = useRef<string | null | undefined>(undefined)
  useEffect(() => {
    if (left.current === undefined) {
      const [page, type] = (sessionStorage.getItem(PRESSED) ?? "").split(" ")
      left.current = page === path ? type : null
      if (type && path === `/admin/blocks/${type}`) noteNewBlock(null)
    }
    const type = left.current
    if (!type || !value || value.writing === type) return
    left.current = null
    if (!value.states[type] && !readBlockMetadata(type)) return noteNewBlock(null)
    tellBlockStates()
    router.push(`/admin/blocks/${type}?created=1`)
  }, [value, path, router])
}

/** Null when the block was refused. Without an answer the note stays: a reload also ends the request.
 * A name that a block has already is never a new block. */
export function noteNewBlock(type: string | null) {
  if (type && !readBlockMetadata(type)) sessionStorage.setItem(PRESSED, `${window.location.pathname} ${type}`)
  else sessionStorage.removeItem(PRESSED)
}
