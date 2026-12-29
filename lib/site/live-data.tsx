"use client"

import { useConvex, useQuery, type OptionalRestArgsOrSkip } from "convex/react"
import type { FunctionArgs, FunctionReference, FunctionReturnType } from "convex/server"
import { sampleClient } from "./sample-data"

/**
 * Reads your own query, live, for a part in site/parts/. In the Block editor it gives back `sample`
 * and reads nothing. The value is `undefined` while it loads, and while the arguments are "skip".
 */
export function useLiveData<Query extends FunctionReference<"query">>(
  query: Query,
  args: FunctionArgs<Query> | "skip",
  sample: FunctionReturnType<Query>
): FunctionReturnType<Query> | undefined {
  const drawsSamples = useConvex() === sampleClient
  const live = useQuery(query, ...([drawsSamples ? "skip" : args] as unknown as OptionalRestArgsOrSkip<Query>))
  return drawsSamples ? sample : live
}
