import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

/**
 * Slug case conversion for the authoring funnel.
 *
 * A block type is a kebab-case slug (`hero-agency`) that the generated code
 * spells three ways: the descriptor export is camelCase (`heroAgency`), the
 * renderer component and its types are PascalCase (`HeroAgency`). Every module
 * that emits or excises generated code needs the same two conversions, and they
 * were re-typed in four of them — so a slug edge case (a digit after a dash, a
 * leading numeral) could be fixed in one and stay broken in the others.
 */

/** Preserve numeric boundaries: `hero-2` → `hero_2`, distinct from `hero2`. */
export function toCamel(type: string): string {
  return type.replace(/-([a-z0-9])/g, (_, char: string) =>
    /[0-9]/.test(char) ? `_${char}` : char.toUpperCase()
  )
}

/** The longest `toCamel` name of a new block. Convex takes 64 characters for the name of a file, with its ".js"; one more
 * and no push of the site works (measured with convex 1.51.0). */
export const CODE_NAME_LIMIT = 61

/**
 * Every file a block owns by exact name: its descriptor, renderer, style file
 * and their tests. A release that does not ship the block drops them together
 * (scripts/starter/release-lib.ts), and deleting the block in the Block
 * creator removes the tests with the descriptor and renderer, since they
 * import both. Any survivor would fail the app's own typecheck.
 */
export function blockReleaseFilePaths(type: string): string[] {
  return [
    `convex/lib/blocks/${toCamel(type)}.ts`,
    `convex/lib/blocks/${toCamel(type)}.test.ts`,
    `components/blocks/${type}.tsx`,
    `components/blocks/${type}.custom.css`,
    `components/blocks/${type}.pasted.css`,
    `components/blocks/${type}.test.tsx`,
  ]
}

/** `hero-agency` → `HeroAgency`. */
export function toPascal(type: string): string {
  const camel = toCamel(type)
  return camel.charAt(0).toUpperCase() + camel.slice(1)
}

/** `heroAgency` → `hero-agency`, the inverse of {@link toCamel}. */
export function fromCamel(value: string): string {
  return value.replace(/_(?=[0-9])/g, "-").replace(/[A-Z]/g, (char) => `-${char.toLowerCase()}`)
}

let blockKitValueExports: ReadonlySet<string> | undefined

/**
 * The value names `@/components/block-kit` exports, read from its source.
 * Read rather than imported: the registration sync must run while the block
 * index still names files a move has just renamed, and the kit loads that
 * index. The factory gate loads this module with no `typescript` package, so
 * the reader matches the kit's export forms; `naming.test.ts` checks the result
 * against the kit module's real exports. The path is relative to this module
 * (as in `lib/design-system/checkout.ts`): authoring runs in temporary roots.
 */
export function kitValueExports(): ReadonlySet<string> {
  if (blockKitValueExports) return blockKitValueExports
  const path = join(
    dirname(fileURLToPath(import.meta.url)),
    "../../../components/block-kit/index.tsx"
  )
  const source = readFileSync(path, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "")
  if (/^export\s*\*/m.test(source))
    throw new Error(`${path}: list the names of an "export *" explicitly.`)
  const names = new Set<string>()
  for (const [, name] of source.matchAll(
    /^export\s+(?:declare\s+)?(?:async\s+)?(?:function\*?|const|let|var|class|abstract\s+class|enum)\s+([A-Za-z_$][\w$]*)/gm
  ))
    names.add(name!)
  for (const [, list] of source.matchAll(/^export\s*\{([^}]*)\}/gm))
    for (const specifier of list!.split(",")) {
      const words = specifier.trim().split(/\s+/)
      if (!words[0] || words[0] === "type") continue
      names.add(words[words.length - 1]!)
    }
  blockKitValueExports = names
  return names
}

/**
 * The renderer component name for a block type: `hero` → `Hero`. A renderer
 * imports the kit, so a name that equals a kit export (`rich-text` →
 * `RichText`) takes the suffix `Section` (`RichTextSection`). Type names such as
 * `${toPascal(type)}Block` keep {@link toPascal}.
 */
export function rendererComponentName(type: string): string {
  const pascal = toPascal(type)
  return kitValueExports().has(pascal) ? `${pascal}Section` : pascal
}
