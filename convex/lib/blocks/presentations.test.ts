import { blockProfile } from "@/test-utils/block-profile"
import { blockPaths } from "@/lib/site/paths"
import { beforeAll, describe, expect, test, vi } from "vitest"
import { blockAuthoringContractState } from "./authoringState"
import * as authoringState from "./authoringState"
import { digestLocalePublicationCandidate } from "../publishing/localeCandidate"
import {
  readBlockPresentationCatalog,
  resolveBlockPresentation,
  blockPresentationCatalogRevision,
  type BlockPresentationCatalog,
  type BlockPresentationEntry,
  type BlockPresentationRequest,
} from "./presentations"

let catalog: BlockPresentationCatalog
const hero = "hero"

beforeAll(async () => {
  catalog = await readBlockPresentationCatalog()
})

async function changedCatalog(
  changes: Partial<Omit<BlockPresentationCatalog, "revision">>
): Promise<BlockPresentationCatalog> {
  const next = { ...catalog, ...changes }
  return { ...next, revision: await blockPresentationCatalogRevision(next) }
}

function changedEntry(
  id: "default" | "centered",
  changes: Partial<
    Pick<
      BlockPresentationEntry,
      "state" | "installed" | "contractSha256" | "label"
    >
  >
) {
  const entries = catalog.entries.some((entry) => entry.type === hero && entry.id === id)
    ? catalog.entries
    : [...catalog.entries, { ...catalog.entries.find((entry) => entry.type === hero && entry.id === "default")!, id, label: "Test style" }]
  return changedCatalog({
    entries: entries.map((entry) =>
      entry.type === hero && entry.id === id ? { ...entry, ...changes } : entry
    ),
  })
}

function request(
  intent: "new-assignment" | "existing" | "historical",
  snapshot = catalog,
  presentationId?: string
): BlockPresentationRequest {
  return intent === "new-assignment"
    ? {
        type: hero,
        intent,
        presentationId,
        expectedCatalogRevision: snapshot.revision,
      }
    : { type: hero, intent, presentationId }
}

