import contentTypes from "../../../convex/lib/contentTypes/content-types.manifest.json"
import libraryBlocks from "../../blocks/blocks.manifest.json"
import post from "../templates/post/content-type.json"
import { blockReleaseFilePaths } from "../../blocks/authoring/naming"
import { PUBLIC_MESSAGES, PUBLIC_PREVIEW_FALLBACK, ROOT_NOT_FOUND } from "../../i18n/public-message-catalog"
import type { FirstCopyItem, ImportKind } from "./index"

type Imports = Readonly<Record<string, ImportKind>>

/**
 * The library blocks that become first copies, by type, with the import classes of each.
 * `noStyle`: the library has no style file for it, so the site gets an empty one.
 */
const blockImports: Readonly<Record<string, { descriptor: Imports; renderer: Imports; noStyle?: true }>> = {
  "contact-form": {
    descriptor: {
      "./primitives": "allowed", "../../../lib/forms/contact": "allowed", "../richtext/build": "allowed", "./identity": "allowed",
    },
    renderer: {
      "@/components/block-kit": "allowed", "@/convex/lib/blocks/contactForm": "copied", "@/lib/blocks/page-outline": "allowed",
      "@/lib/blocks/links": "allowed", "@/lib/forms/contact-presentation": "allowed", "./contact-form-client": "allowed",
    },
    noStyle: true,
  },
  hero: {
    descriptor: { "./primitives": "allowed", "./fields": "allowed", "../richtext/build": "allowed" },
    renderer: {
      "@/lib/blocks/page-outline": "allowed", "@/convex/lib/blocks/hero": "copied", "@/lib/blocks/links": "allowed",
      "@/components/block-kit": "allowed", "./render-helpers": "allowed",
    },
  },
  "rich-text": {
    descriptor: { "./primitives": "allowed", "../richtext/build": "allowed" },
    renderer: {
      "@/lib/blocks/page-outline": "allowed", "@/convex/lib/blocks/richText": "copied", "@/lib/blocks/links": "allowed",
      "@/components/block-kit": "allowed",
    },
  },
}

/** Only for a block that the library has: a starter can be made without one, and then its files are not there. */
function blockItem(entry: (typeof libraryBlocks)[number]): FirstCopyItem | undefined {
  const imports = blockImports[entry.type]
  if (!imports) return undefined
  const [descriptor, , renderer, style] = blockReleaseFilePaths(entry.type)
  return {
    kind: "block", name: entry.type, template: entry.type, required: false,
    files: [
      { to: `site/blocks/${entry.type}/descriptor.ts`, from: descriptor, imports: imports.descriptor },
      { to: `site/blocks/${entry.type}/renderer.tsx`, from: renderer, imports: imports.renderer },
      { to: `site/blocks/${entry.type}/custom.css`, ...(imports.noStyle ? { content: "" } : { from: style }) },
    ],
    assetPaths: [`public/block-sim/${entry.type}.png`, `public/block-sim/${entry.type}.mobile.png`],
    manifestEntry: { list: "blocks", entry: { ...entry, origin: "user" } },
  }
}

/** The words of the public site in one language. The texts of the contact form stay with the code that sends it. */
function wordsItem(language: "en" | "fr"): FirstCopyItem {
  const { contactForm: _sendingCode, ...words } = PUBLIC_MESSAGES[language]
  const own = {
    ...words,
    previewFallback: PUBLIC_PREVIEW_FALLBACK[language],
    ...(language === "en" ? { rootNotFound: ROOT_NOT_FOUND } : {}),
  }
  return {
    kind: "text", name: `words-${language}`, template: `text/${language}.json`, required: false,
    files: [{ to: `site/text/${language}.json`, content: `${JSON.stringify(own, null, 2)}\n` }],
  }
}

/**
 * Release 0.5.8, unit C: the fonts and the words of the public site, Page (every site has it) and the blocks. Each entry
 * that goes into a site manifest (`core.ts` holds the two) is read from the
 * manifest of formulacms, never written a second time.
 */
export const contentItems: readonly FirstCopyItem[] = [
  {
    kind: "styles", name: "fonts", template: "fonts.ts", required: false,
    files: [{ to: "site/fonts.ts", from: "lib/fonts.ts", imports: {} }],
  },
  {
    kind: "styles", name: "shadcn", template: "shadcn.css", required: false,
    files: [{ to: "site/shadcn.css", from: "lib/site/templates/shadcn.css" }],
  },
  {
    kind: "settings", name: "scripts", template: "scripts.tsx", required: false,
    files: [{ to: "site/scripts.tsx", from: "lib/site/templates/scripts.tsx", imports: {} }],
  },
  wordsItem("en"),
  wordsItem("fr"),
  {
    kind: "content-type", name: "page", template: "page", required: true,
    files: [
      {
        to: "site/content-types/page/descriptor.ts", from: "convex/lib/contentTypes/page.ts",
        imports: { "../blocks/primitives": "allowed", "./types": "allowed" },
      },
      {
        to: "site/content-types/page/renderer.tsx", from: "components/content-types/page.tsx",
        imports: { "@/components/blocks/_shared/default-block-body": "allowed", "./types": "allowed" },
      },
    ],
    manifestEntry: { list: "contentTypes", entry: { ...contentTypes.find((entry) => entry.type === "page") } },
  },
  {
    // Not a type of formulacms: the site owner's own first type, made from a template.
    kind: "content-type", name: "post", template: "post", required: false,
    files: [
      {
        to: "site/content-types/post/descriptor.ts", from: "lib/site/templates/post/descriptor.ts",
        imports: {
          "@/convex/_generated/dataModel": "allowed", "@/convex/lib/blocks/fields": "allowed",
          "@/convex/lib/blocks/primitives": "allowed", "@/convex/lib/contentTypes/perLanguageFields": "allowed",
          "@/convex/lib/contentTypes/types": "allowed",
        },
      },
      {
        to: "site/content-types/post/renderer.tsx", from: "lib/site/templates/post/renderer.tsx",
        imports: {
          "@/components/block-kit": "allowed", "@/components/content-types/types": "allowed",
          "@/convex/lib/blocks/primitives": "allowed", "./descriptor": "copied",
        },
      },
    ],
    manifestEntry: { list: "contentTypes", entry: post },
  },
  ...libraryBlocks.flatMap((entry) => blockItem(entry) ?? []),
]
