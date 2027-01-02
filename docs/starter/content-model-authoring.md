# Content-model authoring

formulacms ships examples, not a closed catalog. Site owners can add any
domain-specific content type or Block Type their project needs through
reviewable code changes.

## Choose the model first

Create a content type when an item needs at least one of:

- its own URL;
- reuse where edits must propagate;
- set queries such as sorting, filtering, pagination, search, or feeds;
- an independent publication or permission lifecycle.

Otherwise, keep the content in a Block. Menus, redirects, settings, users,
media, and form submissions are system structures rather than content types.

## Page URLs

Each language has its own URL identifier. It follows the Heading until the
page is first published in that language. After that, only editing the URL
identifier changes it, even after withdrawing that language's publication.
Clearing an identifier before its first publication links it to the Heading
again; clearing it after publication does not.

Save cleans up a newly edited identifier: `About Us!` becomes `about-us`, and
`À propos` becomes `a-propos`. An existing identifier stays unchanged when you
save other fields. Typed identifiers in non-Latin scripts keep their existing
light cleanup instead of becoming an automatically generated identifier.

Languages remain independent: French can use the same identifier as English,
or a different one. The Parent page is shared, but each language's URL uses
that language's published parent segments and identifier. A non-default
language also has its language prefix; the home page uses `/` in the default
language.

The read-only **URL** field shows the currently reachable published URL in
the language being edited. It is empty when that language is not published
or the page is unavailable publicly. Draft edits keep showing the existing
live URL until publication. Parent page and button page choices show the
target's published URL in the edited language, or **(not published)**. These
lists use the published path of an active page in an enabled language; the
URL field additionally checks that public delivery can currently reach it.

Publishing a changed parent URL or moving a page to another parent also moves
its published descendants in that language. Publish lists affected pages first.
The move uses their published content, preserves their working drafts, and runs
in the background. Until a child moves, its old URL remains live; afterwards it
redirects to the new URL.

One Publish moves one language and supports up to 100 published descendants,
depth 5 and a single resulting moved candidate up to 512 KiB, including its
URL and ancestry metadata. Deeper trees and chains of large pages have not
been verified. If a longer URL makes a candidate larger than this limit, that child
and its descendants keep their old URLs without a partial snapshot; the other
pages move and the editor shows an error with **Try again**.

If another page takes a destination during the move, affected pages keep their
old URLs and the editor shows the failure. Open the page using the address,
free it, and choose **Try again**.

## Create a content type

There are two ways: from a JSON file with one command, or by hand. The command
is quicker. Both change files in `site/`, and in both cases you restart
`pnpm dev` at the end: stop it with Ctrl+C, then start it again. Until then, the
admin can show raw label keys, such as `sidebar.contentType.<type>.plural`,
instead of the new type's labels.

### From a JSON file

Write a JSON file, for example `my-type.json`. Event is only an example here:

```json
{
  "type": "event",
  "labels": {
    "en": { "singular": "Event", "plural": "Events" },
    "fr": { "singular": "Événement", "plural": "Événements" }
  },
  "routing": { "pathPrefix": "events" },
  "capabilities": {
    "blockBody": true,
    "revisions": true,
    "scheduling": true,
    "presence": true,
    "requiresBodyContent": false
  },
  "sharedFields": {
    "startsAt": { "kind": "datetime", "public": true },
    "venue": {
      "kind": "relation",
      "optional": true,
      "public": true,
      "config": { "pageTypes": ["page"] }
    }
  },
  "localizedFields": {
    "title": { "kind": "text", "public": true },
    "summary": {
      "kind": "text",
      "optional": true,
      "public": true,
      "config": { "multiline": true }
    }
  },
  "referenceCard": {
    "title": { "scope": "localized", "field": "title" },
    "subtitle": { "scope": "localized", "field": "summary" }
  },
  "seo": { "schemaOrgType": "Event", "ogType": "website" }
}
```

