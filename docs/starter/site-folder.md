# The site folder

The look, the words and the blocks of your site are in one folder: `site/`. The rest of the project is formulacms. Two things are not in the folder: the setting for [light and dark mode](#light-and-dark-mode) and the [fixed texts of the contact form](#words). A formulacms update never changes a file in `site/`.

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
| A block | the Block editor, or `site/blocks/<type>/` |
| A content type | `site/content-types/<type>/` |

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

`site/fonts.ts` holds the fonts of the public site. Put a font file of your own in `site/fonts/`; the top of `site/fonts.ts` shows how to load it. Then name the font in `site/styles/tokens.css`: `--public-body-family` for texts and `--public-heading-family` for headings.

## Words

A word that you delete from `site/text/` comes from formulacms again.

The fixed texts of the contact form, such as the field labels and the error messages, are not in `site/`. They are in `lib/i18n/public-message-catalog.ts`.

## Parts

`npx shadcn@latest add <name>` puts a new part in `site/parts/ui/` and its colours in `site/shadcn.css`.

Files in `site/` can import each other, npm packages and the formulacms files that are listed in `lib/site/import-allowlist.json`. The build names every other import, because an update could move that file. Test files are not checked.

The site does not build without the parts that it came with: change them, but do not delete them. A part that you added is yours. When no file imports it any more, delete its file.

## Blocks and content types

When `site/` is there, every block that you create gets a folder, `site/blocks/<type>/`:

- `descriptor.ts`: the fields
- `renderer.tsx`: the HTML and the classes
- `custom.css`: its own CSS

Hero, Rich text and Contact form are examples. Change them, or delete them in the admin under **Blocks**. A deleted example does not come back.

Visitors see the Contact form only when the modules Email, Inbox and Form are on. Switch the three on together, in one change, under **Settings**, **Modules**. To delete the example you do not need them.

Run `pnpm content-type:new` only when `site/` is there. A content type of yours that is older than the folder stops the step that makes the folder.

`site/blocks.manifest.json` and `site/content-types.manifest.json` list your blocks and content types. After a change by hand in one of them, run `pnpm blocks:sync` or `pnpm content-types:sync`.

## When a file has a fault

`pnpm typecheck` finds most faults before a visitor does. Run it before you commit.

When the code of the header or the footer itself fails on the built site, its place stays empty and the rest of the page stays. The error is in the log of the server. `pnpm dev` shows the error instead.

Another fault in a server file of `site/`, for example in a part inside the header, stops `pnpm build`. If it happens only while a page is made for a visitor, that visitor sees the error page.

To bring a file back, use Git: `git restore site/header/index.tsx`. The first version of each file is also in `site/.formulacms/originals/`. Do not change or delete the folder `site/.formulacms/`.
