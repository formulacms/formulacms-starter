import { createRequire } from "node:module"
import { join, relative, sep } from "node:path"
import { notFound } from "next/navigation"
import React from "react"
import ts from "typescript"
import { bindBlockFields, KitForm, KitIcon, KitImage, KitInput, RichText, Text } from "@/components/block-kit"
import { blockLinkAttrs } from "@/components/blocks/render-helpers"
import { BlockList } from "@/components/blocks/block-list"
import { PublicSurface } from "@/lib/site/parts.generated"
import { SiteFonts } from "../site-fonts"
import { SiteLook } from "../site-look"
import type { Block } from "@/convex/lib/blocks"
import { group } from "@/convex/lib/blocks/primitives"
import { withSiteParts } from "@/lib/blocks/authoring/code/site-parts"
import { specToPrimitive } from "@/lib/blocks/authoring/scaffold"
import { aiRendererResult } from "@/lib/blocks/authoring/renderer-expression-rule"
import { styleLinks, withWiring } from "@/lib/site/with-script"
import type { BlockRenderContext } from "@/lib/blocks/links"
import { deriveOutlineDescriptor, resolvePageOutline } from "@/lib/blocks/page-outline"
import { heldBlock } from "./held"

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

/** The files of the parts stand in one folder: that of the site, or that of the templates in this repository.
 * `site/parts` may be missing: `turbopackOptional` then keeps the production build from failing. */
const loadPart = async (module: string, file: string): Promise<Record<string, unknown>> => {
  const template = file.split("/").at(-1)
  return module.startsWith("@/site/") ? import(/* turbopackOptional: true */ `@/site/parts/${file}.tsx`) : import(`@/lib/site/templates/ui/${template}.tsx`)
}

export async function renderPreview(nonce: string) {
  const held = await heldBlock(nonce)
  if (!held) notFound()
  const { spec, body: rendererBody, styleSource } = held, css = held.source === "paste" ? held.css : undefined
  const utilities = await previewUtilities(held.sourcePath, nonce)
  if ((await heldBlock(nonce))?.body !== rendererBody) notFound()
  const { type } = spec
  const descriptor = {
    type,
    primary: group(Object.fromEntries(Object.entries(spec.primary.fields)
      .map(([name, field]) => [name, specToPrimitive(field)]))),
    formId: spec.formId,
    inputs: spec.inputs,
  }
  const sample = { id: nonce, type, primary: spec.preview!.primary }
  const fields = bindBlockFields(descriptor, sample)
  // The type is deliberately absent from the installed Block union until Create.
  const blocks = [sample as Block]
  const outline = resolvePageOutline({
    blocks, locale: "en", mode: "section",
    descriptors: { [type]: deriveOutlineDescriptor(descriptor)! },
  })

  // Compile only checked JSX: the rules for the code of an AI answer. Field values stay data, passed
  // separately to the same kit components as a created block.
  if (aiRendererResult(rendererBody, spec.primary.fields).refused.length) notFound()
  // The marked tags are the parts of the site, as in the file of the created block.
  const { code, used } = withSiteParts(`const view = (${rendererBody})`)
  const parts = await Promise.all(used.map(async ({ file, name, module }) => (await loadPart(module, file))[name]))
  const { outputText } = ts.transpileModule(code, {
    fileName: "preview.tsx",
    compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022 },
  })
  const view = new Function("React", "Text", "RichText", "KitImage", "KitIcon", "KitForm", "KitInput", "fields", "ctx", "blockLinkAttrs", "block", "primary", ...used.map(({ local }) => local),
    `"use strict";\n${outputText}\nreturn view`)
  const registry = {
    [type]: (_block: Block, ctx: BlockRenderContext) =>
      // With its attributes, but without its script: that starts in the created block.
      withWiring(view(React, Text, RichText, KitImage, KitIcon, KitForm, KitInput, fields, ctx, blockLinkAttrs, sample, sample.primary, ...parts),
        held.source === "paste" && held.script ? held.script.wiring : {}),
  }
  return (
    <SiteFonts>
      <PublicSurface data-public-simulator="" className="min-h-screen bg-background">
        <SiteLook />
        <style>{utilities}</style>
        <style>{`html { scrollbar-gutter: auto; }
${css?.source ?? ""}
@layer site-blocks {\n${styleSource}\n}`}</style>
        {styleLinks(css?.fonts)}
        <BlockList blocks={blocks} ctx={{ locale: "en", defaultLocale: "en", pagePaths: {}, previewLinklessButtons: true }}
          registry={registry} outline={outline} />
      </PublicSurface>
    </SiteFonts>
  )
}
