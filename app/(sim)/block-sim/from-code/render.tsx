import { createRequire } from "node:module"
import { join, relative, sep } from "node:path"
import { notFound } from "next/navigation"
import React from "react"
import ts from "typescript"
import { bindBlockFields, KitImage, RichText, Text } from "@/components/block-kit"
import { blockLinkAttrs } from "@/components/blocks/render-helpers"
import { BlockList } from "@/components/blocks/block-list"
import { PublicSurface } from "@/components/ui/public-surface"
import type { Block } from "@/convex/lib/blocks"
import { group } from "@/convex/lib/blocks/primitives"
import { specToPrimitive } from "@/lib/blocks/authoring/scaffold"
import { fromCodeRendererFailure } from "@/lib/blocks/authoring/renderer-expression-rule"
import type { BlockRenderContext } from "@/lib/blocks/links"
import { deriveOutlineDescriptor, resolvePageOutline } from "@/lib/blocks/page-outline"
import { current, loadPreview } from "./scratch"
import { PreviewTheme } from "./theme"

// A deletion can trigger the global CSS scan before the replacement exists.
// Compile only this admitted paste, using the same theme and variants as the site.
async function previewUtilities(sourcePath: string, nonce: string) {
  const app = join(process.cwd(), "app")
  const installed = createRequire(join(process.cwd(), "package.json"))
  const plugin = installed.resolve("@tailwindcss/postcss")
  const tailwind: typeof import("@tailwindcss/postcss").default = installed(plugin)
  const postcss = createRequire(plugin)("postcss")
  const source = relative(app, sourcePath).split(sep).join("/")
  const css = `
    @import "tailwindcss/utilities.css" layer(utilities) source(none);
    @reference "./globals.css";
    @source "./${source}";
  `
  // A virtual input per paste keeps PostCSS incremental scans separate. No CSS file is written.
  const result = await postcss([tailwind({ optimize: false })])
    .process(css, { from: join(app, `preview-${nonce}.css`) })
  return result.css as string
}

export async function renderPreview(nonce: string, theme: "light" | "dark") {
  const preview = await loadPreview(nonce)
  if (!preview) notFound()
  const utilities = await previewUtilities(preview.sourcePath, nonce)
  if (current(nonce)?.body !== preview.rendererBody) notFound()
  const { spec, rendererBody, styleSource } = preview
  const { type } = spec
  const descriptor = {
    type,
    primary: group(Object.fromEntries(Object.entries(spec.primary.fields)
      .map(([name, field]) => [name, specToPrimitive(field)]))),
  }
  const sample = { id: nonce, type, primary: spec.preview!.primary }
  const fields = bindBlockFields(descriptor, sample)
  // The type is deliberately absent from the installed Block union until Create.
  const blocks = [sample as Block]
  const outline = resolvePageOutline({
    blocks, locale: "en", mode: "section",
    descriptors: { [type]: deriveOutlineDescriptor(descriptor)! },
  })

  // Compile only the freshly emitted, persistence-checked JSX, and only in the
  // From code grammar. Field values stay data, passed separately to the same
  // kit components as a created block.
  if (fromCodeRendererFailure(rendererBody, spec.primary.fields)) notFound()
  const { outputText } = ts.transpileModule(`const view = (${rendererBody})`, {
    fileName: "preview.tsx",
    compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022 },
  })
  const view = new Function("React", "Text", "RichText", "KitImage", "fields", "ctx", "blockLinkAttrs", "primary",
    `"use strict";\n${outputText}\nreturn view`)
  const registry = {
    [type]: (_block: Block, ctx: BlockRenderContext) =>
      view(React, Text, RichText, KitImage, fields, ctx, blockLinkAttrs, sample.primary),
  }
  return (
    <PublicSurface data-public-simulator="" className="bg-background">
      <PreviewTheme theme={theme} />
      <style>{utilities}</style>
      <style>{`html { scrollbar-gutter: auto; }
@layer site-blocks {\n${styleSource}\n}`}</style>
      <BlockList blocks={blocks} ctx={{ locale: "en", defaultLocale: "en", pagePaths: {}, previewLinklessButtons: true }}
        registry={registry} outline={outline} />
    </PublicSurface>
  )
}