- `labels` needs every language of the admin: `en` and `fr`.
- `routing` gives each item its own address, here `/events/...`. Such a type
  gets a Heading by itself. Do not add `heading` to the file. It also gets
  `title`, `metaTitle` and `metaDescription`; the plain `title` for lists and
  cards comes from the Heading. A page may stand at `/events`, and other pages
  under it, such as `/events/about`: each address has one holder. Words that
  formulacms uses itself, such as `admin` or a language code, are refused.
- The first word can differ in each language. Write only the languages that
  differ; the others use `pathPrefix`:

  ```json
  "routing": { "pathPrefix": "blog", "pathPrefixByLocale": { "fr": "blogue" } }
  ```

  One entry then stands at `/blog/my-post` and `/fr/blogue/mon-article`. For a
  type that you have already, add the same to `routing` in its `descriptor.ts`:
  `routing: { pathPrefix: "blog", pathPrefixByLocale: { fr: "blogue" } }`. An
  entry that is public keeps its address until you publish that language again;
  then its old address leads to the new one. Two types cannot have the same word
  in one language. Use small letters without accents, numbers and hyphens.
- Without `routing`, the type has no address. It then needs a `title` text
  field in `localizedFields` that is not optional.
- `referenceCard` says which fields stand on the card of the item, when a page
  points to it.
- Fields use the same kinds as blocks: text, rich text, image, link, boolean,
  select, number, date, datetime, geopoint, embed, table, relation, group and
  list. A content type can also have `tags`: the owner types them on the
  entry, with a name for each language. The renderer reads their names from
  `ctx.tagNames`; a tag without a name there is hidden from visitors.
- A boolean and a number need a start value: `"config": { "default": false }` or
  `"config": { "default": 0 }`.
- A field stays private until you add `"public": true`. Do that only when
  visitors, search and exports may see it.
- The page of a type with an address and blocks shows the Heading and the
  blocks. To show the type's own fields there too, add `"renderer": "custom"`:
  the command then also writes `site/content-types/<type>/renderer.tsx`.
- A type with an address but without blocks (`"blockBody": false`) always gets
  that `renderer.tsx`; you do not have to ask for it. A type without an address
  gets one only with `"renderer": "custom"`.

Look at the result first, then make the type:

```sh
pnpm content-type:new -- --spec my-type.json --dry-run
pnpm content-type:new -- --spec my-type.json
```

The command only makes new types. It writes the fields, the entry in
`site/content-types.manifest.json`, the labels and the generated files. It never
changes a type that exists.

If a run stops part way, the next run refuses and `pnpm check:factories`
fails until you run `pnpm content-type:new -- --recover`. Recovery removes
the half-created type, keeps each file you changed after the run and names
it.

### Write a content type by hand

1. Write the fields in `site/content-types/<type>/descriptor.ts`. Use the
   `page` file beside it as the model. Every type needs a localized
   `title` text field that is not optional. For `page`, that title is the
   page name: it stands in lists, menus and the browser tab, and is never
   printed on the page. Another type with its own address can have a Heading:
   it enables `pageHeading` and spreads `pageHeadingFields` from
   `convex/lib/contentTypes/perLanguageFields.ts` into its localized fields.
   Derive its validator from those fields; never declare `heading` again.
2. Add its entry to `site/content-types.manifest.json`. In the same entry, fill
   `labels` for `en` and `fr`, each with `singular` and `plural`.
3. Run `pnpm content-types:sync`. It writes the generated files from that list.

### Finish the type

Add what your type really needs: its own queries or indexes, its own page
layout, rules for deletion, migrations, first content and tests. The
`renderer.tsx` from the command is a start: it lists the public fields and names
in a TODO those that it leaves out. When you write a type with an address but
without blocks by hand, write its `renderer.tsx` too.

A type with `pageHeading` has a Heading and a Title in each language. The page
prints the Heading as an h1; it supports emphasis. The shipped `page`
type has no Heading: its h1 is the block title or text heading that the site
owner sets to H1. Title (`metaTitle`) is the optional browser
tab and search title; an empty Title uses “Heading | Site name”,
or “Page name | Site name” for `page`. When you write a type by hand, declare
`metaTitle` yourself: `pageHeadingFields` does not hold it.

