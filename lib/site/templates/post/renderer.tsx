import type { Infer } from "convex/values"
import {
  bindBlockFields,
  formatSiteDate,
  KitImage,
  PageHeading,
  RichText,
} from "@/components/block-kit"
import type { PureFormRendererProps } from "@/components/content-types/types"
import { group } from "@/convex/lib/blocks/primitives"
import { postContentType } from "./descriptor"

type SharedFields = Partial<Infer<typeof postContentType.sharedValidator>>
type LanguageFields = Partial<Infer<typeof postContentType.localizedValidator>>

const { picture, text } = postContentType.localizedFields
const kitFields = { primary: group({ picture, text }) }

/** The page of one post: the title, the date, the tags, the picture, the short text and the long text. */
export function PostRenderer({
  page,
  ctx,
  renderLocale,
  defaultLocale,
}: PureFormRendererProps) {
  const shared = page as SharedFields
  const post = (page.content?.[renderLocale] ??
    page.content?.[defaultLocale]) as LanguageFields | undefined
  if (!post) return null

  const fields = bindBlockFields(kitFields, { primary: post })
  // Without a date of its own, a post shows the day of its first publication.
  const date =
    shared.date ||
    (page.publishedAt ? new Date(page.publishedAt).toISOString() : "")
  // Only the names that visitors may read: a hidden tag has none here.
  const tags = (shared.tags ?? []).flatMap((id) => ctx.tagNames?.[id] ?? [])

  return (
    <article className="px-6 py-section [&_mark]:bg-mark-background [&_mark]:text-mark-foreground">
      <header className="mx-auto max-w-prose-content space-y-stack">
        <PageHeading
          ctx={ctx}
          outline={{ base: 1, pageHeading: post.heading }}
          className="font-public-heading text-display font-semibold text-balance text-on-surface"
        />
        {date && (
          <time
            dateTime={date}
            className="block text-caption text-on-surface-muted"
          >
            {formatSiteDate(
              date,
              { locale: renderLocale, timeZone: ctx.timeZone },
              { dateStyle: "long" }
            )}
          </time>
        )}
        {tags.length > 0 && (
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-caption text-on-surface-muted">
            {tags.map((name) => (
              <li key={name}>{name}</li>
            ))}
          </ul>
        )}
        <KitImage
          fields={fields}
          fieldPath="primary.picture"
          ctx={ctx}
          className="my-8 h-auto w-full"
          sizes="(min-width: 42rem) 42rem, 100vw"
          priority
        />
        {post.shortText && (
          <p className="text-lead whitespace-pre-line text-on-surface-muted">
            {post.shortText}
          </p>
        )}
      </header>
      <RichText
        fields={fields}
        fieldPath="primary.text"
        ctx={ctx}
        className="mx-auto mt-8 max-w-prose-content"
      />
    </article>
  )
}
