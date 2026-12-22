"use client"

import { useEffect, useState } from "react"
import { flushSync } from "react-dom"
import { useQuery_experimental } from "convex/react"
import {
  getFunctionName,
  type FunctionArgs,
  type FunctionReference,
  type FunctionReturnType,
} from "convex/server"
import { convexToJson, type Value } from "convex/values"

export type ResilientQuery<Data> = {
  /** Current read status, independent of any retained data or error. */
  status: "pending" | "success" | "error"
  /** The latest success. Kept through an error for the same arguments. */
  data: Data | undefined
  /**
   * The last failure. Kept for the same arguments until data arrives, also
   * while Try again runs, so a local error stays the same element.
   */
  error: Error | undefined
  /** Subscribes again, so the Convex client runs the query again. */
  retry(): void
}

// Every mounted reader of one query and arguments. The Convex client runs a
// query again only after its last subscriber leaves, so a retry re-subscribes
// all of them in the same commit.
const readers = new Map<string, Set<(skip: boolean) => void>>()

/**
 * `useQuery` that never throws during render (B162). A failed or timed-out
 * query returns `error` instead, so only the part that reads it shows a local
 * error and the rest of the screen stays mounted.
 */
export function useResilientQuery<Query extends FunctionReference<"query">>(
  query: Query,
  args: FunctionArgs<Query> | "skip"
): ResilientQuery<FunctionReturnType<Query>> {
  const [skip, setSkip] = useState(false)
  const result = useQuery_experimental({ query, args: skip ? "skip" : args })
  const id =
    args === "skip"
      ? null
      : `${getFunctionName(query)}:${JSON.stringify(convexToJson(args as Value))}`
  const [lastGood, setLastGood] = useState<{
    id: string
    data: FunctionReturnType<Query>
  } | null>(null)
  if (
    result.status === "success" &&
    id !== null &&
    (lastGood?.id !== id || lastGood.data !== result.data)
  ) {
    setLastGood({ id, data: result.data })
  }
  // B162 fix round 5: Try again renders once with "skip", then pending, then
  // the Convex client hands back the old error before the server answers. Only
  // data ends a failure, so the error (and its Try again) never leaves and
  // comes back while a retry runs.
  const [failure, setFailure] = useState<{ id: string; error: Error } | null>(null)
  if (result.status === "error" && id !== null && failure?.id !== id) {
    setFailure({ id, error: result.error })
  } else if (result.status === "success" && failure !== null) {
    setFailure(null)
  }

  useEffect(() => {
    if (id === null) return
    const group = readers.get(id) ?? new Set()
    readers.set(id, group)
    group.add(setSkip)
    return () => {
      group.delete(setSkip)
      if (group.size === 0) readers.delete(id)
    }
  }, [id])

  return {
    status: result.status,
    data:
      result.status === "success"
        ? result.data
        : lastGood !== null && lastGood.id === id
          ? lastGood.data
          : undefined,
    error:
      result.status === "error"
        ? result.error
        : result.status === "pending" && failure !== null && failure.id === id
          ? failure.error
          : undefined,
    retry() {
      const group = (id !== null && readers.get(id)) || new Set([setSkip])
      // Commit one render with "skip" so every subscription is dropped, then
      // subscribe again with the same arguments.
      flushSync(() => group.forEach((set) => set(true)))
      group.forEach((set) => set(false))
    },
  }
}