The default public page of a new type with an address shows its Heading and
blocks. A `renderer.tsx` of your own, for a type with blocks, resolves the
outline in `page` mode with `pageHeading`, and uses the shared `PageHeading`
host when `outline.hostRendersHeading` is true. It passes that same outline to
`BlockList`. Never write a separate `<h1>{content.title}</h1>`.

To give a type that exists already its own page layout, use the `page` type as the model: write a file like `site/content-types/page/renderer.tsx`, set `renderer`, `rendererModule` and `rendererExport` in the type's entry in `site/content-types.manifest.json` as the `page` entry does (a type without blocks sets `renderer` to `custom-pure-form` instead of `custom-block-body`), then run `pnpm content-types:sync` and `pnpm typecheck`.

### Check the type

```sh
pnpm exec convex codegen --typecheck disable
pnpm content-types:sync -- --check
pnpm typecheck
pnpm lint
```

The first command writes the TypeScript types of your data again.

Then run `pnpm content-type:verify -- <type>`. It checks the fields, the labels,
the address and the generated files. It only warns when two types have similar
fields or when there are more than twelve types.

## Change Post, or add it to an older site

A new site has the content type Post. A post stands at `/blog/my-post` and
`/fr/blogue/mon-article`. It has a Heading, a date, a picture, a short text and
one long text. Its files are yours, and an update never changes them:

- `site/content-types/post/descriptor.ts`: the fields and the first word of the
  address;
- `site/content-types/post/renderer.tsx`: the page that visitors see;
- the entry `post` in `site/content-types.manifest.json`: its names in the admin.

**Change the look.** Edit `renderer.tsx`. With `pnpm dev` running, the page
follows when you save the file. The colours and fonts come from
`site/styles/tokens.css` and `site/fonts.ts`.

**Add a field.** This adds the name of a track, one for each language:

1. In `descriptor.ts`, add two lines, each under the line of `shortText`:

   ```ts
   track: text().optional().public(),
   ```

   ```ts
   track: localizedFields.track.validator,
   ```

2. In `site/content-types.manifest.json`, add `"track"` to `localizedFieldKeys`
   of the entry `post`.
3. In `renderer.tsx`, show it where you want it:

   ```jsx
   {post.track && <p className="text-on-surface-muted">{post.track}</p>}
   ```

4. Run `pnpm content-types:sync` and `pnpm content-type:verify -- post`.

For one value for all languages, use `sharedFields`, `sharedValidator` and
`sharedFieldKeys` in place of the localized ones, and read it from `shared`.
Keep `.optional()`: the posts that you have do not have the field yet.

**Another name for a field, or no such field.** The editor makes the name of a
field from the code: `shortText` shows as "Short Text". Change such a name, or
take a field out of `descriptor.ts`, only while no entry has words in it. This is
so for every content type. When an entry has words in that field:

- the editor cannot open an entry that is published ("Something went wrong");
- with a saved draft, or with a field for all languages, `pnpm dev` says
  `Schema validation failed` and the site keeps the old fields. The editor opens,
  but do not save there: a Save takes the old words out of the draft.

In both cases put the old name back. The words are there again, as long as
nobody saved the entry in between. To stop showing a field that is in use, take
it out of `renderer.tsx` only.

**Add Post to an older site.** An update does not add it: `pnpm dev` only says
`Available, not copied: post`. When you have a type named `post` already, keep
yours and do not copy these files. To have it:

1. Copy the two files:

   ```sh
   mkdir -p site/content-types/post
   cp -n lib/site/templates/post/descriptor.ts lib/site/templates/post/renderer.tsx site/content-types/post/
   ```

   `cp` on Linux can warn that `-n` is not portable. A file that is there is kept.

2. Copy everything in `lib/site/templates/post/content-type.json` into the list
   `contentTypes` in `site/content-types.manifest.json`, as a new entry after a
   comma.
