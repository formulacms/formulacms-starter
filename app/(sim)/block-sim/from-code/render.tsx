import { createRequire } from "node:module"
import { join, relative, sep } from "node:path"
import { notFound } from "next/navigation"
import React from "react"
import ts from "typescript"
import { bindBlockFields, KitIcon, KitImage, RichText, Text } from "@/components/block-kit"
import { blockLinkAttrs } from "@/components/blocks/render-helpers"
import { BlockList } from "@/components/blocks/block-list"
import { PublicSurface } from "@/lib/site/parts.generated"
import { SiteFonts } from "../site-fonts"
import { SiteLook } from "../site-look"
import type { Block } from "@/convex/lib/blocks"
import { group } from "@/convex/lib/blocks/primitives"
import { specToPrimitive } from "@/lib/blocks/authoring/scaffold"
import { aiRendererResult, fromCodeRendererFailure } from "@/lib/blocks/authoring/renderer-expression-rule"
import type { BlockRenderContext } from "@/lib/blocks/links"
import { deriveOutlineDescriptor, resolvePageOutline } from "@/lib/blocks/page-outline"
import { heldBlock } from "./held"
import { current, loadPreview } from "./scratch"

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
    @reference "./site.css";
    @source "./${source}";
  `
  // A virtual input per paste keeps PostCSS incremental scans separate. No CSS file is written.
  const result = await postcss([tailwind({ optimize: false })])
    .process(css, { from: join(app, `preview-${nonce}.css`) })
  return result.css as string
}

export async function renderPreview(nonce: string) {
  // A held AI answer is drawn as it is. Only the paste of a converter preview is converted again.
  const held = await heldBlock(nonce)
  const preview = held ? { ...held, rendererBody: held.body } : await loadPreview(nonce)
  if (!preview) notFound()
  const utilities = await previewUtilities(preview.sourcePath, nonce)
  if ((held ? await heldBlock(nonce) : current(nonce))?.body !== preview.rendererBody) notFound()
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

  // Compile only checked JSX, and only in its own grammar: that of the converter,
  // or the rules for the code of an AI answer. Field values stay data, passed separately to the same
  // kit components as a created block.
  if (held ? aiRendererResult(rendererBody, spec.primary.fields).refused.length
    : fromCodeRendererFailure(rendererBody, spec.primary.fields)) notFound()
  const { outputText } = ts.transpileModule(`const view = (${rendererBody})`, {
    fileName: "preview.tsx",
    compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022 },
  })
  const view = new Function("React", "Text", "RichText", "KitImage", "KitIcon", "fields", "ctx", "blockLinkAttrs", "block", "primary",
    `"use strict";\n${outputText}\nreturn view`)
  const registry = {
    [type]: (_block: Block, ctx: BlockRenderContext) =>
      view(React, Text, RichText, KitImage, KitIcon, fields, ctx, blockLinkAttrs, sample, sample.primary),
  }
  return (
    <SiteFonts>
      <PublicSurface data-public-simulator="" className="min-h-screen bg-background">
        <SiteLook />
        <style>{utilities}</style>
        <style>{`html { scrollbar-gutter: auto; }
@layer site-blocks {\n${styleSource}\n}`}</style>
        <BlockList blocks={blocks} ctx={{ locale: "en", defaultLocale: "en", pagePaths: {}, previewLinklessButtons: true }}
          registry={registry} outline={outline} />
      </PublicSurface>
    </SiteFonts>
  )
}
