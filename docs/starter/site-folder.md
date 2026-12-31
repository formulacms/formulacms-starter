# The site folder

The look, the words, the blocks and your own data tables are in one folder: `site/`. The rest of the project is formulacms. Two things are not in the folder: the setting for [light and dark mode](#light-and-dark-mode) and the [fixed texts of the contact form](#words). A formulacms update never changes a file in `site/`.

When the folder is not there yet, `pnpm dev` makes it with copies that work. The command `pnpm site:first-copies` does the same without starting the site. Neither writes over a file that you have.

**Commit `site/` and the generated files that change with it.** formulacms lists your blocks, fonts and parts in files outside `site/`, for example `components/blocks/block-registry.tsx`. Those files say "Generated" at the top or around the lines. Commit all changes together after the first start, and after you create or delete a block. A hosted build uses the files from Git. Without `site/` the build stops and says so.

## Where to change what

| You want to change | File |
| --- | --- |
| Colours, corners, space around blocks | `site/styles/tokens.css` |
| Your own CSS rules | a new `.css` file in `site/styles/` |
| Fonts | `site/fonts.ts` |
| Header and footer | `site/header/index.tsx`, `site/footer/index.tsx` |
| Page frame and width | `site/content-types/page/renderer.tsx` |
| Words that visitors see, such as "Menu" | `site/text/en.json`, `site/text/fr.json` |
| Buttons, cards and other small parts | `site/parts/ui/` |
| Parts of your own | `site/parts/` |
| A block | the [Block editor](#blocks-and-content-types), or `site/blocks/<type>/` |
| The page of a post | `site/content-types/post/renderer.tsx` |
| A content type | `site/content-types/<type>/` |
| Your own data tables | `site/tables/<name>.ts`, see [Your own data](#your-own-data) |

The menus, the pages and their texts are content: change them in the admin.

## Colours

Change a value in `site/styles/tokens.css` and the public site follows. The first part of the file is light mode, the second part is dark mode. Visitors see dark mode only when `SITE_MODES` in `config/site-modes.ts` is `"both"` or `"dark"` and you have built the site again. The admin keeps its own look.

In your own CSS, write a colour as `var(--brand)`. `var(--color-brand)` has no value there. Keep each rule inside the public site, so that it does not reach the admin:

```css
[data-public-ui] blockquote {
  border-color: var(--brand);
}
```

After you add or delete a `.css` file in `site/styles/`, `site/header/` or `site/footer/`, run `pnpm blocks:sync`. `pnpm dev` does the same at every start.

## Light and dark mode

This one setting is not in `site/`. Open `config/site-modes.ts` and set `SITE_MODES` to `"light"`, `"dark"` or `"both"`. With `"both"`, the site follows the device of the visitor. After an update, check that your value is still there.

## Fonts

`site/fonts.ts` holds the fonts of the public site. To use a font file of your own:

1. Make the folder `site/fonts/` and put the file in it.
2. Load it in `site/fonts.ts`. The top of that file shows how, with the name `mine` and the variable `--font-mine`.
3. In the same file, add `${mine.variable}` to the text of `fontClassName`.
4. In `site/styles/tokens.css`, set `--public-body-family` for texts, or `--public-heading-family` for headings, to `var(--font-mine)`.

## Words

A word that you delete from `site/text/` comes from formulacms again.

The fixed texts of the contact form, such as the field labels and the error messages, are not in `site/`. They are in `lib/i18n/public-message-catalog.ts`.

## Parts

`npx shadcn@latest add <name>` puts a new part in `site/parts/ui/` and its colours in `site/shadcn.css`. It can also change `package.json` and `pnpm-lock.yaml`: commit them too.

Files in `site/` can import each other, npm packages and the formulacms files that are listed in `lib/site/import-allowlist.json`. The build names every other import, because an update could move that file. Test files are not checked.

The site does not build without the parts that it came with: change them, but do not delete them. A part that you added is yours. When no file imports it any more, delete its file.

## Blocks and content types

When `site/` is there, every block that you create gets a folder, `site/blocks/<type>/`:

- `descriptor.ts`: the fields
- `renderer.tsx`: the HTML and the classes
- `custom.css`: its own CSS

To make a block, see [Authoring Blocks](../../README.md#authoring-blocks). To change one, use the Block editor: run `pnpm dev`, open **Settings**, **Blocks** in the admin and select the block. The hosted site does not have this screen: change blocks on your computer, commit and push.

Hero, Rich text and Contact form are examples. Change them, or delete them in the admin under **Settings**, **Blocks**. A deleted example does not come back.

Visitors see the Contact form only when the modules Email, Inbox and Form are on. Switch the three on together, in one change, under **Settings**, **Modules**. To delete the example you do not need them.

Run `pnpm content-type:new` only when `site/` is there. A content type of yours that is older than the folder stops the step that makes the folder.

`site/blocks.manifest.json` and `site/content-types.manifest.json` list your blocks and content types. After a change by hand in one of them, run `pnpm blocks:sync` or `pnpm content-types:sync`.

## Change the fields of a block

Ask your AI helper to change the block, or change its spec and run `update-model`. Every page that uses the block follows, in each language, also a published page.

- **Remove a field.** It goes from the editor and from the pages, and its words are deleted: in each language, in drafts, in published pages and in older versions. `update-model` names the field and adds one line to `site/removed-fields.json`; commit that file. When the field was left out by mistake, put it back under the same name and run `update-model` again before the words go. On your computer the words go at the next start of `pnpm dev`, on the live site at the end of `pnpm site:prod`. Both make a backup first and show where it is. The backup is the only way back: put the field back in the code first, then restore the backup.
- **Add a field.** It is empty on each page and visitors see nothing there. Only a required image or icon is different: visitors see a grey placeholder in its place until you choose one. A required icon in a button shows nothing. With `.optional()` you can publish while it is empty: in Hero, Rich text and Contact form a warning first names the field, and you select **Publish anyway**. Without `.optional()` it is required: fill it on each page before you publish that page again. Until then the published page stays as it is. The command `update-model` adds a field as not required, unless its spec says `"optional": false`.
- **A field keeps its type.** To have a date in place of text, add a new field with another name first, then remove the old one. When the type was changed by hand in the code, `pnpm site:prod` stops before it changes the live site.
- **Remove a choice** from a field. When pages use that choice, `pnpm site:prod` names them and stops before it changes the live site. Pick another choice on these pages first, or put the choice back.
- **Another name.** Change only the label of the field, in English and French. All words stay. See below.

To give a field another name, change its label in `fieldLabels` in `site/blocks/<type>/descriptor.ts`. Put `fieldLabels` beside `labels`; when it is there already, change only the line of this field. The key is the full path of the field. This shows "Intro" in place of "Subtitle":

```ts
fieldLabels: {
  "primary.subtitle": { en: "Intro", fr: "Introduction" },
},
```

Keep the name `subtitle` in the code. For a field in the list `items` the key is, for example, `"items[].label"`. You need no sign-in for this. Never replace the field by a new one, and never add a line to `site/removed-fields.json` for another name: the pages lose the words. `update-model` refuses an update that removes a field and adds one of the same type in its place. To replace a field and delete its words, add the new one first, then remove the old one in a second update.

When you remove a field by hand in `descriptor.ts`, its words are no longer shown but they are not deleted. `pnpm site:prod` names the pages and prints the line for `site/removed-fields.json` that deletes them. An update of formulacms never adds such a line.

When `renderer.tsx` still uses a field that you removed, `pnpm dev` names the file and the line in the terminal. Correct that line.

After you take a file back with Git, for example with `git restore`, stop `pnpm dev` and start it again: it no longer sees changes of that file.

A page that was open in the editor during the change can still be saved: the removed field is left out. Texts that AI made and that nobody accepted are deleted seven days after their job started.

## Your own data

A block can need data of its own, for example bookings. Give each table one file in `site/tables/`. The name of the file is the name of the table. Make the folder yourself: a new site does not have it.

```ts
// site/tables/bookings.ts
import { defineTable } from "convex/server"
import { v } from "convex/values"

export default defineTable({
  name: v.string(),
  seats: v.number(),
  pageId: v.id("pages"),
}).index("by_page", ["pageId"])
```

After you add or delete a table file, run `pnpm blocks:sync`. `pnpm dev` does the same at every start. Do not write your tables in `convex/schema.ts`: that file belongs to formulacms.

The functions that read and write the table stay in the folder `convex/`:

```ts
// convex/bookings.ts
import { ConvexError, v } from "convex/values"
import { internalMutation, query } from "./_generated/server"

export const add = internalMutation({
  args: { pageId: v.id("pages"), name: v.string(), seats: v.number() },
  returns: v.id("bookings"),
  handler: (ctx, args) => ctx.db.insert("bookings", args),
})

export const seatsOf = query({
  args: { pageId: v.id("pages") },
  returns: v.number(),
  handler: async (ctx, { pageId }) => {
    const rows = await ctx.db.query("bookings").withIndex("by_page", (q) => q.eq("pageId", pageId)).take(1001)
    if (rows.length > 1000) throw new ConvexError("This page has more than 1,000 bookings. seatsOf cannot add them up.")
    return rows.reduce((sum, row) => sum + row.seats, 0)
  },
})
```

Everybody on the internet can call a `query` or a `mutation`. That is why `seatsOf` takes a page and gives back only a number: with a name in a public query, anybody could look up a customer. Use `internalQuery` or `internalMutation` for what only your own code may do.

A `query`, `mutation` or `action` that is not for everybody must check inside the function who calls it, before it reads or writes. `pnpm test:run` names your public functions, so that you do not forget one; it cannot check them for you.

To try it, keep `pnpm dev` running. The first command shows your pages with their `_id`. Put one in place of `PAGE_ID`:

```bash
npx convex data pages
npx convex run bookings:add '{"pageId":"PAGE_ID","name":"Ann","seats":2}'
npx convex run bookings:seatsOf '{"pageId":"PAGE_ID"}'
```

**Names.** A name that formulacms uses already, such as `pages`, is refused. So is every name that begins with `cms`: formulacms keeps those for its own new tables, so an update never brings a table with the name of yours.

**When you delete a table file**, nothing is deleted from your data. The rows stay stored, but nothing checks them any more. The terminal names the table and the functions that use its name directly, as in `ctx.db.query("bookings")`. It does not find other uses, for example a name that is in a variable. When you put the file back, every row must fit it again.

### Show it in a block

A block reads the table with a part in `site/parts/`. This part shows the seats of one page, and the number changes without a reload:

```tsx
// site/parts/booked-seats.tsx
"use client"

import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { useLiveData } from "@/lib/site/live-data"

export function BookedSeats({ pageId, locale }: { pageId?: Id<"pages">; locale?: string }) {
  const seats = useLiveData(api.bookings.seatsOf, pageId ? { pageId } : "skip", 12)
  return <p className="mx-auto mt-6 max-w-prose-content">{locale === "fr" ? "Places réservées" : "Seats booked"}: {seats ?? "…"}</p>
}
```

`12` is the sample. The Block editor shows the sample and reads no data of your site. Visitors see the data from your site's database.

Now make a block for it. Open Rich text in the Block editor, choose **Duplicate** and name the copy `Boat trip`. In `site/blocks/boat-trip/descriptor.ts`, add `relation` to the import that has `richText`, and add this field below `body`:

```ts
  bookedPage: relation({ pageTypes: ["page"] }).optional(),
```

In `site/blocks/boat-trip/renderer.tsx`, import the part and add it above `</section>`:

```tsx
import { BookedSeats } from "@/site/parts/booked-seats"
```

```tsx
<BookedSeats pageId={block.primary.bookedPage?.pageId} locale={ctx?.locale} />
```

Publish the page of the trip once. Then add the block Boat trip to it, choose that page in the field **Booked Page**, and publish again. When you choose another page that is not published yet, Publish stops. An empty **Booked Page** does not stop Publish, because the field has `.optional()`: see [What the code of a block needs](content-model-authoring.md#what-the-code-of-a-block-needs). Visitors then see "…" in place of the number.

`api` also names the functions of formulacms. Use only your own, and never `internal`: an update can rename the functions of formulacms.

A part that asks with `useQuery` instead of `useLiveData`, or that fails, shows "No sample for this part" in the Block editor. You can still change the rest of the block.

## When a file has a fault

`pnpm typecheck` finds most faults before a visitor does. Run it before you commit.

When the code of the header or the footer itself fails on the built site, its place stays empty and the rest of the page stays. The error is in the log of the server. `pnpm dev` shows the error instead.

When the code of a block or of its part fails, visitors see the page without this block, also when only one part of it fails. The rest of the page stays, and `pnpm build` goes on. `pnpm site:prod` stops instead, names the block and the page, and leaves the live site as it is. The log of the server names the page, the block and the error, except for an error that happens only in the browser of a visitor: that one is in the console of the browser. A part with `"use client"` that fails only on the server is drawn by the browser of the visitor. The previews in the admin show a sentence with the name of the block at the place of the fault.

When the fault comes from outside your code and goes away, you do nothing. After about 10 seconds the public page tries again when somebody visits it: that visitor can still see the old page, and the next one sees the block. A cache in front of your site, for example a CDN, can hold the old page longer. After a repair in the code, build the site again.

Another fault in a server file of `site/`, for example in a part inside the header, stops `pnpm build`. If it happens only while a page is made for a visitor, that visitor sees the error page.

To bring a file back, use Git: `git restore site/header/index.tsx`. formulacms keeps its own records in `site/.formulacms/`: do not change or delete that folder.