3. Run `pnpm content-types:sync` and `pnpm content-type:verify -- post`, then
   stop `pnpm dev` and start it again.

When a content type of yours already uses the word `blog` or `blogue`, choose
other words first: change `pathPrefix` and `pathPrefixByLocale` in
`descriptor.ts`, the same words in `href` at the end of that file, and
`pathPrefix` in the new entry.

## Show your entries in a list

A list in a block can take its rows from the entries of a content type with an
address. It reads them from `referenceCard`, at the end of `descriptor.ts`. An
update does not change your files, so an older type, and a Post that you copied
earlier, need these values once. Add the ones that you have fields for; here the
fields are named `date`, `summary`, `photo`, `tags` and `featured`:

```ts
// at the top of the file
import type { Id } from "@/convex/_generated/dataModel"
import type { ImageField } from "@/convex/lib/blocks/fields"

// in referenceCard, above "return"
const entry = doc as {
  content?: Record<string, { summary?: string }>
  date?: string
  photo?: ImageField
  tags?: Id<"cmsTags">[]
  featured?: boolean
}

// in what it returns, after id, type, title and href
date: entry.date,
shortText: entry.content?.[locale]?.summary,
picture: entry.photo,
tagIds: entry.tags,
featured: entry.featured,
```

- `date` puts the newest entry first. A `datetime()` field gives a day with hour
  and minute. A `date()` field gives a day only: it counts as 00:00 of that day in
  the time zone of the site (**Settings**). Without a date, the moment of the
  first publication counts. It also decides between two entries with the same date.
- Visitors get a value only when its field is `.public()`. `featured` can stay
  private: it chooses and orders, and is never shown.

Entries that are published already keep their old place until you publish them
again. To do all of them at once after a change of `referenceCard`, run this, and
add `--prod` for your live site:

```sh
npx convex run lib/publishing/listRowsBackfill:restartListRows
```

**Choose the entries in code.** Your own query can ask for the same entries, for
example three with a tag of this one:

```ts
// convex/related.ts
import { v } from "convex/values"
import { query } from "./_generated/server"
import { readPosts } from "./site/posts"

export const forPost = query({
  args: { pageId: v.id("pages"), locale: v.string() },
  handler: (ctx, { pageId, locale }) =>
    readPosts(ctx, { type: "post", locale, sameTagsAs: pageId, count: 3 }),
})
```

It gives only what visitors may see, newest first, at most 12. Without
`sameTagsAs` it takes `tagId` and `show`: `"newest"`, `"featuredFirst"` or
`"featuredOnly"`.

## Create a Block Type

First look at the blocks that you have. Reuse one only when its job and its
fields are the same: see [Block Type reuse triage](block-reuse-triage.md).
Otherwise make a new one, in the admin or by hand. Both ways make the same
files, in `site/blocks/<type>/`.

### In the admin

