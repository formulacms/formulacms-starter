import { v } from "convex/values"
import type { Id } from "@/convex/_generated/dataModel"
import type { ImageField } from "@/convex/lib/blocks/fields"
import { boolean, datetime, image, richText, tags, text } from "@/convex/lib/blocks/primitives"
import { pageHeadingFields } from "@/convex/lib/contentTypes/perLanguageFields"
import type { ContentTypeDescriptor } from "@/convex/lib/contentTypes/types"

/** One value for all languages. */
const sharedFields = {
  // Visitors read the day. The hour decides which of two posts of one day comes first.
  date: datetime().optional().public(),
  tags: tags().optional().public(),
  // Only for the lists of posts: visitors never get it.
  featured: boolean({ label: "Featured", default: false }).optional(),
} as const

/** One value for each language. */
const localizedFields = {
  ...pageHeadingFields,
  title: text().public(),
  picture: image().optional().public(),
  shortText: text({ multiline: true }).optional().public(),
  text: richText({ profile: "full" }).optional().public(),
  metaTitle: text().optional().public(),
  metaDescription: text({ multiline: true }).optional().public(),
} as const

export const postContentType: ContentTypeDescriptor<
  typeof sharedFields,
  typeof localizedFields
> = {
  type: "post",
  label: { singular: "Post", plural: "Posts" },
  sharedFields,
  localizedFields,
  sharedValidator: v.object({
    date: sharedFields.date.validator,
    tags: sharedFields.tags.validator,
    featured: sharedFields.featured.validator,
  }),
  localizedValidator: v.object({
    heading: localizedFields.heading.validator,
    title: localizedFields.title.validator,
    picture: localizedFields.picture.validator,
    shortText: localizedFields.shortText.validator,
    text: localizedFields.text.validator,
    metaTitle: localizedFields.metaTitle.validator,
    metaDescription: localizedFields.metaDescription.validator,
  }),
  // The first word of the address: /blog/my-post and /fr/blogue/mon-article.
  routing: { pathPrefix: "blog", pathPrefixByLocale: { fr: "blogue" } },
  seo: { schemaOrgType: "Article", ogType: "article" },
  capabilities: {
    pageHeading: true,
    blockBody: false,
    revisions: true,
    scheduling: true,
    presence: true,
    requiresBodyContent: false,
    aiPageCreation: false,
  },
  referenceCard: (doc, locale) => {
    const { content, slug, status, date, tags, featured } = doc as {
      content?: Record<string, { title?: string; shortText?: string; picture?: ImageField }>
      slug?: string
      status?: string
      date?: string
      tags?: Id<"cmsTags">[]
      featured?: boolean
    }
    return {
      id: doc._id,
      type: "post",
      title: content?.[locale]?.title?.trim() || "Untitled post",
      href:
        status === "published" && slug
          ? `/${locale}/${locale === "fr" ? "blogue" : "blog"}/${slug}`
          : undefined,
      // What a list of posts shows on a card, and how it chooses the posts.
      date,
      shortText: content?.[locale]?.shortText,
      picture: content?.[locale]?.picture,
      tagIds: tags,
      featured,
    }
  },
}
