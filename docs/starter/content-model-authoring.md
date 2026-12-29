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
  cards comes from the Heading.
- Without `routing`, the type has no address. It then needs a `title` text
  field in `localizedFields` that is not optional.
- `referenceCard` says which fields stand on the card of the item, when a page
  points to it.
- Fields use the same kinds as blocks: text, rich text, image, link, boolean,
  select, number, date, datetime, geopoint, embed, table, relation, group and
  list.
- A field stays private until you add `"public": true`. Do that only when
  visitors, search and exports may see it.
- To show the type's own fields on its page, add `"renderer": "custom"`. The
  command then also writes `site/content-types/<type>/renderer.tsx`.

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
layout, rules for deletion, migrations, first content and tests. A type with an
address but without blocks (`routing` with `"blockBody": false`) needs its own
`renderer.tsx`.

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
[Show it in a block](site-folder.md#show-it-in-a-block).

### What the code of a block needs

Write each text, rich text and image field with `<Text>`, `<RichText>` or
`<KitImage>` from `@/components/block-kit`. The page editor then knows which
field the owner clicks. `pnpm check:blocks:coverage` checks this, and
`pnpm build` runs it after `pnpm check:factories` and stops when a field is
missing. The message names the file, the field and the repair. When the check
cannot draw a block with its sample, it calls the block "unverified" and the
build continues.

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

## Change a block

Open **Settings**, **Blocks** and select a block. The Block editor opens at
`/admin/blocks/<type>`. There you change how it looks and compare it with the
original design. You change its fields in the code, in `site/blocks/<type>/`; see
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
