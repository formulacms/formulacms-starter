import { asFixtureCards, fixtureCardsDef, fixtureAsBlock, type FixtureCardsBlock } from "@/test-utils/fixture-blocks"
vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  const fixtures = await import("@/test-utils/fixture-blocks")
  Object.assign(fixtures.fixtureCardsDef, {
    labels: { en: { label: "Cards" }, fr: { label: "Cartes" } },
    fieldLabels: {
      "primary.heading": { en: "Heading", fr: "Titre" },
      "items.title": { en: "Title", fr: "Titre" },
      "items.body": { en: "Body", fr: "Texte" },
    },
  })
  return withFixtureBlocks(await importOriginal())
})
import { vi } from "vitest"
import { blockProfile } from "@/test-utils/block-profile"
import { expect, test } from "vitest"
import {
  blockDefs,
  type HeroBlock,
  type Block,
} from "@/convex/lib/blocks"
import { EMPTY_PM_DOC, PLACEHOLDER_IMAGE_URL } from "@/convex/lib/blocks/primitives"
import { mergeBlockText, blockHasContent } from "./block-editor-text"

function hero(id: string, buttonId: string, label: string): HeroBlock {
  return {
    id,
    type: "hero",
    enabled: true,
    primary: {
      eyebrow: "",
      eyebrowLinkLabel: "",
      eyebrowLink: { type: "none" },
      description: EMPTY_PM_DOC,
      image: { url: PLACEHOLDER_IMAGE_URL },
    },
    items: [
      {
        id: buttonId,
        label,
        link: { type: "none" },
        variant: "primary",
        withIcon: false,
        enabled: true,
      },
    ],
  }
}

test("whole-block copy replaces button copy without replacing its identity", blockProfile([]), () => {
  const target = hero("target-block", "target-button", "Target label")
  const source = hero("source-block", "source-button", "Source label")
  const changed = mergeBlockText(
    target,
    source,
    blockDefs[target.type].primary,
    "copy"
  ) as HeroBlock

  expect(changed.items[0]).toEqual(
    expect.objectContaining({ id: "target-button", label: "Source label" })
  )
})

test.each(["translate", "write"] as const)(
  "whole-block %s replaces button copy without replacing its identity", blockProfile([]),
  (mode) => {
    const target = hero("target-block", "target-button", "Target label")
    const source = hero("source-block", "source-button", "Source label")
    const changed = mergeBlockText(
      target,
      source,
      blockDefs[target.type].primary,
      mode
    ) as HeroBlock

    expect(changed.items[0]).toEqual(
      expect.objectContaining({ id: "target-button", label: "Source label" })
    )
  }
)

test("whole-block merge keeps a source-only button and its producer identity", blockProfile([]), () => {
  const target = hero("target-block", "target-button", "Target label")
  const source = hero("source-block", "source-button", "Source label")
  source.items.push({
    id: "generated-button",
    label: "Generated label",
    link: { type: "none" },
    variant: "primary",
    withIcon: false,
    enabled: true,
  })

  const changed = mergeBlockText(
    target,
    source,
    blockDefs[target.type].primary,
    "write"
  ) as HeroBlock

  expect(changed.items[1]).toEqual(
    expect.objectContaining({
      id: "generated-button",
      label: "Generated label",
    })
  )
})

test("button identity alone does not count as editor-authored copy", blockProfile([]), () => {
  const target = hero("target-block", "target-button", "")

  expect(blockHasContent(target, blockDefs[target.type].primary)).toBe(false)
})

test("hero delegates its title to the page Heading", blockProfile([]), () => {
  const fields = (
    blockDefs["hero"].primary.config as {
      fields: Record<string, { kind: string; config: Record<string, unknown> }>
    }
  ).fields

  expect(fields).not.toHaveProperty("title")
  expect(blockDefs["hero"].opensPage).toBe(true)
})

test("block text merge projects a registered item title and preserves itemId", blockProfile([]), () => {
  const title = JSON.stringify({
    type: "doc",
    content: [
      {
        type: "heading",
        attrs: { level: 3 },
        content: [{ type: "text", text: "New label" }],
      },
    ],
  })
  const target: FixtureCardsBlock = {
    id: "contact",
    type: "fixture-cards",
    enabled: true,
    primary: { heading: "Contact" },
    items: [{ itemId: "stable", title: "Old label", body: "hello@example.com" }],
  }
  const source: FixtureCardsBlock = {
    ...target,
    items: [{ itemId: "stable", title: title, body: "hello@example.com" }],
  }
  const result = mergeBlockText(fixtureAsBlock(target), fixtureAsBlock(source), fixtureCardsDef.primary)
  if ((result.type as string) !== "fixture-cards")
    throw new Error("Contact form merge must preserve the block type")
  expect(asFixtureCards(result).items[0]).toEqual({
    itemId: "stable",
    title: title,
    body: "hello@example.com",
  })
})
