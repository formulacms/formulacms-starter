"use client"

import { createContext, type ReactNode } from "react"

/**
 * Who fills the lists of the block that is open in the page editor. Its form
 * gives it; without it (the fields of a content type), each list is filled by
 * hand.
 */
export const ListFillContext = createContext<{
  filled: (path: string) => boolean
  choice: (path: string, rowCount: number) => ReactNode
} | null>(null)
