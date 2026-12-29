import { createElement, type ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { SampleDataProvider } from "@/lib/site/sample-data"

/** Draws a block for a check, without a backend: a part that reads live data gets its sample. */
export function renderSample(block: ReactNode): string {
  return renderToStaticMarkup(createElement(SampleDataProvider, null, block))
}
