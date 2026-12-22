import { describe, expect, test, vi } from "vitest"
import { validate } from "convex-helpers/validators"
import { blockDefinitionProblems } from "@/convex/lib/definitions/blocks"
import { createSampleBlock } from "@/convex/lib/blocks/sample"
import { validateBlocksRichText } from "@/convex/lib/blocks/validate"
import * as registry from "@/convex/lib/blocks"
import {
  FIXTURE_BLOCK_DEFS,
  FIXTURE_BUTTONS_TYPE,
  FIXTURE_CARDS_TYPE,
  asFixtureCards,
  fixtureButtonsDef,
  fixtureButtonsType,
  fixtureCardsDef,
  fixtureCardsType,
  withFixtureBlocks,
} from "./fixture-blocks"

vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { withFixtureBlocks } = await import("./fixture-blocks")
  return withFixtureBlocks(await importOriginal())
})

describe("test-only fixture blocks", () => {
  test("pass the real load-time descriptor check", () => {
    expect(
      blockDefinitionProblems({
        definitions: {
          [FIXTURE_CARDS_TYPE]: fixtureCardsDef,
          [FIXTURE_BUTTONS_TYPE]: fixtureButtonsDef,
        },
      })
    ).toEqual([])
    expect(
      blockDefinitionProblems({
        definitions: { ...registry.blockDefs },
      })
    ).toEqual([])
  })

  test("samples and defaults pass the real validators", () => {
    for (const type of [fixtureCardsType, fixtureButtonsType]) {
      const sample = createSampleBlock(type)
      expect(validate(FIXTURE_BLOCK_DEFS[type]!.validator, sample)).toBe(true)
      expect(validate(registry.blockValidator, sample)).toBe(true)
      expect(validate(registry.installedBlockValidator, sample)).toBe(true)
      expect(() => validateBlocksRichText([sample])).not.toThrow()
      expect(
        validate(registry.installedBlockValidator, registry.createDefaultBlock(type))
      ).toBe(true)
    }
    const cards = asFixtureCards(createSampleBlock(fixtureCardsType))
    expect(cards.items).toHaveLength(3)
    expect(Object.keys(cards.items[0]!)).toEqual(["icon", "title", "body"])
  })

  test("the mocked registry reads the fixtures everywhere", () => {
    expect(registry.REGISTERED_BLOCK_TYPES).toContain(FIXTURE_CARDS_TYPE)
    expect(registry.INSTALLED_BLOCK_TYPES).toContain(FIXTURE_BUTTONS_TYPE)
    expect(registry.activeBlockTypes([FIXTURE_CARDS_TYPE])).not.toContain(
      FIXTURE_CARDS_TYPE
    )
    expect(registry.readBlockDefinition(FIXTURE_CARDS_TYPE)).toBe(fixtureCardsDef)
    expect(registry.readInstalledBlockDefinition(FIXTURE_CARDS_TYPE)).toBe(
      fixtureCardsDef
    )
  })

  test("a readable-only registration stays out of the installed set", async () => {
    const actual = await vi.importActual<typeof registry>("@/convex/lib/blocks")
    const readable = withFixtureBlocks(actual, { installed: false })
    const sample = createSampleBlock(fixtureCardsType)
    expect(readable.REGISTERED_BLOCK_TYPES).toContain(FIXTURE_CARDS_TYPE)
    expect(readable.INSTALLED_BLOCK_TYPES).not.toContain(FIXTURE_CARDS_TYPE)
    expect(readable.readBlockDefinition(FIXTURE_CARDS_TYPE)).toBe(fixtureCardsDef)
    expect(readable.readInstalledBlockDefinition(FIXTURE_CARDS_TYPE)).toBeUndefined()
    expect(validate(readable.blockValidator, sample)).toBe(true)
    expect(validate(readable.installedBlockValidator, sample)).toBe(false)
    expect(() => readable.createDefaultBlock(fixtureCardsType)).toThrow(
      /not installed/
    )
  })
})
