import { randomUUID } from "node:crypto"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import type { blockDefinitionProblems } from "../../convex/lib/definitions/blocks"
import type { contentTypeDefinitionProblems } from "../../convex/lib/definitions/check"
import { readManifest } from "../blocks/authoring/registration"
import { readContentTypeManifest } from "../content-types/authoring/registration"
import { readListSource, SITE_CONTENT_TYPE_MANIFEST } from "../site/list-source"

/**
 * The definition check of the block and content-type registries under `root`
 * (ADR-0059 amendment (8)), for the factory gate and `content-type:verify`.
 *
 * Each registry runs the check when it loads, so a broken descriptor makes
 * the import throw; that error is returned as a problem, not raised. A
 * registry that loads is checked again with its manifest rows, which is the
 * also checks manifest parity and duplicate rows. Every module is imported from
 * `root` at run time, so a check of another checkout reads that checkout's
 * files and a load error never stops the caller.
 */

type BlockRegistry = { blockDefs: Parameters<typeof blockDefinitionProblems>[0]["definitions"] }
type BlockCheck = { blockDefinitionProblems: typeof blockDefinitionProblems }
type ContentTypeRegistry = {
  contentTypeDefs: Parameters<typeof contentTypeDefinitionProblems>[0]["definitions"]
  CONTENT_TYPES: readonly string[]
}
type ContentTypeCheck = {
  contentTypeDefinitionProblems: typeof contentTypeDefinitionProblems
}

function load<T>(root: string, path: string): Promise<T> {
  return import(/* @vite-ignore */ pathToFileURL(join(root, path)).href)
}

const reason = (error: unknown) =>
  error instanceof Error ? error.message : String(error)

/**
 * One line per problem (a load error keeps its own heading and lines). The
 * registration rows of the gate report an unreadable manifest, so here it
 * only means the manifest parity and duplicate-row rules are skipped.
 */
export async function definitionProblemLines(
  root = process.cwd()
): Promise<string[]> {
  const lines: string[] = []
  try {
    const { register } = await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ "tsx/esm/api")
    const loader = register({ namespace: randomUUID(), tsconfig: join(root, "tsconfig.json") })
    try {
      const parent = pathToFileURL(join(root, "scripts/check-factories.ts")).href
      const [{ blockDefs }, { blockDefinitionProblems }] = await Promise.all([
        loader.import(pathToFileURL(join(root, "convex/lib/blocks/index.ts")).href, parent) as Promise<BlockRegistry>,
        loader.import(pathToFileURL(join(root, "convex/lib/definitions/blocks.ts")).href, parent) as Promise<BlockCheck>,
      ])
      const entries = await readManifest(root).catch(() => undefined)
      lines.push(
        ...blockDefinitionProblems({ definitions: blockDefs, entries }).map(
          ({ message }) => message
        )
      )
      if (entries) {
        const [{ blockDefinitionToSpec }, { admitBlockSpec }, { deriveOutlineDescriptor, validateOutlineDescriptor }] = await Promise.all([
          import("../blocks/authoring/despec"),
          import("../blocks/authoring/factory-policy"),
          import("../blocks/outline-descriptor"),
        ])
        const definitions = blockDefs as Record<string, Parameters<typeof blockDefinitionToSpec>[1]>
        for (const entry of entries) {
          const definition = definitions[entry.type]
          if (!definition) continue
          const outline = deriveOutlineDescriptor(definition)
          if (outline) lines.push(...validateOutlineDescriptor(outline).map((error) => `Block "${entry.type}": ${error}`))
          try {
            admitBlockSpec(blockDefinitionToSpec(entry.type, definition, entry, true), entry.admission.exempt)
          } catch (error) {
            lines.push(`Block "${entry.type}": ${reason(error)}`)
          }
        }
      }
    } finally {
      await loader.unregister()
    }
  } catch (error) {
    lines.push(reason(error))
  }
  try {
    // Read first: a removed site descriptor may also break the stale registry.
    const entries = await readContentTypeManifest(root).catch((error: unknown) => {
      if (readListSource(root).contentTypes === SITE_CONTENT_TYPE_MANIFEST) throw error
      return undefined
    })
    const [{ contentTypeDefs, CONTENT_TYPES }, { contentTypeDefinitionProblems }] =
      await Promise.all([
        load<ContentTypeRegistry>(root, "convex/lib/contentTypes/index.ts"),
        load<ContentTypeCheck>(root, "convex/lib/definitions/check.ts"),
      ])
    lines.push(
      ...contentTypeDefinitionProblems({
        definitions: contentTypeDefs,
        activeTypes: CONTENT_TYPES,
        entries,
      }).map(({ message }) => message)
    )
  } catch (error) {
    lines.push(reason(error))
  }
  return lines
}