While `pnpm dev` runs, open **Settings**, **Blocks** and select **Add block**.
[Authoring Blocks](../../README.md#authoring-blocks) in the README gives each
step, and says how to copy a block without AI.

### Write a block by hand

This example makes a block with one line of text, "Opening hours". Its type is
`opening-hours`. The names in the code must follow the type: `openingHoursDef`,
`openingHoursBlock`, `OpeningHoursBlock` and the component `OpeningHours`. Do
not copy the files of Rich text by hand, because its component has a special
name. **Duplicate** in the admin gives a copy the right names.

1. Write the fields in `site/blocks/opening-hours/descriptor.ts`:

   ```ts
   import { v, type Infer } from "convex/values"
   import { group, text } from "@/convex/lib/blocks/primitives"

   const primary = group({ hours: text() })

   export const openingHoursDef = {
     type: "opening-hours" as const,
     labels: {
       en: { label: "Opening hours", description: "Shows when you are open." },
       fr: { label: "Horaires", description: "Indique quand vous êtes ouvert." },
     },
     primary,
     validator: v.object({
       id: v.string(),
       type: v.literal("opening-hours"),
       enabled: v.boolean(),
       primary: primary.validator,
     }),
     preview: { primary: { hours: "Open today, 9:00 to 17:00" } },
     aiHint: {
       purpose: "Shows when the place is open.",
       fields: "[hours]\nOne short line.\n[/hours]",
     },
   }
   export const openingHoursBlock = openingHoursDef.validator
   export type OpeningHoursBlock = Infer<typeof openingHoursBlock>
   ```

   `labels` needs `en` and `fr`. `preview` is the sample that the Block editor
   shows. `aiHint` tells the AI features what the block is for.

2. Write the HTML in `site/blocks/opening-hours/renderer.tsx`:

   ```tsx
   import { bindBlockFields, Text } from "@/components/block-kit"
   import type { BlockRenderContext } from "@/lib/blocks/links"
   import { openingHoursDef, type OpeningHoursBlock } from "./descriptor"

   export function OpeningHours({ block, ctx }: { block: OpeningHoursBlock; ctx?: BlockRenderContext }) {
     const fields = bindBlockFields(openingHoursDef, block)
     return (
       <section className="mx-auto max-w-prose-content">
         <Text fields={fields} fieldPath="primary.hours" ctx={ctx} />
       </section>
     )
   }
   ```

3. Add the block to the list `blocks` in `site/blocks.manifest.json`:

   ```json
   {
     "type": "opening-hours",
     "label": "Opening hours",
     "description": "Shows when you are open.",
     "icon": "Clock",
     "group": "body-copy",
     "origin": "user",
     "admission": { "exempt": [] }
   }
   ```

   Every line is needed. `icon` is the name of a Lucide icon. `group` is one of
   `heroes`, `cta`, `faq`, `features`, `forms`, `body-copy` and `misc`. Keep
   `origin` and `admission` as they are here.

4. Run `pnpm blocks:sync`. It adds the block to the generated files.
5. Restart `pnpm dev`: stop it with Ctrl+C, then start it again. Until it
   restarts, **Blocks** can leave the block out and `/block-sim/opening-hours`,
   the page that shows the block alone, can answer 404.
6. Run the checks:

   ```sh
   pnpm blocks:sync --check
   pnpm check:blocks:coverage
   pnpm typecheck
   pnpm lint
   ```

7. Open the block in **Settings**, **Blocks**. Add it to a page and publish the
   page. Then commit all changes.

For a block with data of its own, such as bookings, see
[Show it in a block](site-folder.md#show-it-in-a-block). For an animation, a
carousel or a script, see
[Scripts and animations](site-folder.md#scripts-and-animations).

### Make a form by hand

A form is a block with questions. Write the questions once, in `inputs` of the
descriptor. The browser check, the check on the server, the Inbox and the email
all read them there. The Contact form in `site/blocks/contact-form/` is such a
block too: you can change it, or use **Duplicate** in the admin and start from
the copy. This is not true for a Contact form that your site keeps from before
0.7.0: it has no `inputs`, and **Duplicate** refuses it. The section 0.7.0 in
`CHANGELOG.md` shows how to take the new one. Visitors see a form only when the
modules Email, Inbox and Form are on.

This example asks for a name, an email address and a day. Start with the steps of
[Write a block by hand](#write-a-block-by-hand), with the type `visit-request`.

1. In `descriptor.ts`, write the questions and take their texts into the fields:

   ```ts
   import { v, type Infer } from "convex/values"
   import { inputTexts } from "@/convex/lib/blocks/formInputs"
   import { group, text } from "@/convex/lib/blocks/primitives"

   const inputs = {
     name: { kind: "text", required: true, autocomplete: "name" },
     email: { kind: "email", required: true, autocomplete: "email" },
     day: { kind: "date", earliest: "today" },
   } as const

   const primary = group({ ...inputTexts(inputs), sendText: text() })

   export const visitRequestDef = {
     type: "visit-request" as const,
     requiresModule: "form" as const,
     inputs,
     labels: {
       en: { label: "Visit request", description: "Asks for a day to visit." },
       fr: { label: "Demande de visite", description: "Demande un jour de visite." },
     },
     primary,
     validator: v.object({
       id: v.string(),
       type: v.literal("visit-request"),
       enabled: v.boolean(),
       primary: primary.validator,
     }),
     preview: {
       primary: { nameLabel: "Name", emailLabel: "Email", dayLabel: "Day", sendText: "Send" },
     },
     aiHint: {
       purpose: "A form that asks for a day to visit.",
       fields: "[sendText]\nThe words of the button.\n[/sendText]",
     },
   }
   export const visitRequestBlock = visitRequestDef.validator
   export type VisitRequestBlock = Infer<typeof visitRequestBlock>
   ```

   `inputTexts` makes the text fields of each question: `nameLabel`, `nameHelp`
   and `namePlaceholder`. The owner writes them on the page, in each language.
   A question without a label is not shown.

2. In `renderer.tsx`, draw the form with `KitForm` and each question with
   `KitInput`. The `id` of an input is the id of the block, a `-` and its name:

   ```tsx
   import { bindBlockFields, KitForm, KitInput, Text } from "@/components/block-kit"
   import type { BlockRenderContext } from "@/lib/blocks/links"
   import { visitRequestDef, type VisitRequestBlock } from "./descriptor"

   export function VisitRequest({ block, ctx }: { block: VisitRequestBlock; ctx: BlockRenderContext }) {
     const fields = bindBlockFields(visitRequestDef, block)
     return (
       <section className="mx-auto max-w-prose-content">
         <KitForm fields={fields} ctx={ctx} className="grid gap-4">
           <label htmlFor={`${block.id}-name`}><Text fields={fields} fieldPath="primary.nameLabel" ctx={ctx} /></label>
           <KitInput fields={fields} ctx={ctx} name="name" className="rounded border border-input p-2" />
           <Text id={`${block.id}-name-help`} fields={fields} fieldPath="primary.nameHelp" ctx={ctx} />
           <label htmlFor={`${block.id}-email`}><Text fields={fields} fieldPath="primary.emailLabel" ctx={ctx} /></label>
           <KitInput fields={fields} ctx={ctx} name="email" className="rounded border border-input p-2" />
           <Text id={`${block.id}-email-help`} fields={fields} fieldPath="primary.emailHelp" ctx={ctx} />
           <label htmlFor={`${block.id}-day`}><Text fields={fields} fieldPath="primary.dayLabel" ctx={ctx} /></label>
           <KitInput fields={fields} ctx={ctx} name="day" className="rounded border border-input p-2" />
           <Text id={`${block.id}-day-help`} fields={fields} fieldPath="primary.dayHelp" ctx={ctx} />
           <button type="submit" className="rounded bg-primary p-2 text-primary-foreground">
             <Text fields={fields} fieldPath="primary.sendText" ctx={ctx} />
           </button>
         </KitForm>
       </section>
     )
   }
   ```

3. Run `pnpm check:factories`. It stops and prints a line such as
   `formId: "form-…",`. Add that line under `type` in `descriptor.ts`, and never
   change it: the Inbox keeps the answers of the form under it. Two blocks with
   one `formId` are refused. **Duplicate** in the admin gives the copy its own.

After sending, the visitor reads "Thank you. Your message was sent." in the
language of the page. To use words of your own, add a text field, for example
`thanks`, and write `sentPath="primary.thanks"` in `KitForm`. Nobody sees these
words before sending, so name the field in `descriptor.ts`, under `preview`, or
the check of the fields stops:

```ts
coverage: [
  { path: "primary.thanks", status: "unsupported" as const, reason: "Shown after sending." },
],
```

The kinds of questions:

| `kind` | What the visitor gives | Rules that you can add |
| --- | --- | --- |
| `text` | One line, 200 characters at most | `minLength`, `maxLength` (up to 1,000) |
| `longText` | Several lines, 5,000 characters at most | `minLength`, `maxLength` (up to 20,000) |
| `email` | An email address | `sender: "email"` on the one that replies go to, when the form has more than one |
| `phone` | A phone number with 5 digits or more | |
| `number` | A number | `min`, `max`, `whole` |
| `date` | A day | `earliest`, `latest`: a day such as `"2027-03-01"`, or `"today"` |
| `choice` | One of your `options` | `empty: true` starts without an answer |
| `multipleChoice` | Any of your `options` | `most` |
| `checkbox` | One box | |
| `consent` | One box at a sentence that can hold links | |

In the main language, the sentence of a consent is the one of the section that
you pasted. Read it, and write it in the language of your page, before you
publish. In every other language it starts empty.

Each kind can have `required: true`. A form has 50 questions at most, and no
input for a file. To change a question that visitors answered already, change its
label or its rules. Keep its name: a new name is a new question. Answers that are
stored keep the words that the visitor saw.

What is stored, and how to delete it: [Stored personal data](personal-data.md).

### What the code of a block needs

Write each text, rich text and image field with `<Text>`, `<RichText>` or
`<KitImage>` from `@/components/block-kit`. The page editor then knows which
field the owner clicks. `pnpm check:blocks:coverage` checks this, and
`pnpm build` runs it after `pnpm check:factories` and stops when a field is
missing. The message names the file, the field and the repair. When the check
cannot draw a block with its sample, it calls the block "unverified" and the
build stops too. The message gives the error.

The owner can then edit in the page preview. A title,
an inline or basic rich-text field and a one-line `text()` field open in
place: the owner clicks the text and types. A `<Text>` holds only the
field's text, so put an icon or an arrow next to it, never inside it. A
multiline text field, a full rich-text field, an image and a row of a primary
list (such as the block's own `<Buttons>` labels) are edited in the form.

Write each `className` as plain text, or as `cn("…")` with plain text in it. The
Block editor cannot change a class that the code puts together.

An empty field stops Publish, unless the field has `.optional()`. An empty
title, a switch and a choice list never stop it. A list without `.optional()`
needs one row, or as many as its `min`. In Hero, Rich text
and Contact form, an empty `.optional()` field gives a warning before Publish,
and the owner can publish anyway. A `text()` with `requiredToPublish: true`
stops Publish while it is empty, also with `.optional()`.

When a block has a title field, the site owner chooses its level, H1
to H6. A title field can name its start level: the Hero starts at H1. A block
never uses `PageHeading`: only the page layout of a content type
with a Heading prints it.

`pnpm check:blocks:render` opens each block in a real browser and clicks every
visible text field. One click must put the
caret on the clicked letter, a double click must select the word and a triple
click the paragraph, and the field must not move or scroll. The check also
fails on accessibility (axe) errors, images without alt text, a missing focus
style, sideways overflow and browser console errors. The failure names the
block and the field. GitHub CI runs this check on every pull request. To run
it locally, start `pnpm dev`, then run `pnpm check:blocks:render` in a second
terminal.

## Show a block in the main menu

An item of the main menu can open a panel with blocks, for example your latest posts or a
card with a picture. Every block that a page can have works there, also one of your own.

1. In the admin, open **Menus**, then **Main navigation**.
2. Open an item and select **Panel**.
3. At the end of the panel, select **Add block**, choose a block and fill in the texts.
4. Look at the preview, then select **Save menu**. The menu of the public site changes at once.

Each language has its own blocks: choose the language above the menu first, or take them
over with **Copy from…**. The blocks stand below the links of the panel, and a block is as
wide as the panel. The footer has no blocks.

A form works there as on a page. In the **Inbox**, its messages are under the same form,
with **Main navigation** in the place of the page. A Contact Form whose files are still those
of 0.6.8 shows the page where the visitor was instead.

The public menu is drawn by `site/header/main-menu.tsx` and `site/header/phone-menu.tsx`. A
site that began before 0.6.8 needs a few lines in these two files before visitors see the
blocks: the section 0.6.8 in `CHANGELOG.md` shows them.

## Change a block

Open **Settings**, **Blocks** and select a block. The Block editor opens at
`/admin/blocks/<type>`. There you change how it looks and compare it with the
original design. The background picture below is the one field that the Block editor adds. You
change all other fields in the code, in `site/blocks/<type>/`; see
"Change the fields of a block" in `docs/starter/site-folder.md`. To rename,
archive or delete a block, use the menu of that block in the list.

To give a field another name, change only its label in `fieldLabels` in
`site/blocks/<type>/descriptor.ts`, in English and French. The key is the full
path, such as `"primary.subtitle"` or `"items[].label"`. Keep the name of the
field in the code: a new field in its place loses the words on every page.

These screens run only on your computer: the hosted site does not have them.
Commit the changes, and the hosted site gets them with the code.

Archive and delete refuse a block that a draft or a published page still
uses, in any language: remove the block from these pages first. You can delete a
block without archiving it before. An archived block cannot be changed until you
restore it.

### The look of a part

A card, a badge, a button and every other part from `site/parts/` can have another
look in one block. In the Block editor, select the part. Change its colours, its
space, its corners or its border, and the size of the text when it holds one. Then
select **Save**. **None** under **Border** also takes away the thin ring that some
parts draw as a line. The shadow stays.

The change is in this block only: the file of the part stays as it is, and so do the
other blocks. To change a part on the whole site, change its file in
`site/parts/ui/`. When a part stands in a list, the change is for each row, and the
Block editor says so.

Some parts have a rule of their own that is stronger than your change. The Block
editor looks at the new picture after Save. When the change does not show there, it
says "This change is not visible on this part", with an Undo for that change. A part
that gives its classes to no element, or to more than one, offers no change. The
same is true for a part that has its own look only as long as it gets no class, such
as `className ?? "rounded-xl p-6"`: use `cn("rounded-xl p-6", className)` there.

### A background picture

In the Block editor, select a part of the block, for example the section. Under
**Colours**, open **Background** and select **Picture**. A grey picture shows
behind the words. **Strength** makes it weaker, so that the background colour of
the part comes through and the words stay easy to read: a black background with
a strength of 50% looks like a photo under a dark layer. Select **Save**.

Save adds the field "Background picture" to the block. It checks the whole block
and brings it to Convex, so it takes longer than Save of a colour. Then choose
the photo of each page in the page editor. A page without a photo shows the
background colour, as before, and you can publish it.

A block has one background picture. The menu does not offer **Picture** on a
button, a link, the rows of a list, or in a block that was pasted with CSS of its
own. A rule that you add to the `custom.css` of the block closes the parts that it
reaches, and a rule that FormulaCMS cannot read safely closes the block. While no
page has a photo in it, **Undo saved appearance changes** takes the picture back.
This button is only in the browser tab where you saved, until you close that tab.
Undo does not look at the live site. When a page there has a photo in it,
`pnpm site:prod` prints `The block "…" has no field "Background" now` with the
names of the pages, before it builds them. To keep the photos on the live site,
press Ctrl+C while the pages are built, then add the picture to the block again.
An older version of a page that you restore after Undo keeps its words and does
not show its photo until the block has the picture again.

Later, remove the field `background` as "Change the fields of a block" in
`docs/starter/site-folder.md` says: this deletes its photos on all pages.

### From the command line

The same work is possible with commands, for example for a coding agent. This
shows them all, and needs no sign-in:

```sh
node --import tsx scripts/author-blocks.ts --help
```

Run the commands in your own site, on a local
backend. They never run in production or in the formulacms source repository.
Sign in once with the owner's username and password:

```sh
pnpm blocks:author login --app-root <app> --backend-url http://127.0.0.1:3210
```

The command keeps its own session in `<app>/.block-authoring-session.json`
(git-ignored, readable only by you) and renews it by itself, so it does not
sign the browser out. `logout` with the same options ends it. Each command
then takes the app root and the local app and backend URLs. Review a change
first, then apply it with the exact revision that the review gives. A write
checks the owner, the content that uses the block and the code, and puts
everything back when it fails. Look at the result before the next command.


Product, Event, Location, Course, Property, Team Member, and Case Study are
examples only. The user's actual domain requirement determines what gets
created.
