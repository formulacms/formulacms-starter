import { describe, expect, it } from "vitest"
import { v } from "convex/values"
import { boolean, number, text } from "../blocks/primitives"
import type { ContentTypeDescriptor } from "./types"
import {
  buildInitialLocalizedContent,
  copyDescriptorSharedFields,
  descriptorDefaults,
  parseDescriptorSharedFieldPatch,
} from "./writeShapes"

const sharedFields = {
  venue: text(),
  featured: boolean({ default: false }).optional(),
} as const
const localizedFields = {
  title: text(),
  summary: text({ multiline: true }).optional(),
} as const

const eventDescriptor = {
  type: "event",
  label: { singular: "Event", plural: "Events" },
  sharedFields,
  localizedFields,
  sharedValidator: v.object({
    venue: sharedFields.venue.validator,
    featured: sharedFields.featured.validator,
  }),
  localizedValidator: v.object({
    title: localizedFields.title.validator,
    summary: localizedFields.summary.validator,
  }),
  routing: { pathPrefix: "events" },
  capabilities: {
    aiPageCreation: false,
    pageHeading: false,
    blockBody: true,
    revisions: true,
    scheduling: true,
    presence: true,
    requiresBodyContent: false,
  },
  referenceCard: (doc) => ({
    id: doc._id,
    type: "event",
    title: "Event",
  }),
} satisfies ContentTypeDescriptor<typeof sharedFields, typeof localizedFields>

describe("descriptor-driven write shapes", () => {
  it("materializes defaults and builds a block-body locale without type branches", () => {
    expect(descriptorDefaults(eventDescriptor.sharedFields)).toEqual({
      venue: "",
      featured: false,
    })
    expect(
      buildInitialLocalizedContent(
        eventDescriptor,
        { en: { title: "Launch", blocks: [] } },
        "en",
        "Ignored"
      )
    ).toEqual({
      en: {
        title: "Launch",
        blocks: [],
      },
    })
  })

  it("copies and decodes arbitrary descriptor shared fields", () => {
    expect(
      copyDescriptorSharedFields(eventDescriptor, {
        venue: "Hall A",
        featured: true,
        unrelated: "drop me",
      })
    ).toEqual({ venue: "Hall A", featured: true })

    expect(
      parseDescriptorSharedFieldPatch(
        eventDescriptor,
        JSON.stringify({ venue: "Hall B", featured: null })
      )
    ).toEqual({ venue: "Hall B", featured: null })
  })

  it("rejects undeclared, excluded, and empty required fields", () => {
    expect(() =>
      parseDescriptorSharedFieldPatch(
        eventDescriptor,
        JSON.stringify({ productSku: "not an event field" })
      )
    ).toThrow('Shared field "productSku" is not declared')

    expect(() =>
      parseDescriptorSharedFieldPatch(
        eventDescriptor,
        JSON.stringify({ featured: true }),
        new Set(["featured"])
      )
    ).toThrow('Shared field "featured" must use its dedicated mutation')

    expect(() =>
      parseDescriptorSharedFieldPatch(
        eventDescriptor,
        JSON.stringify({ venue: "" })
      )
    ).toThrow('Required shared field "venue" cannot be empty')
  })

  it("writes a required field's default on create instead of leaving it absent", () => {
    // `createPage` seeds shared fields with `includeOptional: false`, so an
    // optional field is skipped even when it has a default. A required field
    // with a default reaches the row, so "no value given" has one meaning.
    const fields = {
      seats: number({ default: 0 }),
      note: text().optional(),
    }
    const created = descriptorDefaults(fields, { includeOptional: false })
    expect(created.seats).toBe(0)
    expect(created).not.toHaveProperty("note")
  })
})
