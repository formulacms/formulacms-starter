"use client"
import { createContext, useContext, type ReactNode } from "react"
import {
  fieldHeadingLevel,
  type BlockFieldOutline,
} from "@/lib/blocks/page-outline"
const HeadingOutline = createContext<BlockFieldOutline | undefined>(undefined)
export function RichTextHeadingOutline({
  outline,
  children,
}: {
  outline?: BlockFieldOutline
  children: ReactNode
}) {
  return <HeadingOutline value={outline}>{children}</HeadingOutline>
}
export function useRichTextHeadingFloor(path?: string) {
  return fieldHeadingLevel(useContext(HeadingOutline), path ?? "primary.body")
}
