# The site folder

The look, the words, the blocks and your own data tables are in one folder: `site/`. The rest of the project is formulacms. Two things are not in the folder: the setting for [light and dark mode](#light-and-dark-mode) and, in a site from before release 0.7, the [fixed texts of the Contact form](#words). A formulacms update never changes a file in `site/`.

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
| Scripts, such as an analytics tag or a booking tool | `site/scripts.tsx`, see [Scripts and animations](#scripts-and-animations) |
| Forms that send to another company, location, camera, microphone | `site/allow.json`, see [Open forms, location, camera and microphone](#open-forms-location-camera-and-microphone) |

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

What a visitor reads when an answer is wrong or a form is sent is in `site/text/` too, under `form`. The questions of a form are on the page: you write them in the page editor.

A site from before release 0.7 keeps its first Contact form until you take the new one, see the changelog of 0.7. The field labels and error messages of that form are not in `site/`. They are in `lib/i18n/public-message-catalog.ts`.

## Parts

`npx shadcn@latest add <name>` puts a new part in `site/parts/ui/` and its colours in `site/shadcn.css`. It can also change `package.json` and `pnpm-lock.yaml`: commit them too.

Files in `site/` can import each other, npm packages and the formulacms files that are listed in `lib/site/import-allowlist.json`. The build names every other import, because an update could move that file. Test files are not checked.

The site does not build without the parts that it came with: change them, but do not delete them. A part that you added is yours. When no file imports it any more, delete its file.

A change in `site/parts/ui/` is for the whole site. To change a card or a button in one block only, select it in the Block editor: see "The look of a part" in `docs/starter/content-model-authoring.md`.

## Blocks and content types

When `site/` is there, every block that you create gets a folder, `site/blocks/<type>/`:

- `descriptor.ts`: the fields
- `renderer.tsx`: the HTML and the classes
- `custom.css`: its own CSS
- `pasted.css`: the CSS of a [section that you pasted](#a-section-that-you-paste-with-its-css), when it had CSS of its own

To make a block, see [Authoring Blocks](../../README.md#authoring-blocks). To change one, use the Block editor: run `pnpm dev`, open **Settings**, **Blocks** in the admin and select the block. The hosted site does not have this screen: change blocks on your computer, commit and push.

### A section that you paste with its CSS

**From code** takes a section written with Tailwind classes, or with CSS of its own. Paste the HTML together with its CSS: in a `<style>`, or as plain text before or after the HTML. A script can be there too, see [A section that you paste with its script](#a-section-that-you-paste-with-its-script).

- The CSS is kept in `site/blocks/<type>/pasted.css` and works only in this block. **Duplicate** copies the file and **Delete** deletes it.
- Change words, colours, sizes and spaces in the Block editor. What you choose there normally wins over `pasted.css`. In a text with formatted paragraphs, the size that the paste gives to the paragraphs can stay: change it in `pasted.css`. A rule in `custom.css` wins over both.
- Some words in a sentence get their look from their tag, for example with `h2 span { color: gold }`. In the block they are a highlight. To set or remove it, click the text in the Block editor and open **Text** and **Character style**. Then select the words and use **Highlight** under **More**. In one paste only one kind of tag can be a highlight. **Not copied** names the words that lose their look.
- Change shadows, gradients and the look under the pointer in `pasted.css`.
- When `pasted.css` or `custom.css` loads a file that you put beside it, begin the address with `./`, such as `url("./photo.jpg")`: without it, a name that begins with an accented letter, such as `été.jpg`, stops the site.
- A photo that the CSS shows behind a part of the section becomes a picture field, also in a section with Tailwind classes. Choose the picture in the page editor. It fills the same place. A colour over it stays when your site knows this colour; else **Not copied** names it. A crop or a focal point works; after a crop, the focal point changes nothing, and a cropped picture does not fill the place of a photo that the CSS shows whole (`background-size: contain`). A small icon that the CSS draws becomes an icon field in the same way. While such a field is empty, its place stays empty or grey. Only a section that you paste as HTML gets these fields, not a React section.
- The drawing of an icon (`<svg>`) in the section stays. When you add the block to a page, each drawing becomes a file in **My icons**, and you can choose another icon in its field. **Not copied** names a drawing that cannot be kept, such as one with a gradient: choose an icon in its field.
- **Not copied** names what is left out: other pictures and the font files that the CSS loads, every linked style file, also one of the same page, and `position: fixed` or `sticky`. Only Google Fonts, Bunny Fonts and the style file of a library that the script loads stay. A picture that is named there cannot become a picture field, for example one that repeats, a part of a larger picture with many icons, another picture for phones or for dark, or a picture in a title. For a picture in a `style` or in a Tailwind class it can say only "Style". To have a field for a picture, put an `<img>` in the HTML in its place and paste the section again.
- **From code** refuses a React section with CSS of its own. Paste its HTML and CSS.

### A React section that uses parts of your site

Many React sections import parts, such as a card, a badge, a button or questions that open and close. **From code** keeps every part that your site has in `site/parts/`. In the block it is the same part, with the look of your site.

- **Kept:** the part, its choices such as `variant="outline"`, and the classes that the section gives to it. The words, pictures and icons inside it become fields. A part that only shows a picture, such as `AvatarImage`, becomes a picture field, and **Not copied** names it. A button becomes a link of which you choose the address on the page.
- **Named:** a part that your site does not have. Add it with `npx shadcn@latest add <name>`, or put its file in `site/parts/`, and paste again. The `<name>` is the name of the file in the import, such as `tabs` for `TabsTrigger`. When two files have a part with the same name, the folder in the import decides. When that is not clear, **From code** names both files.
- **Refused, with the name and the line of the part:** a prop that is not a plain text, number, `true` or `false`, such as `render={…}` or `onValueChange={…}`; a part that draws an input or a table; a button of a part that can neither be a link nor stand around one.
- A word that stands in a prop, such as `title="New"`, stays as it was pasted. Change it in `site/blocks/<type>/renderer.tsx`.
- A part that draws its own heading, such as a question, holds a text field, not a title. The part decides which heading it is.
- When you change the file of a part, every block that uses it changes too. When you delete it, the build stops and names the block and the part.

Hero, Rich text and Contact form are examples. Change them, or delete them in the admin under **Settings**, **Blocks**. A deleted example does not come back.

Visitors see the Contact form only when the modules Email, Inbox and Form are on. Switch the three on together, in one change, under **Settings**, **Modules**. To delete the example you do not need them.

To make a form of your own, see [Make a form by hand](content-model-authoring.md#make-a-form-by-hand), or paste a section with a form.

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

## Scripts and animations

Add only scripts that you trust. A script can read and change everything on your public pages. It also runs on the same address as the admin: in the browser of a site owner who is signed in, it can act as that owner.

| You want | Where |
| --- | --- |
| A script on every page, such as an analytics tag | `SiteScripts` in `site/scripts.tsx` |
| A script on some pages, such as a booking tool | `PageScripts` in `site/scripts.tsx` |
| An animation, a carousel or a map in a block | a package in a file in `site/parts/` |
| A section from the internet with its own script, also with CSS of its own | paste it in **From code** |

The scripts of `site/scripts.tsx` never run in the previews of the admin. Look at the public page.

### A script on every page

A new site has the file `site/scripts.tsx`. Only when your site does not have it yet, copy it, then run `pnpm blocks:sync` or restart `pnpm dev`. With `-n`, the command never replaces a file that is there.

```bash
cp -n lib/site/templates/scripts.tsx site/scripts.tsx
```

`cp` on Linux can warn that `-n` is not portable. A file that is there is kept.

This file puts an analytics tag on every page, and a booking button on two pages:

```tsx
// site/scripts.tsx
import Script from "next/script"
import { BookingButton } from "@/site/parts/booking-button"

export function SiteScripts() {
  return <Script src="https://plausible.io/js/script.js" data-domain="example.com" />
}

export function PageScripts({ path }: { path: string }) {
  return ["/book", "/fr/reserver"].includes(path) ? <BookingButton /> : null
}
```

- Code without an address of its own needs an `id`: ``<Script id="my-code">{`console.log("Hello")`}</Script>``.
- Use one `<Script>` for each address. A second one with the same address does not load.
- `strategy="beforeInteractive"` works only in `SiteScripts`, and not on "not found" pages. ESLint warns about it: put `// eslint-disable-next-line @next/next/no-before-interactive-script-outside-document` above that line.
- For Google Analytics, Next.js prefers its package `@next/third-parties/google`, but does not require it: the tag that Google gives you works here too. The package does not come with formulacms.

When this file has a fault, the page stays and its scripts do not run. `pnpm site:prod` stops and names the file and the line.

### A script on one page

`PageScripts` gets the public address of the page. The guide of Next.js puts such a script in the file of the page; here all pages share one file, so you choose by address. Write the address of each language, and change it here when you change it in the page.

`onLoad`, `onReady` and `onError` work only in a file that starts with `"use client"`. This is the button of the example above, with the booking tool Calendly:

```tsx
// site/parts/booking-button.tsx
"use client"

import { useEffect, useState } from "react"
import Script from "next/script"

type Calendly = { initBadgeWidget(options: Record<string, string>): void; destroyBadgeWidget(): void }
const calendly = () => (window as Window & { Calendly?: Calendly }).Calendly

export function BookingButton() {
  const [isLoaded, setIsLoaded] = useState(false)
  useEffect(() => {
    if (!isLoaded) return
    calendly()?.initBadgeWidget({
      url: "https://calendly.com/your-name",
      text: "Book a tour",
      color: "#0069ff",
      textColor: "#ffffff",
    })
    // Takes the button away when the visitor goes to another page.
    return () => calendly()?.destroyBadgeWidget()
  }, [isLoaded])
  const loaded = () => setIsLoaded(true)
  return (
    <>
      <link rel="stylesheet" href="https://assets.calendly.com/assets/external/widget.css" precedence="default" />
      <Script src="https://assets.calendly.com/assets/external/widget.js" onLoad={loaded} onReady={loaded} />
    </>
  )
}
```

A script that is loaded stays until the visitor loads a page again. So take away what it added, as the `useEffect` above does. A slow script can also be ready after the visitor left the page: `onLoad` and `onReady` run then too. So let them only set a state, and start the tool in `useEffect`, which does not run on a page that the visitor left. Give both: when the visitor comes back before the script has loaded, only `onLoad` runs, and when it was loaded before, only `onReady`. Not covered: a visitor who leaves the page twice before the script has loaded.

### A library in a block

Install the package, and commit `package.json` and `pnpm-lock.yaml`:

```bash
pnpm add gsap @gsap/react
```

Use it in a file in `site/parts/` that starts with `"use client"`, never in `renderer.tsx`: the build stops there and says so. This part lets its content come up when the visitor scrolls to it:

```tsx
// site/parts/reveal.tsx
"use client"

import { useRef, type ReactNode } from "react"
import { useGSAP } from "@gsap/react"
import gsap from "gsap"
import { ScrollTrigger } from "gsap/ScrollTrigger"

gsap.registerPlugin(useGSAP, ScrollTrigger)

export function Reveal({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  useGSAP(
    () => {
      // No movement for visitors who asked their device for less motion.
      gsap.matchMedia().add("(prefers-reduced-motion: no-preference)", () => {
        gsap.from(box.current, { y: 40, opacity: 0, duration: 0.6, scrollTrigger: box.current })
      })
    },
    { scope: box }
  )
  return <div ref={box}>{children}</div>
}
```

In `site/blocks/<type>/renderer.tsx`, import the part and put it inside `<section>`, around the content. This is the block of [Write a block by hand](content-model-authoring.md#write-a-block-by-hand):

```tsx
import { Reveal } from "@/site/parts/reveal"
```

```tsx
<section className="mx-auto max-w-prose-content">
  <Reveal>
    <Text fields={fields} fieldPath="primary.hours" ctx={ctx} />
  </Reveal>
</section>
```

- Keep the texts, the links and their classes in `renderer.tsx`. You can then still correct them in the Block editor.
- Two copies of a block can be on one page. Give each copy its own `ref` and clean up when it goes: `useGSAP` with `scope` does both. In Anime.js, use `createScope` and `revert`.
- A part can import the CSS of its package, for example `import "swiper/css"`.
- A part with a setting of its own, such as `<Slides speed={3}>`, around links needs an address in the sample of these links, in `descriptor.ts`.
- Some packages work only in the browser, for example Leaflet. Load such a package inside `useEffect`, with `import("leaflet")`. It can arrive after the visitor left the page: let the function that `useEffect` returns set `isGone = true`, and make the map only while `isGone` is `false`. For a part without texts of the block you can also use `next/dynamic` with `ssr: false`. Never load the whole section that way: visitors first get the page without it.

### A section that you paste with its script

Open **Settings**, **Blocks**, **Add block**, **From code** and paste the HTML together with its `<script>`. The script is kept in `site/blocks/<type>/script.js`. Its lines stay as you pasted them, but its imports move to the top of the file, and what stood in the tags, such as `onclick`, moves to the end. The file `wiring.json` beside it holds the ids and other attributes that the script looks for. **Duplicate** copies both files and **Delete** deletes them.

The script runs on the public page and in **Preview** of the Block editor. It does not run in **Edit** or in the page editor, so that you can correct the texts there. What the section hides until the script shows it, such as a closed answer, stands open in both. Some parts stay hidden there: a part that would cover other words, such as the next slide; a part that is closed (with `display` or a height) only at some screen widths, such as a menu for the phone; and a closed `<dialog>` or `popover`. Correct their words in the page editor, in their fields. A package that starts by its import alone can still react to a click in **Edit**; nothing of that is saved. Each copy of the block on a page runs its own script. When two copies give a function the same name on `window`, the last one wins; listeners such as `window.onresize` stay separate for each copy. A library that finds its parts by id or starts itself on the whole page can work in one copy only.

- **A library that listens to the window**, such as a slider: end the function `start` in `script.js` with a line that stops it, for example `return () => slider.destroy()`. It runs when the visitor leaves the page.
- **Classes such as `js-1`** connect the script to the block. Do not delete them.
- **Counters:** a number that counts up ends at the number that you write in the block. This works when the tag has that number in one attribute, such as `data-target="120"`, and shows it, shows 0 or is empty. Any other number stands in `wiring.json` or `script.js`: change it there. A text without a number does not work. A comma or a point before exactly three digits groups thousands, so `99.999` becomes 99999 (only after 0 it starts the decimals, as in `0.125`): write two decimals, such as `99.99`, or write `99.999` in `wiring.json` too.
- **A new row in a list:** it gets the `onclick` of the other rows when that is the same in each row, or when only its number counts, such as `open(1)`, `open(2)`. In any other list, the new row does nothing on a click until you add it at the end of `script.js`.
- **A moved row in a list:** when the rows have different clicks that do not count, such as `copyText(this, "a")` and `copyText(this, "b")`, a click belongs to the place in the list. A row that you move gets the click of its new place: change the order at the end of `script.js` too. Tabs and questions whose ids stand in the tags go on working, because the ids stay with the place too. When the tabs and their texts are two lists, move the row in both.
- **An import of a file**, such as `import { slide } from "../js/slider.js"`: that file did not come with the paste. With `../` at the start, **Create** stops. With `./`, the block is made, but its script does not work. With `/`, the whole script is left out. Take the import out before you paste, or put the code of that file into the paste.
- **A library that starts at the `load` event of the page** usually does not start for visitors when you only import it, such as `import "some-library"`. Call its own start function in the paste: `import { initLibrary } from "some-library"`, and then `initLibrary()`. The documentation of the library has the real name.
- **A package that is missing:** the Block creator names it. Run the `pnpm add` that it shows before you select **Create**.
- **Hidden parts**, such as the second tab, stay hidden when the script fails or when a visitor has JavaScript off.
- **Less motion** for visitors who ask for it is the work of the script. The labels for screen readers that stand in `wiring.json` have one language.

### Open forms, location, camera and microphone

A browser blocks a form that sends to another company, the location, the camera and the microphone on your site, until you allow them. Make the file `site/allow.json`:

```json
{
  "forms": ["https://example.us1.list-manage.com"],
  "location": ["self", "https://maps.example.com"]
}
```

- The names are `forms`, `location`, `camera` and `microphone`. Write only the ones that you need.
- Write each address with `https://` and without a path. `"self"` is your own site. In `location`, `camera` and `microphone` it must be in the list.
- A form can go on to a second address, for example a thank-you page of the mail service. List that address too.
- A map or a video call in an `<iframe>` also needs the permission in its tag, for example `allow="geolocation"`.

Restart `pnpm dev`, or build the site again. The file opens all public pages, and never the admin or the sign-in. When it has a mistake, the build stops and says what to write.

### What does not work

- Alpine and htmx in a pasted section, `document.write`, and a library that starts only at the `load` event of the page and has no start function that you can call.
- In a pasted script, only what `document` itself looks up, such as `document.querySelector(…)`, and what a library looks up during the start, stays in the block. `document.body`, a click on the document, and a library that gets a selector as text later, such as `gsap.to(".card")` in a click, reach the whole page. `observe(document, …)` and `gsap.to(window, { scrollTo: … })` fail: observe `document.body`, and scroll with `window.scrollTo(…)`.
- With two copies of a pasted section on a page, both copies have the same ids, and share the functions that the script puts on `window`. jQuery that the script imports as a module searches the whole page. A library that finds its parts by id or starts itself on the whole page, such as some accordions, can work in one copy only: put a block with such a library once on a page.

## When a file has a fault

`pnpm typecheck` finds most faults before a visitor does. Run it before you commit.

When the code of the header or the footer itself fails on the built site, its place stays empty and the rest of the page stays. The error is in the log of the server. `pnpm dev` shows the error instead.

When the code of a block or of its part fails, visitors see the page without this block, also when only one part of it fails. The rest of the page stays, and `pnpm build` goes on. `pnpm site:prod` stops instead, names the block and the page, and leaves the live site as it is. The log of the server names the page, the block and the error, except for an error that happens only in the browser of a visitor: that one is in the console of the browser. A part with `"use client"` that fails only on the server is drawn by the browser of the visitor. The previews in the admin show a sentence with the name of the block at the place of the fault.

When the fault comes from outside your code and goes away, you do nothing. After about 10 seconds the public page tries again when somebody visits it: that visitor can still see the old page, and the next one sees the block. A cache in front of your site, for example a CDN, can hold the old page longer. After a repair in the code, build the site again.

Another fault in a server file of `site/`, for example in a part inside the header, stops `pnpm build`. If it happens only while a page is made for a visitor, that visitor sees the error page.

To bring a file back, use Git: `git restore site/header/index.tsx`. formulacms keeps its own records in `site/.formulacms/`: do not change or delete that folder.