describe("owned source presentation catalog", () => {
  test("every installed Default carries its live descriptor digest", blockProfile([]), async () => {
    const descriptors = JSON.parse(blockAuthoringContractState().contracts)
    for (const type of catalog.installedTypes) {
      const digest = await digestLocalePublicationCandidate(JSON.stringify(descriptors[type]))
      expect(catalog.contractDigests[type]).toBe(digest)
      expect(catalog.entries.filter((entry) => entry.type === type)).toEqual([
        expect.objectContaining({ id: "default", contractSha256: digest }),
      ])
    }
    expect(JSON.parse(JSON.stringify(catalog))).toEqual(catalog)
    expect(Object.isFrozen(catalog)).toBe(true)
    expect(Object.isFrozen(catalog.entries[0])).toBe(true)
  })

  test("has deterministic revisions independent of map/entry ordering", blockProfile(["hero"]), async () => {
    expect((await readBlockPresentationCatalog()).revision).toBe(
      catalog.revision
    )
    const reordered = await changedCatalog({
      entries: [...catalog.entries].reverse(),
      installedTypes: [...catalog.installedTypes].reverse(),
      contractDigests: Object.fromEntries(
        Object.entries(catalog.contractDigests).reverse()
      ),
    })
    expect(reordered.revision).toBe(catalog.revision)
    const relabeled = await changedEntry("centered", { label: "Owner label" })
    expect(relabeled.revision).not.toBe(catalog.revision)
    expect(
      relabeled.entries.find((entry) => entry.id === "centered")?.contractSha256
    ).toBe(catalog.contractDigests[hero])
    expect(
      resolveBlockPresentation(
        relabeled,
        request("new-assignment", catalog, "centered")
      )
    ).toMatchObject({
      status: "refused",
      reason: "catalog-stale",
    })
  })

  test.each(["default"])(
    "accepts an active installed compatible Hero %s at the current revision", blockProfile(["hero"]),
    (id) => {
      for (const intent of [
        "new-assignment",
        "existing",
        "historical",
      ] as const)
        expect(
          resolveBlockPresentation(catalog, request(intent, catalog, id))
        ).toMatchObject({
          status: "resolved",
          type: hero,
          requestedId: id,
          resolvedId: id,
          legacyDefault: false,
          renderable: true,
          newAssignable: true,
        })
    }
  )

  test("live Default keeps omitted identity for new, existing and historical use", blockProfile(["hero"]), () => {
    for (const intent of ["new-assignment", "existing", "historical"] as const)
      expect(resolveBlockPresentation(catalog, request(intent))).toMatchObject({
        status: "resolved",
        requestedId: null,
        resolvedId: "default",
        legacyDefault: true,
      })
  })

  test("keeps the current default for every installed Type, including legacy absence", blockProfile(["rich-text"]), () => {
    for (const type of catalog.installedTypes) {
      expect(
        resolveBlockPresentation(catalog, { type, intent: "existing" })
      ).toMatchObject({
        status: "resolved",
        requestedId: null,
        resolvedId: "default",
        legacyDefault: true,
        newAssignable: true,
      })
      expect(
        resolveBlockPresentation(catalog, {
          type,
          intent: "new-assignment",
          presentationId: "default",
          expectedCatalogRevision: catalog.revision,
        })
      ).toMatchObject({ status: "resolved", newAssignable: true })
    }
    expect(
      resolveBlockPresentation(catalog, {
        type: "rich-text",
        intent: "new-assignment",
        presentationId: "centered",
        expectedCatalogRevision: catalog.revision,
      })
    ).toMatchObject({ status: "refused", reason: "presentation-missing" })
  })

  test.each(["new-assignment", "existing", "historical"] as const)(
    "handles archived identity for %s", blockProfile(["hero"]),
    async (intent) => {
      const archived = await changedEntry("centered", { state: "archived" })
      expect(
        resolveBlockPresentation(
          archived,
          request(intent, archived, "centered")
        )
      ).toMatchObject(
        intent === "new-assignment"
          ? {
              status: "refused",
              requestedId: "centered",
              reason: "presentation-archived",
            }
          : {
              status: "resolved",
              requestedId: "centered",
              resolvedId: "centered",
              renderable: true,
              newAssignable: false,
            }
      )
    }
  )

  test.each([
    {
      changes: { state: "unavailable" as const },
      reason: "presentation-unavailable",
    },
    { changes: { installed: false }, reason: "presentation-unavailable" },
    {
      changes: { contractSha256: "sha256:old-contract" },
      reason: "contract-incompatible",
    },
  ])(
    "refuses a new choice and discloses retained fallback for $reason/$changes", blockProfile(["hero"]),
    async ({ changes, reason }) => {
      const unavailable = await changedEntry("centered", changes)
      expect(
        resolveBlockPresentation(
          unavailable,
          request("new-assignment", unavailable, "centered")
        )
      ).toMatchObject({
        status: "refused",
        requestedId: "centered",
        reason,
      })
      for (const intent of ["existing", "historical"] as const) {
        expect(
          resolveBlockPresentation(
            unavailable,
            request(intent, unavailable, "centered")
          )
        ).toMatchObject({
          status: "fallback",
          requestedId: "centered",
          resolvedId: "default",
          reason,
          renderable: true,
          newAssignable: false,
        })
      }
    }
  )

  test.each(["new-assignment", "existing", "historical"] as const)(
    "preserves a missing identity for %s", blockProfile(["hero"]),
    (intent) => {
      expect(
        resolveBlockPresentation(
          catalog,
          request(intent, catalog, "retained-missing")
        )
      ).toMatchObject(
        intent === "new-assignment"
          ? {
              status: "refused",
              requestedId: "retained-missing",
              reason: "presentation-missing",
            }
          : {
              status: "fallback",
              requestedId: "retained-missing",
              resolvedId: "default",
              reason: "presentation-missing",
            }
      )
    }
  )

  test.each(["new-assignment", "existing", "historical"] as const)(
    "never conceals an absent Type for %s", blockProfile([]),
    async (intent) => {
      const absent = await changedCatalog({
        installedTypes: catalog.installedTypes.filter((type) => type !== hero),
      })
      expect(
        resolveBlockPresentation(absent, request(intent, absent, "centered"))
      ).toMatchObject({
        status: "refused",
        type: hero,
        requestedId: "centered",
        reason: "type-unavailable",
        renderable: false,
      })
    }
  )

  test.each(["missing", "unavailable", "incompatible"])(
    "refuses the whole retained decision when its fallback is %s", blockProfile(["hero"]),
    async (kind) => {
      const unavailable =
        kind === "missing"
          ? await changedCatalog({
              entries: catalog.entries.filter(
                (entry) => !(entry.type === hero && entry.id === "default")
              ),
            })
          : await changedEntry(
              "default",
              kind === "unavailable"
                ? { state: "unavailable" }
                : { contractSha256: "sha256:old-contract" }
            )
      expect(
        resolveBlockPresentation(
          unavailable,
          request("historical", unavailable, "retained-missing")
        )
      ).toMatchObject({
        status: "refused",
        requestedId: "retained-missing",
        reason: "fallback-unavailable",
        requestedReason: "presentation-missing",
        renderable: false,
      })
    }
  )

  test.each(["field-label", "default", "preview", "hint", "placeholder"])(
    "Default follows live descriptor %s edits without a pin",
    blockProfile(["hero"]),
    async (kind) => {
      const state = blockAuthoringContractState()
      const descriptors = JSON.parse(state.contracts)
      const descriptor = descriptors[hero]
      if (kind === "field-label")
        descriptor.primary.config.fields.description.config.label = "Changed label"
      if (kind === "default")
        descriptor.primary.default.description = "Changed default"
      if (kind === "preview")
        descriptor.preview.primary.description = "Changed preview"
      if (kind === "hint") descriptor.aiHint.purpose = "Changed purpose"
      if (kind === "placeholder")
        descriptor.primary.config.fields.description.config.placeholder =
          "Owner placeholder"
      const spy = vi
        .spyOn(authoringState, "blockAuthoringContractState")
        .mockReturnValue({ ...state, contracts: JSON.stringify(descriptors) })
      try {
        const changed = await readBlockPresentationCatalog()
        expect(changed.contractDigests[hero]).not.toBe(
          catalog.contractDigests[hero]
        )
        expect(
          changed.entries.find(
            (entry) => entry.type === hero && entry.id === "default"
          )?.contractSha256
        ).toBe(changed.contractDigests[hero])
        expect(
          resolveBlockPresentation(
            changed,
            request("existing", changed, "default")
          )
        ).toMatchObject({ status: "resolved", resolvedId: "default" })
        expect(
          resolveBlockPresentation(
            changed,
            request("existing", changed, "centered")
          )
        ).toMatchObject({
          status: "fallback",
          resolvedId: "default",
          reason: "presentation-missing",
        })
      } finally {
        spy.mockRestore()
      }
    }
  )

  test("requires an exact current revision rather than silently upgrading a new assignment", blockProfile(["hero"]), () => {
    expect(
      resolveBlockPresentation(catalog, {
        type: hero,
        intent: "new-assignment",
        presentationId: "centered",
        expectedCatalogRevision: "old",
      })
    ).toMatchObject({ status: "refused", reason: "catalog-stale" })
  })

  test.each(["", "../default", "Centered", "__proto__", "a".repeat(65)])(
    "refuses malformed identity %j", blockProfile(["hero"]),
    (presentationId) => {
      expect(
        resolveBlockPresentation(
          catalog,
          request("existing", catalog, presentationId)
        )
      ).toMatchObject({
        status: "refused",
        reason: "invalid-presentation-id",
      })
    }
  )

  test("prototype names cannot resolve to a presentation entry", blockProfile(["hero"]), () => {
    expect(
      resolveBlockPresentation(
        catalog,
        request("existing", catalog, "constructor")
      )
    ).toMatchObject({
      status: "fallback",
      requestedId: "constructor",
      reason: "presentation-missing",
      resolvedId: "default",
    })
  })

  test.each(["new-assignment", "existing", "historical"] as const)(
    "refuses a final newline in a %s identity rather than treating it as retained", blockProfile(["hero"]),
    (intent) => {
      expect(
        resolveBlockPresentation(catalog, request(intent, catalog, "default\n"))
      ).toMatchObject({
        status: "refused",
        reason: "invalid-presentation-id",
      })
    }
  )

  test("refuses a final newline in the catalog revision", blockProfile(["hero"]), () => {
    expect(
      resolveBlockPresentation(
        { ...catalog, revision: `${catalog.revision}\n` },
        request("existing")
      )
    ).toMatchObject({ status: "refused", reason: "catalog-unavailable" })
  })

  test.each(["new-assignment", "existing", "historical"] as const)(
    "refuses a missing catalog revision for %s", blockProfile(["hero"]),
    (intent) => {
      const malformed = {
        ...catalog,
        revision: undefined,
      } as unknown as BlockPresentationCatalog
      expect(
        resolveBlockPresentation(malformed, request(intent, malformed))
      ).toMatchObject({ status: "refused", reason: "catalog-unavailable" })
    }
  )

  test("refuses unsupported catalog versions and undefined operation intent", blockProfile(["hero"]), () => {
    expect(
      resolveBlockPresentation(
        { ...catalog, version: "old" } as unknown as BlockPresentationCatalog,
        request("existing")
      )
    ).toMatchObject({
      status: "refused",
      reason: "catalog-unavailable",
    })
    expect(
      resolveBlockPresentation(catalog, {
        type: hero,
      } as BlockPresentationRequest)
    ).toMatchObject({
      status: "refused",
      reason: "invalid-intent",
    })
  })
})

// The source-path map changes no catalog bytes or revision recipe: it gives the path that the tools use.
test("the catalog keeps the renderer path of each block and its revision", async () => {
  const current = await readBlockPresentationCatalog()
  const baseShape = { ...current, entries: current.entries.map((entry) => ({ ...entry, rendererSource: blockPaths(entry.type).renderer })) }
  expect(current.entries.map((entry) => entry.rendererSource)).toEqual(baseShape.entries.map((entry) => entry.rendererSource))
  expect(await blockPresentationCatalogRevision(baseShape)).toBe(current.revision)
})
