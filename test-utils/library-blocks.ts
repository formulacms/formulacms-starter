// Only the files that exist: a release can come without one of these blocks.
const files = import.meta.glob<Record<string, unknown>>([
  "../convex/lib/blocks/{hero,richText,contactForm}.ts",
  "../components/blocks/{hero,rich-text,contact-form}.tsx",
])

/** The file of formulacms for Hero, Rich text or Contact form, also where the site owner has a copy of their own in site/. */
export const libraryBlock = (path: string) => files[`../${path}`]!()
