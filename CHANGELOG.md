# Changelog

This file lists what changed in each formulacms release. The newest release
comes first. Each release has up to five parts: Added, Changed, Removed,
Fixed and Known limits. The format follows Keep a Changelog 1.1.0.

The known limits of each release are also on its release page:
https://github.com/formulacms/formulacms-starter/releases

## 0.8.0

Run `pnpm site:update` in a site of 0.7.0 to get this version. The data needs no step. Your
blocks, your styles and your header files belong to you, and an update never changes them. If a
block of yours has the class `dark` or `light`, first read "Changed".

### Added

- **Light or dark for one section.** In the Block editor, select a section or another container
  and choose **Theme**: **As the page**, **Light** or **Dark**. With **Light** or **Dark** it gets
  the background and the text colour of your site in that mode. A colour that you chose yourself
  stays. There is one exception, when you go back to **As the page**: see "Known limits". A pasted
  section that keeps its own CSS does not have this choice.
- **A new language stays hidden until you publish its home page.** You can write, preview and
  publish its other pages first. Until then its addresses answer "not found", and the language
  switcher and the sitemap leave it out. **Settings**, **Languages** says that the language is hidden
  and has a link to its home page. **Make default** opens a hidden language to visitors at once, also
  when its home page is not published: publish that home page first.
- **The look of a part.** In the Block editor, select a card, a badge, a button or another part
  from `site/parts/`, and change its colours, space, corners or border. The change is for this
  block only. In a list it is for every row. A part that does not pass on its classes (`className`)
  offers no change. When a saved change does not show, because the part has a stronger rule of its
  own, the Block editor says so and offers an Undo for it.
- **A pasted React section keeps the parts of your site.** When the section uses a part that your
  site has in `site/parts/`, such as a card, a button or questions that open and close, **From
  code** keeps it, with the look of your site. The words, pictures and icons in it become fields. A
  part that is only a picture, such as `AvatarImage`, becomes a picture field, and the part itself
  is not kept. A part that your site does not have is named, with its line: add it, then paste
  again. See "A React section that uses parts of your site" in `docs/starter/site-folder.md`.
- When the script of a newly pasted section needs a package from npm, FormulaCMS names the package
  and the command that adds it. You read it in the admin on your own computer: before you press
  **Create**, on the page of the block, and before you publish a page with it. The site works
  without the package; only that script does not run. For a section that you pasted before 0.8.0,
  the admin does not name the package.
- After **Save**, the Block editor says on how many published pages the block is, and if it is in
  the menu. For a block on very many pages it says "more than 100", or it says nothing about this.
- **Save menu** asks first when a block in a panel still has a grey picture, a missing icon, an
  empty field or a sample address. Visitors see a saved menu at once. **Save anyway** saves it. It
  looks only at the language that you edit. Before you show a menu item again that was disabled,
  look at its panel in your other languages: the item comes back in all of them.

### Changed

- **`dark:` now also works on the container that has the class `dark` itself.** Before, it worked
  only on what stands inside that container. Inside a container with the class `light`, `dark:`
  does not work any more, and the colours of your site are the light ones. When one of these
  containers stands in the other, the nearest one counts. If a block of yours has these classes,
  its look can change: check it after the update.
- **A second language without a published home page is hidden from visitors**, with all its pages.
  Versions 0.6.0 to 0.7.0 publish the home page when you add a language, so the languages that you
  have normally stay public. Look at your live site in each language after `pnpm site:prod`; if its
  pages are not there, publish its home page. Nothing is deleted. The default language is always
  public.
- **Remove** on a picture or an icon that a block must have now removes it for visitors too.
  Before, they saw a grey place.
- On a phone, a word of 16 letters or more in a title can divide, with a hyphen, when the browser
  knows the language of the page. In the other text of a block, a word that is longer than its line
  breaks.
- **Blocks** opens on your own blocks when your site has no core block. Its search looks in every
  block, also in the archived ones.

### Fixed

- A field that you emptied stays empty after you load the page editor again and select **Restore**.
- The preview in the page editor does not tremble any more at some window sizes.
- A space or corner field in the Block editor reads all that you type: `1,5` gives 2 and `2rem`
  gives 32. With `50%` the old value comes back.
- The question before you delete a menu item or its panel names the languages that lose blocks.
- The list of languages also finds a language by its English name, such as "German" for "Deutsch".

### Known limits

- **From code** refuses a React section, and names the part and its line, when a part gets code or
  another part in a prop other than `onClick`, such as `onValueChange={…}` or `icon={<Star />}`;
  when a part draws an input, a table or a list of choices; and when a button of a part cannot be a
  link.
- **From code** keeps a `Button` with `onClick`, but not what the click did in your code.
- A word in a prop of a part, such as `title="New"`, is not a field. Change it in
  `site/blocks/<type>/renderer.tsx`.
- The words of a part that is closed until a visitor opens it, such as the second tab, are fields,
  but a search engine may not find them. The accordion that a new site has keeps its words in the
  page.
- **Theme**, **As the page** can take away a colour that you chose yourself. It takes away the class
  `dark` or `light` and the two classes that **Light** and **Dark** write behind it:
  `bg-background` when it stands directly behind `dark` or `light`, and `text-foreground` when it
  stands directly behind `dark`, `light` or that `bg-background`. In a `cn()` it takes them only from
  the string that holds `dark` or `light`. It cannot know if you wrote them yourself. All other
  colours stay. When a condition in the `cn()` also sets the colour that one of these two classes
  sets, both classes stay. Without them the section or container can have no background or text
  colour of its own, and its words can be hard to read, for example over a picture. **Undo** gives
  the classes back in one step. Or choose the colours again: **Background** for the container, and
  **Text** for the container or, when it does not offer **Text**, for each text in it.
- A hidden language is hidden on your site, but it is not a secret. Somebody who asks the public
  functions of your Convex backend directly can read the titles, short texts, addresses, pictures,
  dates and tags of the pages that you published in it, and its site description. Keep what must
  stay secret as a draft.
- When a pasted section with the script of a package stands twice on one page, one copy may not
  work. For example, the first copy of an accordion may not open.

#### Go back to 0.7.0

Today's pages and messages stay. Your folder keeps 0.8.0 and your changes. On your live site each
block gets its look of the earlier version back. Steps 2 and 3 are for blocks that you made after
that version. If you made none, and only changed the look of blocks that were there before, leave
these two steps out. Do the steps in this order, while your live site still has 0.8.0:

1. Find the number of the last version that you put online before the update. `pnpm site:prod`
   printed it. It is also in the list of your versions; `docs/starter/put-online.md` says where that
   list is. `git show <its commitSha>:starter.release-lock.json` shows `"recipeVersion": "0.7.0"`.
2. Copy the texts and settings of the blocks that you made after that version. Step 3 deletes them.
3. Remove these blocks in the admin of your live site, in every language: from each page, also one
   in **Trash** or **Archive**, and from each panel of a menu. First read "Deleted and archived
   blocks" in `docs/starter/put-online.md`: it says when **Save** is enough, and how to keep
   unfinished changes private when you must publish. Leave the files in `site/blocks/` as they are.
4. **0.7.0 cannot hide a language.** After step 5, visitors see all published pages and the menus of
   a language that **Settings**, **Languages** shows as hidden. If they may see it, publish its
   home page first. If they must not see it, remove the language there first. Its texts are kept.
   0.7.0 cannot add it again as long as its home page was never published; 0.8.0 can.
5. Run `pnpm site:rollback <number>` with the number of step 1. The command shows the date, the
   number and the commit message of that version and asks `Continue? [y/N]`. Answer `y` when it is
   the right one. When a block is still there, the command stops before this question and names the
   block and its pages, and the live site stays as it is. Then do step 3 again for that block, and
   this step again.

A picture that you removed in 0.8.0 shows a grey place to visitors again, when the block must have a
picture there. Choose a picture before you publish that page again.

An icon that you removed in 0.8.0 stays away. But when the block must have an icon there, 0.7.0 can
refuse to save the page after you move the row of that icon in its list, or add or delete a row
before it. Choose an icon in that row first.

## 0.7.0

Run `pnpm site:update` in a site of 0.6.8 to get this version. The data needs no
step. Your blocks belong to you and an update never changes them, so your Contact form stays
as it is. To get the new one, follow the steps at the end of this release.

### Added

- A section with a form can be pasted in **Create block**. The form becomes a block with
  questions: text, long text, email, phone, number, date, choice, multiple choice, tick box
  and consent. After the paste, the result names what a visitor would see and a block cannot
  have, also a link in a consent that has no address yet. A hidden input, such as the name of a
  campaign, is left out and the result does not name it.
- A form that is written by hand in `site/blocks/`, see "Make a form by hand" in
  `docs/starter/content-model-authoring.md`.
- **Duplicate** works for a form, also for the new Contact form, but not for the one of
  before this release. The copy has its own answers and its own line in the filter of the Inbox.
- **Inbox** has the messages of every form in one list, with a filter by form and a search by
  email address.
- A form can also stand in a panel of the main menu. Visitors send it from every page. Without
  JavaScript, a visitor sees only the links of the menu. In the Inbox its message has "Main
  navigation" in the place of the page. A Contact form that you keep from before this release
  shows the page where the visitor was.
- `docs/starter/personal-data.md`: what a form stores about a visitor, and how to delete it.

### Changed

- The Contact form of a new site is an ordinary block. Its questions are in the code of the
  block and their words are on the page, so you can add a question, such as a phone
  number. It looks the same.
- In the Inbox, an old message is shown as its three answers, beside the new ones.
- A form that is sent twice with one press or after a lost connection is stored once. Without
  JavaScript, or after the page is loaded again, the same answers are stored again. The
  Contact form of before this release leaves out an equal message for one hour; the new one
  does not.
- A question whose words or rules changed while a visitor was writing is asked again.

### Known limits

- A form cannot send a file and cannot have steps. It has 50 questions at most: a
  paste leaves out the questions after the 50th and names them, and a form that is written by
  hand with more is refused.
- The rules `pattern` and `list` of an input are not taken from a paste. They are named in the
  result. Of `step`, a number keeps only whether it must be a whole number. The result names
  `step` when it asks for something else than whole numbers or any number.
- Without JavaScript, a browser does not ask for one box out of several. The server does.
- Words of a pasted form start in the language of the paste. The check before publishing does
  not see that a word is in the wrong language.
- AI never writes or translates the sentence of a consent.

#### Take the new Contact form in an existing site

Without these steps the Contact form works as before. The pages and the messages stay as they
are, and both forms use the same list in the Inbox.

1. Run the update and commit it. It brings the new files, but not into your block.
2. Copy `convex/lib/blocks/contactForm.ts` over `site/blocks/contact-form/descriptor.ts`, and
   `components/blocks/contact-form.tsx` over `site/blocks/contact-form/renderer.tsx`. If you
   changed your files, bring your changes over by hand. Keep your `custom.css`.
3. In the new `descriptor.ts`, give these four imports their full address:

   ```ts
   import { inputTexts, type FormInputs } from "@/convex/lib/blocks/formInputs"
   import { group, text, richText } from "@/convex/lib/blocks/primitives"
   import { buildPMDocForContract } from "@/convex/lib/richtext/build"
   import type { BlockCoverageException } from "@/convex/lib/blocks/identity"
   ```

   In the new `renderer.tsx`, change one import:

   ```tsx
   import { contactFormDef, type ContactFormBlock } from "@/site/blocks/contact-form/descriptor"
   ```

4. Run `pnpm blocks:sync`, `pnpm check:factories` and `pnpm typecheck`.
5. Look at the page with `pnpm dev`. The questions have the words of FormulaCMS in the language
   of the page, or in English when FormulaCMS has no words in that language.
6. Commit, and put the site online as always.
7. To change the words of the questions, click them in the page editor of your live site, in each
   language, and select **Save**. Visitors see them after **Publish**. It shows the whole draft of
   that page in that language, and the saved fields that all languages share, such as the social
   share image. So first finish your other changes there, or put them back.

#### Go back to 0.6.8

You lose the messages of the new forms, because 0.6.8 cannot store them. Messages of the Contact
form that you kept from before this release stay, also the ones that came in after the update.
Delete nothing yet. Do these steps in this order:

1. Find the version that had 0.6.8: the last one that you put online before the update.
   `pnpm site:prod` printed its number. Run `pnpm site:rollback <number>`. Before the command
   changes the live site, it shows the date, the number and the commit message of that version
   and asks `Continue? [y/N]`. Answer `n`: nothing changes. If a block does not fit the earlier
   code, the command stops before this question and names the block and its places. Then look up
   the number and the date in the list of your versions; `docs/starter/put-online.md` says where
   it is. `git show <its commitSha>:starter.release-lock.json` shows `"recipeVersion": "0.6.8"`.
   Always give the number.
2. Copy the answers, texts and settings that you want to keep. Steps 3 and 4 delete them, and the
   backup that the command makes in step 5 no longer has them.
3. Remove the blocks that you made after the update, while your site still has 0.7.0. Do it in the
   admin of your live site, in every language of each page:
   - A page that was never public, or whose public content does not have the block: remove the block
     and select **Save**. That is enough. Do not publish the page.
   - Every other page keeps the block in its public content until you publish it again, also a
     page that you unpublished. **Publish shows visitors the whole draft of that page in that
     language, and the saved fields that all languages share, such as the social share image.**
     First read "Deleted and archived blocks" in `docs/starter/put-online.md`. It has the steps
     that keep unfinished changes private.
   - A page in **Trash** or **Archive** counts too. The same section says what to do.
   - **A language that you add again shows visitors its published pages and menus at once.** If your
     site had a language that it does not have now, read the same section first, and section 0.6.8
     for a menu.
   - A panel of a menu: remove the block, then select **Save menu**.

   Leave the files in `site/blocks/` as they are.
4. In **Inbox**, filter by form. Open each message of a new form and select **Delete message**, then
   **Delete permanently**. If you took the new Contact form, also delete the messages that came in
   through it, and only those. They have the same name as the old ones. Do not go by the date: around
   the moment that you put the new form online, visitors could still send the old one. Open the
   message and read the words above its answers:
   - A message of the old form has three answers, under the words `Name`, `Email` and `Message`. In
     another language they are, for example, `Nom`, `E-mail` and `Message`. Keep it.
   - A message of the new form has the words that the visitor saw above the questions, such as
     `Full name (required)`. Delete it.

   If you gave the questions of the new form these same three words, look at the email that you got
   about the message. For the old form its subject has the name of the visitor, and for the new form
   the name of the form. When you are not sure, keep the message. Step 5 stops, and the live site
   stays as it is, while a message of the new form is still there.
5. Run `pnpm site:rollback` again with the number of step 1 and answer `y`. When a block is
   still there, the command stops and names the block and the page. Then do step 3 again. When a
   message of a new form is still there, the command stops and you read:
   `Today's data in the table "formSubmissions" does not fit that code.` Then do step 4 again. Each
   time, the live site stays as it is.

## 0.6.8

Run `pnpm site:update` in a site of 0.6.7 to get this version. Your blocks and your menus do
not change. The header files of your site, `site/header/main-menu.tsx` and
`site/header/phone-menu.tsx`, belong to you, and an update never changes them. To show blocks
in the main menu of your existing site, add the lines at the end of this section. A new site
has them.

### Added

- Main menu: a panel can show blocks, below its links. In the admin, open **Menus**, then
  **Main navigation**, open an item and select **Panel**. At the end of the panel, select
  **Add block**. You can choose every block that a page can have, also a block of your own.
  Visitors see it after **Save menu**.
- In the phone menu, the links, buttons and paragraphs of a block look as on a page. Your own
  file `site/parts/ui/accordion.tsx` needs no change for that.
- Each language has its own blocks in a panel. When a language is removed, its blocks stay
  stored like its other menu texts, and the question before it names them. "Menu text
  missing" also counts a panel that has blocks in the main language only.
- "Used in" of a block, the question before a page goes to the Trash and the refusal to
  delete a picture also look at the blocks in menus.

### Changed

- The refusal to delete a picture that is in use says "Remove it from Pages, menus or site
  settings". It did not name menus.

### Fixed

- The public data of a menu no longer holds the name and the address of an item or a link
  that is switched off. The menu never showed them, but a visitor with technical knowledge
  could read them.

### Known limits

- Only the main navigation can have blocks, not the footer.
- A block takes the width of the panel. A high panel can go below the lower edge of the
  window; the visitor then scrolls the page.
- A visitor who types in a form in a panel, or who sent it, keeps the panel open when the
  mouse leaves it. On a computer, a click outside the panel or another item of the menu closes
  the panel, and the typed words are gone. In the phone menu, opening another panel keeps the
  typed words. They are gone when the visitor closes the panel with its title, closes the
  menu, or selects a direct link, because a link closes the menu.
- Without JavaScript the menu is a list of its links, as before. The blocks are not in it.
- To go back to 0.6.7 after you added blocks to the menu, delete nothing yet. Do these steps in
  this order:
  1. Find the version that had 0.6.7: the last one that you put online before the update.
     `pnpm site:prod` printed its number. Run `pnpm site:rollback <number>`. Before the command
     changes the live site, it shows the date, the number and the commit message of that version
     and asks `Continue? [y/N]`. Answer `n`: nothing changes. If a block does not fit the earlier
     code, the command can stop before this question and name the block. Then look up the number
     and the date in the list of your versions; `docs/starter/put-online.md` says where it is.
     The right version is from before the update, and
     `git show <its commitSha>:starter.release-lock.json` shows `"recipeVersion": "0.6.7"`.
     Always give the number. Without it, the command takes the last earlier version with other
     code. That can still be 0.6.8, when you put the site online more than once since the update.
  2. Copy the texts and settings that you want to keep. When you remove a block from a panel,
     its words and settings in the menu are deleted. The backup that the command makes in step 4
     no longer has them.
  3. Remove the blocks while your site still has 0.6.8. Do it in the admin of your live site, in
     each panel and in every language, and select **Save menu** for each language.
  4. Run `pnpm site:rollback` again with the number of step 1 and answer `y`. When a panel still
     has blocks, the command stops and the live site stays as it is. This is true only when the
     version that comes back has 0.6.7 or older. A version with 0.6.8 can have blocks in the menu.
- Blocks of a language that your site does not have now stay stored in the menu, and you do not
  see them. They stop the command too. To remove them without showing that language, open the
  panel in the main language and select **Remove panel**, then **Save menu**. This also deletes
  the links and texts of the panel, in every language, so copy them first. To keep the panel, you
  must add the language again. **Visitors then see its published pages and menus at once**, so
  choose a quiet moment. Remove the blocks from its panels, select **Save menu**, then remove the
  language again at once.

#### The lines in `site/header/main-menu.tsx` and `site/header/phone-menu.tsx`

These lines show the blocks of a panel. Run the update
first, then change only these two files. Without the lines your menu works as before, and the
public menu does not show a block that you add.

1. In `site/header/main-menu.tsx`, find the import that ends with
   `from "@/lib/menu/public-contract"`. Add this line directly under `listCards,`:

   ```tsx
   panelSections,
   ```

2. In the same file, add these lines directly above `</NavigationMenuContent>`:

   ```tsx
   {"blocks" in item.panel && item.panel.blocks && (
     <div className={cn(panelSections(item.panel).length > 0 && "mt-6")}>
       {item.panel.blocks}
     </div>
   )}
   ```

3. In `site/header/phone-menu.tsx`, add this line directly above `</AccordionContent>`:

   ```tsx
   {"blocks" in item.panel && item.panel.blocks}
   ```

## 0.6.7

Run `pnpm site:update` in a site of 0.6.6 to get this version. Your blocks do not change.
The header file of your site, `site/header/main-menu.tsx`, belongs to you, and an update
never changes it. A new site has the repairs of the main menu below. To get them in your
existing site, copy the four places under "Fixed" into your file.

### Changed

- Main menu on a computer: when the mouse goes from one item to the next, the panel slides
  a shorter way (16 pixels).

### Fixed

- Main menu on a computer: an open panel stays within the left and right edges of the window.
- A click on an item of the main menu leaves the panel open that the mouse just opened. The
  next click closes it.
- A picture card with a link in a panel of the main menu has its picture above the text. The
  picture was small and stood beside the text.

#### The four places in `site/header/main-menu.tsx`

Run the update first, then change only this file. If you do not change it, your menu works
as before.

1. Add this import directly below the import of `menuAddress` and `MenuLink`. It must stay
   below `"use client"`:

   ```tsx
   import {
     keepInWindow,
     useMenuPanels,
   } from "@/components/public/behaviour/use-menu-panels"
   ```

2. In `MainNav`, add this line directly under `const pathname = useMenuPathname()`:

   ```tsx
   const panels = useMenuPanels()
   ```

   A few lines lower, add this line directly under the line that is only `<NavigationMenu`:

   ```tsx
   {...panels}
   ```

3. Add this line directly under the line that is only `<NavigationMenuContent`:

   ```tsx
   ref={keepInWindow}
   ```

   A few lines lower, in its `cn(`, add this line directly under `"max-w-content",`:

   ```tsx
   "data-[state=open]:data-[motion=from-end]:slide-in-from-right-4 data-[state=open]:data-[motion=from-start]:slide-in-from-left-4 data-[state=closed]:data-[motion=to-end]:slide-out-to-right-4 data-[state=closed]:data-[motion=to-start]:slide-out-to-left-4",
   ```

4. Replace `<NavigationMenuLink asChild active={current}>` with:

   ```tsx
   <NavigationMenuLink asChild active={current} className={props.className}>
   ```

   Replace `"block overflow-hidden rounded-md border hover:opacity-90"` with:

   ```tsx
   "block overflow-hidden rounded-md border p-0 hover:opacity-90"
   ```

   Replace `"mb-4 block font-medium"` with:

   ```tsx
   "mb-4 flex font-medium"
   ```

## 0.6.6

Run `pnpm site:update` in a site of 0.6.5 to get this version. Your blocks do not change.
To get the drawings in a block that you made before, paste its section again.

### Added

- **From code** keeps the drawings of the icons of a pasted section, in the colour of the
  text or in their own colours. Each drawing has the size that the section gives it, also
  from the tag around the icon. When you add the block to a page, each drawing becomes one
  file in **My icons**, and you can choose another icon as before. Logos of one height in
  one list each keep their own width, also when you choose another file. When both width and
  height differ, all get the box of the first logo.
- **Block editor**: put a picture behind a part of a block. Select the part, open
  **Background** and select **Picture**. **Strength** lets the background colour come
  through, so that the words stay easy to read. After Save, choose the photo of each page
  in the page editor. "A background picture" in `docs/starter/content-model-authoring.md`
  explains it.

### Changed

- "Not copied" names an icon whose drawing cannot be kept, and a drawing behind the content
  that is lost or loses a part, such as a gradient.
- An icon whose shapes cannot be kept at all, such as a logo with a gradient, has an empty
  icon field. It was left out before.
- **From code** accepts HTML with no space between two attributes, as a browser does.

### Fixed

- **Duplicate** copies a block with a field that is not required. It refused the block before.
- `pnpm blocks:recover` warns when the two files of a block may not fit, because you changed
  one of them by hand during a change. It names the file, the field and what to do.

### Known limits

- These drawings are not kept: with a gradient, pattern, mask, filter or text; with the
  colour of the text beside other colours; with another colour for dark or for phones; and
  with more than 65,536 characters.
- An icon can have another size than in the original when the section gives one size to the
  icon and another to the tag around it. The size in the classes or the `style` of the icon
  counts first, then the tag around it, then its `width` and `height`.
- A section whose outer tag is itself the list, so that it holds the rows directly, can be
  refused with "This section can't be copied. Use Snapshot instead." 0.6.5 refuses it too.
- In a section with CSS of its own, a logo that is wider than its place can be cut on a phone.
- A block has one background picture. **Picture** is not offered on a button, a link, the
  rows of a list, a part that your own rules in `custom.css` reach, in a block that already
  has a picture behind a part, or in a block that was pasted with CSS of its own.
- No screen removes a background picture later. **Undo** of its Save does, but it is refused
  while a page has a photo in it. A photo that you chose but did not save in an open page
  editor is then left out. The **Undo** button is only in the browser tab in which you saved,
  until you close that tab.

## 0.6.5

Run `pnpm site:update` in a site of 0.6.4 to get this version. Your blocks do not change.
To get the new fields in a block that you made before, paste its section again.

### Added

- **From code** makes a picture field for a photo that the CSS shows behind a part of a
  section, with CSS of its own or with Tailwind classes. The new picture fills the same
  place. A crop or a focal point works there too; after a crop, the focal point changes
  nothing.
- **From code** makes an icon field for a small icon that the CSS draws, for example beside
  the words of a link. The icon that you choose has the same size and place, and the
  colour of the icon when the CSS gives it one.

### Changed

- **Not copied** says of a picture in the CSS that it cannot become a picture field.

### Known limits

- A picture that repeats, a part of a larger picture with many icons, another picture for
  phones or for dark, and a picture in a title do not become a field. **Not copied** names
  them.
- A cropped picture does not fill the place of a photo that the CSS shows whole
  (`background-size: contain`).
- A React section gets no picture or icon field for a picture in its CSS. Paste its HTML.
- **Not copied** can say only "Style" for a picture in a `style` or in a Tailwind class.
- A colour of the section that your site does not know is missing, also over a photo.
  **Not copied** usually names it.

## 0.6.4

Run `pnpm site:update` in a site of 0.6.3 to get this version. Your blocks do not change.
"A section that you paste with its CSS" in `docs/starter/site-folder.md` explains the new
part.

### Added

- **From code** takes a section that is written with CSS of its own, not only with
  Tailwind classes. Paste the HTML with its `<style>`, or with its CSS beside it, also
  with its script. The block keeps the look of the section, or **Not copied** names what
  it does not keep.
- Correct the words, colours, sizes and spaces of such a block in the Block editor. The
  pasted CSS is in `site/blocks/<type>/pasted.css`. What you choose in the Block editor
  normally wins over it. In a text with formatted paragraphs, the size that the paste
  gives to the paragraphs can stay: change it in `pasted.css`.
- Words in a sentence that get their look from their tag, such as `h2 span`, come as a
  highlight. Set or remove it with the **Highlight** button. In one paste only one kind of
  tag can be a highlight. **Not copied** names the words that lose their look.

### Changed

- What a pasted section hides until its script shows it, such as a closed answer, stands
  open in **Edit** of the Block editor and in the page editor. You can correct it there.
  Visitors see the section as before.

### Fixed

- A block that is as high as the screen no longer grows without end in the Block editor.
- **Create** no longer refuses a pasted section that repeats a picture with a caption, such
  as a gallery.
- **Duplicate** also copies the photos, fonts and other files that the CSS of a block loads
  with `url()` from the folder of the block. It refuses a block whose CSS imports another
  style sheet from that folder.

### Known limits

- **From code** refuses a React section that has CSS of its own. Paste its HTML and CSS.
- Pictures and font files that the CSS loads, linked style files, also one of the same
  page, and parts that stay in place while scrolling are not copied. **Not copied** names
  them. Only Google Fonts, Bunny Fonts and the style file of a library that the script
  loads stay.
- A background picture from the CSS cannot be chosen yet: its place stays empty or grey.
- Shadows, gradients and the look under the pointer: change them in `pasted.css`.
- In **Edit** and in the page editor, a part that would cover other words, such as the next
  slide, stays hidden, and so does a part that is closed (with `display` or a height) only
  at some screen widths. Correct its words in its field in the page editor.
- In **Preview**, the last cards of a section that shows its cards on scroll can stay
  hidden. Visitors see them.
- A section with a light background of its own stays light on a dark site, unless its CSS
  has a dark version.
- When a block with a script stands twice on a page and both copies give a function the
  same name on `window`, the last one wins. Listeners such as `window.onresize` stay
  separate for each copy.

## 0.6.3

Run `pnpm site:update` in a site of 0.6.2 to get this version. "Scripts and
animations" in `docs/starter/site-folder.md` shows each point with an example.

### Added

- Put a script on every page, such as an analytics tag, or only on some pages, such as
  a booking tool: write it in `site/scripts.tsx`. A new site has this file. Only when
  your site does not have it yet, run
  `cp -n lib/site/templates/scripts.tsx site/scripts.tsx`. Then run `pnpm blocks:sync`
  or restart `pnpm dev`.
- Use an animation, a carousel or a map package in a block, for example GSAP, Motion,
  Swiper or Leaflet. Put it in a part in `site/parts/`, around your texts and cards.
- **From code** keeps the script of a section that you paste, so tabs and sliders work
  on your site. Each copy of the block on a page runs the script for itself, but functions
  that the script puts on `window` belong to the last copy. You find the script in
  `site/blocks/<type>/script.js`.
- **From code** also takes a section that is made with Motion. It copies the texts and
  the look, not the movement.
- Allow a form that sends to another company, the location, the camera or the
  microphone on your public pages: write it in `site/allow.json`. The admin stays
  closed.

### Changed

- When a package needs the browser, the error of `pnpm build` says how to load it.

### Fixed

- `pnpm dev` no longer says "Available, not copied" about files that are in your site
  already.
- Security updates for hono (GHSA-fchq-xxfc-3c5m), and for the development packages
  glob, minimatch and postcss-selector-parser (GHSA-67xj-gfww-g738).

### Known limits

- **From code** refuses a pasted section that has CSS of its own. Use **Snapshot**.
- A pasted script does not run in the page editor or in **Edit** of the Block editor.
  Look at it in **Preview** or on the public page. A text that a class hides until the
  script shows it, such as a closed answer, can stay hidden in both editors: correct it in
  its field in the page editor. A package that starts by its import alone can still react
  to a click in **Edit**; nothing of that is saved.
- A library in a pasted script that finds its parts by id or starts itself on the whole
  page can work in one copy only: put such a block once on a page.

## 0.6.2

Run `pnpm site:update` in a site of 0.6.1 to get this version. After it, entries that
are public already can take about an hour to come into your lists. You cannot go back
to 0.6.1 while a page has a list that entries fill.

### Added

- Your entries can fill a list in a block, also in a block of your own. In the page
  editor, choose the content type under "Filled by", then a tag, newest or featured,
  and how many (up to 12). Each language has its own choice. "By hand" brings your
  own rows back.
- Tags on an entry, with a name for each language, or hidden from visitors. In a list
  with a tag, drag the featured entries into your order. Save and Publish wait for a
  tag that you just typed.
- A new site has the content type Post. To add it to your site, or to give your own
  content type tags, see `docs/starter/content-model-authoring.md`.

### Changed

- The first word of the addresses of a content type can differ in each language, and a
  page can stand at that word, such as `/blog`.
- A date with a time follows the timezone of your site, also while you edit it.

### Fixed

- An entry of a content type without blocks has its own page and a live preview.
- The sitemap stays readable when you publish many pages in one day.
- Rich text: table heads stand above their columns, and code has no added backticks. To
  write below a table at the end, press Arrow down or Arrow right in its last cell; a
  click below it does not do it.
- From code keeps a link around a whole card, a picture or a title.
- Security updates for ws (GHSA-rx28-c24h-x234, GHSA-w7p6-25gg-jppr) and js-yaml
  (GHSA-2xrw-5p2q-h55j).

## 0.6.1

Run `pnpm site:update` in a site of 0.6.0 to get this version. See "Update your
site" in `docs/starter/operations.md`.

### Fixed

- Backups from `pnpm site:restore` stay: the one from before each restore, and each
  one that you downloaded with `d`. Before, a later `pnpm site:prod` could delete
  them. They take disk space; you may delete the ones that you no longer need.
- In the page editor, the first click on a button of another block works, also while
  you write in the preview. Before, the button moved away and you had to click twice.
- When "Generate proposal" is off on the Snapshot tab of the Block creator, a line
  under it says what is missing: the block name or the snapshot image.
- When an admin page takes longer than a minute to open, the admin brings you back
  to it once; if it is as slow the second time, the sign-in form appears.

## 0.6.0

0.6.0 is the first version that can be updated: from here on, `pnpm site:update`
brings newer versions into your site. There is no update from 0.5.11 to 0.6.0.
Start a new site and a new Convex deployment from v0.6.0.

### Added

- `pnpm site:update` updates your site without a rebuild. It does not replace the
  files in your `site/` folder. It works in a copy beside your site, asks you when your
  changes and ours conflict, checks the copy and shows it with your own
  content. Your site changes only after a yes from you. `pnpm site:update drop` gives
  the update up. See "Update your site" in `docs/starter/operations.md`.
- `pnpm test:update` runs the small list of tests that finds mistakes in your blocks,
  content types and functions. The update runs it. It runs all tests, `pnpm test:run`,
  only when you changed or deleted a code file of formulacms outside `site/`.
- After `pnpm site:prod`, the command names the way back, `pnpm site:rollback`,
  when an earlier version with other code was online.

### Changed

- `pnpm site:prod` stops while a change of the default language is not finished.
  It says where to finish it, and nothing is put online.
- `update-model` names each field that it removed, and says when its words will
  be deleted. To keep them, put the field back before that.

### Removed

- The code of the old converter of From code is gone. Nothing changes for you:
  From code, Snapshot and Prompt work as before, and so do your blocks.

### Fixed

- `pnpm test:run` stays green after you change your site: when you add a field to
  Hero, Rich text or Contact form with a design that draws it, make a field
  required, change French words or add a content type of your own.
- Pages in the main language now open correctly when you run `pnpm dev` with
  `127.0.0.1` as the site address.

## 0.5.11

0.5.11 supports fresh installs only; there is no upgrade path from 0.5.10.
Start a new site and a new Convex deployment from v0.5.11. Do not merge or
pull this release into an older site or reuse its Convex deployment.
`scripts/check-release-transition.ts` refuses the 0.5.10 to 0.5.11 hop as
unsupported and exits 1.

### Added

- Give a field of your block another name, and all words stay. Change its label
  in `fieldLabels` in `site/blocks/<type>/descriptor.ts`, in English and French.
  The page editor then shows the new name; your pages do not change. See
  "Change the fields of a block" in `docs/starter/site-folder.md`.
- `pnpm site:rollback` puts the earlier code of your live site online again, for
  example after a block with a wrong look. Your pages, messages and bookings of
  today stay, and so do your folder and your Git branch. Before you answer, it
  names the fields whose words visitors will not see, and the pages. It also
  names the fields that come back empty, because their words were deleted. It
  stops when the earlier code does not fit your content. See
  `docs/starter/put-online.md`.

### Changed

- `update-model` stops when an update removes a field and adds one of the same
  type in its place, because the words would be deleted. It says how to change
  only the name. To replace a field, add the new one first, then remove the old
  one in a second update.
- To have another type of field, such as a date in place of text, the messages
  and the guide now say: add the new field first, then remove the old one.
- After a lost connection, `pnpm site:prod` says that it is not known which
  version is online. Before, it said that the deployment failed. It names the
  command to run again, or `pnpm site:rollback` with the number of the earlier
  version.

### Fixed

- `update-model` keeps what your update does not name: the example texts and
  pictures, the hints for AI, the labels, the French texts, and which fields are
  not required. It replaced some of these with texts of its own.
- `review-model` and `update-model` stop when an example text is longer than a
  new limit, and name the field, the language and the limit.
- `update-model` says why it refuses a change, and it accepts a `renderer.tsx`
  that imports `./descriptor`.
- In the Block editor and in the page editor, a click reaches a text of a card
  under an empty link that covers the card, or under a title link stretched over
  it. This does not change for a big link that shows its own words. To change
  the text underneath, use the page editor's form.
- `pnpm lint` stays green after `pnpm site:prod`. It reported errors in the
  folder `.vercel`, which that command makes.
- An empty optional field in Hero, Rich text or Contact form no longer stops
  Publish. A warning names the block and the field. This holds for a field that
  you add, for the Eyebrow of a Hero and its link label, and for the button label
  and the thank-you message of a Contact form.
- In the page list of a menu entry or of a link in a block, type part of a title
  and press Enter: that page is chosen. The arrow keys move through the results.
  Before, Enter did nothing there.
- The page editor of a site with one language no longer shows two thin lines
  with nothing between them.
- A duplicated block gets its own name as its description when the old block had
  only its name there. A description that you wrote stays.
- `pnpm site:prod` never deletes the backup of the last version that went online,
  nor the newest backup that `pnpm site:restore` saved, also when it is refused
  several times. Before, a refused deployment could cost your last backup.

## 0.5.10

0.5.10 supports fresh installs only; there is no upgrade path from 0.5.9.
Start a new site and a new Convex deployment from v0.5.10. Do not merge or
pull this release into an older site or reuse its Convex deployment.
`scripts/check-release-transition.ts` refuses the 0.5.9 to 0.5.10 hop as
unsupported and exits 1.

### Added

- Your own data tables, for example for bookings. Give each table one file in
  `site/tables/`, such as `site/tables/bookings.ts`. An update never changes
  these files. The names that formulacms uses already, and every name that
  begins with `cms`, are refused, so a later table of formulacms never has the
  name of yours. See "Your own data" in `docs/starter/site-folder.md`.
- A block can show data from your site's database. A part in `site/parts/` reads
  your own table with `useLiveData` and names a sample, which the Block editor
  shows. See "Show it in a block" in the same guide.
- Change the fields of a block that pages use already. A field that you remove
  goes from the editor and from every page at once, in each language.
  `update-model` records the removal in `site/removed-fields.json`. The words of
  a recorded field are deleted everywhere, also in older versions: on your
  computer at the next start of `pnpm dev`, on the live site at the end of
  `pnpm site:prod`. Both make a backup first. When you only take a field out of
  `descriptor.ts` by hand, its words are no longer shown, but they stay stored.
  A field that you add is empty on each page, and visitors see nothing there.
  Only a required image or icon is different: visitors see a grey placeholder in
  its place until you choose one. A required icon in a button shows nothing. See
  "Change the fields of a block" in `docs/starter/site-folder.md`.
- `pnpm dev` names the file and line of a `renderer.tsx` that still uses a field
  that its block no longer has.
- The Dashboard says when a newer version of formulacms exists, on your computer
  and on the live site, with a link to the page of that version. The server of
  your site asks GitHub, keeps the answer for a day and sends nothing about your
  site. After a failed request it can ask again sooner.

### Changed

- Your own blocks: an empty field stops Publish only when it is required. A
  field with `.optional()` in `descriptor.ts` is not required.
- `update-model` refuses to change the type of a field. Remove the field and add
  a new one with another name.
- `pnpm site:push` is now `pnpm site:prod`. It deploys your code to your
  live site; `git push` only saves your code. Its messages name each version of
  your site by its date. The setting for the number of backups is in
  `formulacms.versions.json`; it was in `formulacms.push.json`. See
  `docs/starter/put-online.md`.
- While you put your live site back to an earlier version, visitors can still
  read it, but it accepts no messages and no changes. Messages that came in
  after that version stay in the backup.

### Fixed

- Block editor: the size, the line height and the text colour that you pick for
  a formatted text now change its words. Before, it had no Font size and no Line
  height cell, and its colour often stayed the same.
- From code: a formatted text keeps the pasted size of `prose-sm`, `prose-lg`
  and so on, and the pasted colour `--tw-prose-body`. Blocks that you made
  before stay as they are.
- One block that fails no longer takes the page away. Visitors see the other
  blocks, `pnpm build` goes on, and the log of the server names the page, the
  block and the error. The page editor opens, shows the other blocks and names
  the block that fails. See "When a file has a fault" in
  `docs/starter/site-folder.md`.
- `pnpm site:prod` stops when a block, the header or the footer has an error
  on a page that it builds. It names what fails, and the page when it knows it.
  Your live site stays as it is.
- The contact form keeps the text of your visitor when it cannot be sent, for
  example without a connection, or when you put a new version online while the
  form is open. A sentence says to copy the message and reload the page if a
  second try does not help.
- A contact message that a visitor sends again within an hour, for example
  after a lost connection, is in the Inbox only once.
- Duplicate copies a block with a page field. The copy starts without a page.
- Going back from a later release to this one: Settings, Media, the Inbox and
  the page editor open although your data has a field that only the later
  release knows. Settings and the page editor also save, and the field stays in
  your data. The schema check of Convex still refuses such data at a deploy:
  the older release must be deployed with that check off.
- When the Inbox cannot load, its message now says that the Inbox could not
  load. It said that Redirects could not load.
- Block editor: when a part of a block fails, only that part gives way to "No
  sample for this part". You can still change and save the rest of the block.
- A field with a date and a time shows the time that you typed, in the time zone
  of your computer. It showed another time after saving, and a change of the
  day alone moved the time on the site. Open the events that you changed in
  this way and check their time.
- Block editor: a reload just after a good save no longer says that the change
  is not saved.
- A block that formulacms makes for you shows a date with its time, in the time
  zone of your site, wherever the server stands. It showed no time, and the day
  could be wrong. A day without a time stays as written. Blocks that you made
  before keep their code: use `formatSiteDate` from `@/components/block-kit`
  there. The email about a contact message gives its time in the same zone.
- "Go to field" opens the block and puts the cursor in the empty field, also
  before the first Save. For a button or a link, the cursor goes to the part
  that is empty.
- The lists of pages for a button, a link and a menu entry show every page of
  your site. They stopped at 100, and the newest page could be missing.
- A page keeps its first publish date when you publish it again.
- The heading font of your site shows in the titles of the blocks that come with
  formulacms, on the pages for a missing address and an error, and in new blocks
  that you make with "Use site styles". A block that you make with "Import block
  styles" keeps its own font.
- Save of a page works when the tab is older than your code and still holds a
  field that its block no longer has. The field is left out, without a message.
- From code makes a list also from two lines, and from lines with a label before
  them.
- Block editor: a click opens a closed part of a block, such as an answer.
- `pnpm test:run` and `pnpm lint` stay green when you add your own tables,
  functions and blocks. The tests name each function of yours that anyone can
  call.

## 0.5.9

0.5.9 supports fresh installs only; there is no upgrade path from 0.5.8.
Start a new site and a new Convex deployment from v0.5.9. Do not merge or
pull this release into an older site or reuse its Convex deployment.
`scripts/check-release-transition.ts` refuses the 0.5.8 to 0.5.9 hop as
unsupported and exits 1.

### Added

- From code: with "Import block styles", a block keeps plain colours, text sizes
  and line heights that the pasted section writes in `style`. This holds for
  HTML and for React. Each one becomes a class, and you can change it in the
  Block editor. What cannot become a class stays out, and "Not copied" names it.
- Block editor: select a part of the block with a click, in the list of parts,
  or with the arrow that goes to the part around it. This also works for boxes,
  lists, links and buttons. The editor opens with the whole section selected.
  Icons are not in the list: click them. A part that comes from a React
  component, such as Card, can be selected too, but it has no controls of its
  own.
- Block editor: the panel shows the colour that the browser draws for the
  selected part, also when a text takes its colour from the part around it. You
  can change it for this text alone.
- Block editor: the colour menu has two groups, "This block" and "Site". A
  colour of the block changes only the mode that you see, light or dark. A
  colour of the site follows light and dark. A background can be "None".
- Block editor: with the whole section selected, "Block colours" replaces one
  colour everywhere in the block in one step, in texts, backgrounds and borders.
- Block editor: a part has a Border row. Choose "None" or a colour, and set the
  width of all sides together or of each side.
- Short texts of a new block, such as a badge, a name or one paragraph, can have
  bold, italic and links. In the Block editor, select words and press Bold,
  Italic or Link. A link there leads nowhere ("#"). The content editor sets the
  real address in the page form, in a small editor with the same three buttons.
  Some texts stay plain, for example a text inside a link, a button or a label.
  The three example blocks keep their fields.

### Changed

- The Block editor no longer has a language menu. It shows one example text: the
  French one when French is the main language of the site, else the English one.
  The texts of your pages are not changed.

### Fixed

- A block with a link inside the button of your site (`site/parts/ui/button`)
  can be duplicated, when the button has `asChild`, holds only the link and has
  no other property than `variant`, `size` and `className`.
- "Add link": a click in the address field or in the page search puts the cursor
  there. Before, only the Tab key reached them.
- Block editor: an example text with a link can be changed.
- Page preview: a link in a short text keeps its underline while you write in
  the text.

### Known limits

- From code: a text without a colour of its own can be almost invisible in dark,
  when the pasted section has a light background and you made no dark version.
  Pick a colour for the text in the Block editor.
- From code does not copy the letter spacing in a `style`, the border colour in a
  `style` when one side has a colour of its own, or the look of bold words inside
  a text. "Not copied" names them. Fonts, `var(...)`, `clamp(...)` and gradients
  in a `style` are not copied either.
- Block editor: when a list draws lines between its cards, you cannot change
  this line on one card.
- Block editor: "None" and a first border count for all screen sizes, also when
  you chose the phone. A width counts only for the chosen screen size.
- Block editor: "This block" is missing or a row is grey where a change could
  also change another part or the other mode. A colour with a condition in the
  code is an example.
- On a phone, Bold and Link cannot be reached in the Block editor. Use a wider
  window.
- Block editor: a text of several paragraphs is one part. You cannot select one
  paragraph of it.
- A link that keeps "#" on a page leads to the top of that page. The check
  before publishing does not name it.
- A link inside another component than the button of your site still stops
  Duplicate. The message is "The field primary.link1 cannot be copied", with the
  name of your field. Nothing is written.
- A site without any block cannot be built, and the last block cannot be
  deleted in the Blocks list. Create another block first.
- Hero cannot be duplicated. Create a new block instead.
- The before and after pictures in the Block editor are not marked as old after
  you change a font file outside `site/fonts/`, a part in `site/parts` or a word
  in `site/text`. The block and the public page are right.
- The small picture of a block in the Blocks list keeps the old look after you
  change the colours of the site, until you save the block in the Block editor.
- When a block name is taken, the preview shows the name that you typed, and
  Create saves it with a number, for example "Visit us 2".
- The 404 page for an address outside every language shows your words, but not
  your font. The button of a 404 page keeps its round corners.
- In the preview of the Contact form, the hints stand on the border of the
  fields. The public form is right.
- The preview of a menu in the admin keeps the look of formulacms. It does not
  show your own header.
- When the code of the header or the footer itself fails on the built site, its
  place stays empty and the rest of the page stays. `pnpm dev` shows the error
  instead. Another fault in a server file of `site/`, for example in a part
  inside the header, stops `pnpm build`, or shows visitors the error page.
- The setting for light and dark mode is not in `site/`. It is one line in
  `config/site-modes.ts`.
- The fixed texts of the Contact form, such as the field labels and the error
  messages, are not in `site/`. They are in `lib/i18n/public-message-catalog.ts`.
- The other known limits of 0.5.8 still apply, except where a line above names
  the change.

## 0.5.8

0.5.8 supports fresh installs only; there is no upgrade path from 0.5.7.
Start a new site and a new Convex deployment from v0.5.8. Do not merge or
pull this release into an older site or reuse its Convex deployment.
`scripts/check-release-transition.ts` refuses the 0.5.7 to 0.5.8 hop as
unsupported and exits 1.

### Added

- Your site has a folder of its own, `site/`. When it is not there yet,
  `pnpm dev` makes it. It holds the colours, corners and space, the fonts, the
  header and the footer, the frame of a page, fixed words such as "Menu", the
  buttons and other parts, the blocks and the content types. Commit it, with
  the generated files that change with it: without `site/` the build stops and
  says so. A formulacms update never changes a file in this folder. The setting
  for light and dark mode and the fixed texts of the Contact form are not in
  it, see Known limits. `docs/starter/site-folder.md` says where to change what.
  <!-- #414 #416 #417 #418 #419 -->
- When `site/` is there, every block and content type that you create is written
  into it, and the Block editor saves there. Run `pnpm content-type:new` only
  when `site/` is there: a content type of yours that is older than the folder
  stops the step that makes the folder. While that step runs, the command
  refuses. <!-- #417 #419 -->
- Hero, Rich text and Contact form are your own copies in `site/`.
  Change them, or delete them in the Blocks list. A deleted example does not
  come back. <!-- #418 -->
- `npx shadcn@latest add <name>` puts a new part, for example `badge`, in
  `site/parts/ui/`. It does not change the admin. <!-- #418 -->
- `pnpm site:first-copies` makes the folder without starting the site.
  <!-- #419 -->
- The build stops when a code file in `site/` imports a formulacms file that an
  update could move. The message names the file and the import. Test files are
  not checked.
  <!-- #419 -->

### Changed

- Rename, Archive, Restore and Delete of a block are now in one place, the
  Blocks list. The Block editor and the page of a block no longer have them.
  <!-- #415 -->
- An archived block cannot be changed in the admin until you restore it.
  <!-- #415 -->
- A block that a page uses cannot be archived or deleted, also when the page is
  in Trash. The window names the pages, at most 100. A block that no page uses
  is deleted after one question; you do not have to archive it first. When
  other code of your site still imports the block, the block stays and the
  window names the file. Test files are not checked. <!-- #415 -->
- A block has one name for all languages. Preview of a new block waits until
  you write a name. <!-- #415 -->
- The public site has its own buttons and other parts, apart from the admin. A
  new site looks the same as in 0.5.7. <!-- #416 -->
- `pnpm test:run` and `pnpm check:tokens` pass in your site also after
  you change its colours, fonts, header, footer and words, or delete the three
  example blocks. `pnpm check:tokens` lists colour pairs that are hard to read,
  with their numbers. Your colours do not stop it. The admin colours of
  formulacms do, and a style file with a fault in its code.
  Of your own blocks, `pnpm test:run` checks only a few basic rules, for example
  that each one has an `aiHint`. <!-- #419 -->

### Fixed

- The title of a main menu entry under the pointer can be read with every
  accent colour. <!-- #419 -->
- The 0.5.7 text on From code was too simple in two places. When only the
  choice of an icon is uncertain, From code can make an icon field, and you
  choose the icon. Rows with a second paragraph stay one list only when both
  paragraphs end as a sentence.

### Known limits

- A site without any block cannot be built, and the last block cannot be
  deleted in the Blocks list. Create another block first.
- Hero cannot be duplicated. Create a new block instead.
- A block with a link inside a button of `site/parts` cannot be duplicated. The
  message is "The field primary.link1 cannot be copied", with the name of your
  field. Nothing is written.
- The before and after pictures in the Block editor are not marked as old after
  you change a font file outside `site/fonts/`, a part in `site/parts` or a word
  in `site/text`. The block and the public page are right. <!-- #418 -->
- The small picture of a block in the Blocks list keeps the old look after you
  change the colours of the site, until you save the block in the Block editor.
- When a block name is taken, the preview shows the name that you typed, and
  Create saves it with a number, for example "Visit us 2". <!-- #415 -->
- The 404 page for an address outside every language shows your words, but not
  your font. The button of a 404 page keeps its round corners. <!-- #418 -->
- In the preview of the Contact form, the hints stand on the border of the
  fields. The public form is right. <!-- #418 -->
- The preview of a menu in the admin keeps the look of formulacms. It does not
  show your own header. <!-- #416 -->
- When the code of the header or the footer itself fails on the built site, its
  place stays empty and the rest of the page stays. `pnpm dev` shows the error
  instead. Another fault in a server file of `site/`, for example in a part
  inside the header, stops `pnpm build`, or shows visitors the error page.
  <!-- #416 -->
- The setting for light and dark mode is not in `site/`. It is one line in
  `config/site-modes.ts`.
- The fixed texts of the Contact form, such as the field labels and the error
  messages, are not in `site/`. They are in `lib/i18n/public-message-catalog.ts`.
- The other known limits of 0.5.7 still apply, except where a line above names
  the change.

## 0.5.7

0.5.7 supports fresh installs only; there is no upgrade path from 0.5.6.
Start a new site and a new Convex deployment from v0.5.7. Do not merge or
pull this release into an older site or reuse its Convex deployment.
`scripts/check-release-transition.ts` refuses the 0.5.6 to 0.5.7 hop as
unsupported and exits 1.

### Added

- From code takes a pasted React section (JSX or TSX), not only HTML.
  Preview, Create and the corrections in the Block editor are the same as for
  HTML. formulacms reads the code and never runs it. In 0.5.6 the answer was
  "JSX and TSX conversion is not supported yet." <!-- #412 -->
- When a React section takes texts, links or lists through its props from
  another file, the message names the missing values and the lines to copy.
  Copy those lines and press Paste: they are added below the section. Then
  press Preview. <!-- #412 -->
- An icon of a React section becomes an icon field that you fill. This holds
  for an icon that is drawn in the pasted code and for an icon of Heroicons or
  Lucide. The field has the size of the pasted icon. A sign that the code swaps
  for another when a part opens, such as plus for minus, can keep both icons.
  This needs two different icons in the same place, in the same tags, without a
  Tailwind display class that has a condition, such as `md:block` or
  `dark:hidden`. Otherwise the block keeps only the icon that shows at the
  start, if there is one. When an icon is left out, "Not copied" says "Hidden
  part", without its name. An icon that only turns keeps its look of the start,
  and no message says so. <!-- #412 -->
- "Not copied" also covers React code that was left out, for example: Code of
  "Photo" (replaced by an image field). For a part that shows only after a
  click it says "Hidden part", without a name. <!-- #412 -->

### Fixed

- Page preview: click a list item of your own block, type at once, and every
  letter is kept. In 0.5.6 the first letters could be lost, and no message said
  so. For phones and tablets, see Known limits. <!-- #411 -->
- From code: rows that repeat, such as questions and answers, stay one
  list also when some rows have a second paragraph and are otherwise alike.
  This is true for HTML and for React. In 0.5.6 such rows became separate
  fields, and you could not add, remove or move a row. <!-- #412 -->
- Block editor: Save no longer waits about a minute for a picture that
  phones do not show. <!-- #412 -->

### Known limits

- From code: colours and fonts that are written in `style={{...}}` are
  not copied. "Not copied" names them, without their value. <!-- #412 -->
- From code cannot open your other files. When the message names missing
  values, copy the lines that it names and press Paste. Paste adds them below
  only while that message is shown. If you change the name of the component by
  hand, or press Paste a second time before the next Preview, Paste replaces
  the whole text. <!-- #412 -->
- From code: a value that the section imports itself, such as
  `import { heading } from "./copy"`, is not asked for by name. The message
  names only the line that uses it: "FormulaCMS can't read the code on line 3.
  Paste the HTML version of this section instead." Write the value in the
  pasted text, directly below the section: `const heading = "Spring"`. Lines
  that use the section come after it. <!-- #412 -->
- From code refuses React code that has no certain result, and names
  the line: "FormulaCMS can't read the code on line 12. Paste the HTML version
  of this section instead." This also happens for an icon that comes from your
  own files or from a package other than Heroicons and Lucide. No AI is paid for
  this answer. <!-- #412 -->
- A React component without clear signs of React is read as HTML.
  <!-- #412 -->
- From code: rows stay separate fields when only some of them have
  three or more paragraphs, when a second paragraph has another look than the
  first, when the words above it do not end as a sentence, or when the rows are
  not otherwise alike. You can change each row, but not add, remove or move
  one. <!-- #412 -->
- From code can refuse an HTML section with questions that a script opens, when
  its buttons have only `aria-expanded`. The message is "This section can't be
  copied. Use Snapshot instead." and comes after a paid AI call. When the
  section is accepted, the questions do not open in the block: visitors read
  only the answers that were open in the paste. Paste the React version of the
  section if you have it: its questions can open, see the next line.
  <!-- #412 -->
- From code: a part of a React section, such as an answer, opens in the block
  only when it is a `details` tag, or when a `button` with `aria-expanded`
  opens it and the click does nothing else. In other cases it does not open, or
  the paste is refused with its line. <!-- #412 -->
- From code refuses an HTML section with a long form beside a heading.
  The same section in React is accepted, without the form. <!-- #412 -->
- An icon field of a new block starts empty. Until you choose the icon, visitors
  see a grey shape, or nothing when the icon is part of a button. The check
  before publishing names each icon that still shows the grey shape, and you can
  still publish.
- Page editor: every part of a block that opens and closes stands open there,
  so the preview shows only the icon of the open part. The icon of the closed
  part shows in the form and on the page.
- From code: a formatted text, such as an answer, can have another size than in
  the pasted code (seen: 16 pixels, not 14), and no message says so.
- From code: a part that stays in view while the page scrolls (`sticky`)
  scrolls with the page in the block, and no message says so.
- Page preview, seen at 390 and 820 pixels wide: a click on a list item of your
  own block takes no letters, because the form is hidden there. Use a wider
  window. <!-- #411 -->
- Page preview: after a click on a list item, the page scrolls to its field in
  the form, and the preview can leave the screen. <!-- #411 -->
- The other known limits of 0.5.6 and 0.5.5 still apply, except where a line
  under Added or Fixed names the change.

## 0.5.6

0.5.6 supports fresh installs only; there is no upgrade path from 0.5.5.
Start a new site and a new Convex deployment from v0.5.6. Do not merge or
pull this release into an older site or reuse its Convex deployment.
`scripts/check-release-transition.ts` refuses the 0.5.5 to 0.5.6 hop as
unsupported and exits 1.

### Fixed

- Page preview: the letters that you type in a title or a text are kept, also
  when you click and type at once, or go fast from one block to another. In
  0.5.5 the first letters could be lost, and no message said so. For the items
  of a list, see Known limits. <!-- #407 -->
- Page preview: the notice "The list changed while you were editing" could come
  in 0.5.5 when nobody changed the list: right after you made a new block, or
  when you typed fast in two blocks. These two causes are repaired. If the same
  text was saved in another tab, your Save is still refused. <!-- #407 -->
- After Create or Duplicate, the block page and the block list show the state of
  the new block: it is getting ready, it is ready, or it is not ready yet and
  you can press "Try again". The page picker says when a new block is not ready.
  In 0.5.5 the page picker could leave out a new block for minutes, and no
  message said so.
- The Duplicate window says so when the block that you copy is not ready.
- When Convex does not take a new block, formulacms tries again by itself. In
  0.5.5 the block stayed out until the next file change or a restart of the
  development server.

### Known limits

- Page preview: a click on a list item of your own block puts the cursor in the
  form, not in the preview. Letters that you type before the cursor is in the
  form are lost, and no message says so. Wait for the cursor, then type.
- In local development, creating a block in another tab can reload the page
  preview and stop your typing there without a message. Finish and save your
  text before you create another block.
- In local development, the page preview can become unavailable when the
  computer or the connection is slow. Press "Retry preview". Your text is kept.
- Page preview: Ctrl+B in the same moment as you select a text does nothing.
  Press it again, or use the Bold button. <!-- #407 -->
- The open Duplicate window can say that the block that you copy is not ready
  when its state is only unknown. This can happen after the connection to Convex
  is lost, or when somebody archives that block in another tab. No block is
  lost.
- When one block is not ready and another is still getting ready, the page
  picker shows only the message for the first. The block list shows both.
- A block that is not ready can say that Convex could not be reached, also when
  Convex answered and refused the block. Look in the terminal of the
  development server: when Convex refused the block, the reason is usually
  there.
- If the development server stops or restarts while Create is still working, no
  message says so. The block can appear in the page picker, but it is not
  finished. Run `pnpm blocks:recover` in the terminal. It removes that block.
  Then create it again.
- A block list that is open in another tab does not follow Archive and Restore.
  Load that page again.
- When Convex is away for longer (seen after about 35 seconds), open admin tabs
  can go to the sign-in and stay there, also when Convex is back. Open the admin
  again.
- The other known limits of 0.5.5 still apply, except where a line under Fixed
  names the repair.

## 0.5.5

0.5.5 supports fresh installs only; there is no upgrade path from 0.5.4.
Start a new site and a new Convex deployment from v0.5.5. Do not merge or
pull this release into an older site or reuse its Convex deployment.
`scripts/check-release-transition.ts` refuses the 0.5.4 to 0.5.5 hop as
unsupported and exits 1.

### Added

- From code uses AI to turn a pasted HTML section into a block of
  your own. Preview of pasted code works only when AI is on and the Block
  creator is connected in Settings, AI. When it is not, the page says so and
  has a button to the right setting. The rules of 0.5.4, which made no AI call,
  are no longer used on this screen. <!-- #396 #397 -->
- From code asks for the look of the block. "Import block styles" keeps the
  look of the pasted code. "Use site styles" gives the block the colours, the
  font and the corners of your site. A block with the site styles follows a
  later change of the site colours. <!-- #401 #402 -->
- "Create a dark version" in From code: AI adds dark colours to a pasted
  section that has none. The light look stays as it was. The box stands under
  "Import block styles" and shows only with that choice, and only when your
  public site shows dark: `SITE_MODES` in `config/site-modes.ts` is `"both"` or
  `"dark"`. A new project shows light only, so it has no box.
  <!-- #386 #396 #403 -->
- An icon or a picture between two texts of a pasted line that is no title
  stays in its place, and each text has its own field. A pasted label that is
  the title of a group of links is a text of its own. <!-- #404 -->
- From code names what it did not copy, such as a form, before you press
  Create. With the site styles it also names places that kept their pasted
  colour, and texts that can be hard to read. <!-- #398 #401 -->
- Prompt shows the real block before it is saved. Describe the block, press
  Preview, change your words until the block is right, then press Create.
  Preview needs AI here too. <!-- #398 -->
- Settings has a new field, "About your site". It shows while AI is on, and AI
  uses what you write there. AI writes a missing fact in brackets, such as
  [Price]. <!-- #398 -->
- Create saves exactly the block that the preview showed. It makes no second
  AI call. A preview is kept for one hour. <!-- #389 #396 #398 -->
- Block editor: replace a text, background or border colour, or the background
  colour under the pointer, with a colour of your site. The block then follows
  a later change of that colour, in light and in dark. <!-- #390 #391 -->
- Block editor: one button gives a part of the block the corner of your site.
  <!-- #391 -->
- Block editor: set the text size and the line height of one block.
  <!-- #390 -->
- Parts of a block that open and close stand open in Edit, so that you can
  correct their text. Preview and the public page work as before. <!-- #394 -->
- A block can hold a link in each row of an inner list, and an icon inside a
  link. <!-- #382 -->
- An empty icon shows a grey shape of the same size, so nothing moves when you
  choose the icon. A click on the shape opens the icon field. <!-- #381 -->
- Page editor: each list item and each button has an up arrow and a down
  arrow. They work with the mouse and with the keyboard. <!-- #375 -->
- You can archive every block, also Contact Form, Hero and Rich text. An
  archived block stays on its pages, but nobody can add a new copy. You can
  delete a block after you archive it. A block that is still used cannot be
  deleted, and the message says where it can be used. <!-- #392 #395 #399 -->
- `pnpm site:push` stops before anything changes when a page of the live site
  still uses a block that your code no longer has. It names the pages.
  `pnpm site:restore` stops when a backup needs a block that its code does not
  have. See `docs/starter/push.md`. <!-- #394 -->
- One line in `config/site-modes.ts` decides if the public site shows light,
  dark or both. Build the site again after you change it. <!-- #386 -->

### Changed

- The public site of a new project shows light only. Before, it followed the
  visitor's device. Set `SITE_MODES` in `config/site-modes.ts` to `"both"` to
  bring that back. <!-- #386 -->
- A page has a name in place of a Heading. The name stands in lists, menus and
  the browser tab. The page prints no heading 1 of its own. <!-- #390 -->
- The Hero is a normal block. It has its own title, which starts at heading 1.
  You can add, move, repeat and remove it at any place on a page.
  <!-- #390 -->
- The heading level that you choose, H1 to H6, is the tag on the public page.
  formulacms no longer calculates or corrects a level. The page editor still
  warns about a page without a heading 1 or with more than one; you can still
  publish. <!-- #386 #388 #390 -->
- An empty title or heading in a block never stops Publish, and the public page
  prints no empty heading tag. An empty body, an empty button label and a page
  without a name are still refused. <!-- #385 #390 -->
- A link without an address stays in the text of a block. Visitors see plain
  words until you fill in the address. The check before publishing names it
  once per block, and you can still publish. <!-- #393 -->
- A title can take several lines. In the editors, Shift+Enter adds a line break
  to a title. A line of a title never ends inside a word. <!-- #399 -->
- Create block has one block name, one Preview button and one place for
  messages above its three tabs. <!-- #400 -->
- From code refuses a site header, a site footer, a menu bar or several blocks
  in one paste with a clear sentence. When the pasted code shows it clearly,
  this happens before AI is paid. A less clear one goes on to AI. It can become
  a block, or be refused after a paid AI call. <!-- #394 #397 -->
- From code leaves out a form or a table inside a section, and makes a block of
  the rest. A map or a video becomes a picture field. <!-- #397 #399 -->
- A closed menu or panel of a pasted section stays in the block, hidden. You
  can edit its words and links. <!-- #399 -->
- The archive mark of a block is part of your code. Archive writes it in the
  blocks manifest, and the live site gets it when you commit and deploy.
  <!-- #392 -->
- A public page leaves out a block that your code no longer has, instead of
  failing. <!-- #394 -->
- The public header shows the menu button when its full row does not fit. This
  also holds on tablets and laptops. <!-- #379 #383 -->

### Removed

- The review of fields and "Generate proposal" in the Prompt tab. The preview
  takes their place. <!-- #398 -->
- The command `retry-cleanup` of the block command line. <!-- #392 -->

### Fixed

- Page editor: a click in the preview no longer moves the whole window. Save
  and Publish stay on the screen. <!-- #384 -->
- Page editor: in a list inside a list, dragging a person to another team no
  longer moves the teams. <!-- #377 -->
- Page editor: a click on the edge of a block in the preview puts the cursor in
  the first text of the block. <!-- #392 -->
- A title keeps its level after save, translation, publishing and the restore
  of a version. Before, H4 to H6 could change. <!-- #386 -->
- Menu editor: a link in the admin side menu and Sign out ask before unsaved
  changes are lost. <!-- #380 -->
- Menu editor: a full address of your own site shows as the chosen page right
  after Save. <!-- #380 -->
- Settings refuses an empty site name. Text that you type during a save is no
  longer lost. <!-- #376 -->
- The public header fits on phones and tablets. Without JavaScript, visitors
  get plain language links and the menu links. <!-- #379 #383 -->
- A page stays readable when you turn off its language while a visitor has it
  open. <!-- #379 -->
- Log out in the phone menu no longer leaves the old account in the full menu.
  <!-- #383 -->
- Preview in Create block works at the first press after a short login has
  ended. <!-- #400 -->
- An edit that you save during a refused delete of a block stays.
  <!-- #395 -->
- Delete, Archive and Restore of a block say that they are done only after the
  backend has confirmed it. When the backend refuses, the files go back and the
  message says why. <!-- #396 #399 -->
- Create block and Duplicate refuse a block name of more than 61 letters and
  digits. Spaces do not count. Before, a name that was too long stopped every
  later update of the backend. <!-- #396 #404 -->
- Security update for minimatch. <!-- #376 -->

### Known limits

- From code reads HTML only. It refuses a pasted React component with
  "JSX and TSX conversion is not supported yet."
- The Snapshot tab has no Preview of the finished block. Use Prompt or
  From code to see a block before it is saved.
- Not every pasted section becomes a block. In our last large test, on
  code from before the final repairs, 87 of 100 free sections did.
  <!-- #397 -->
- Create block, the Block editor, Archive and Delete work in local development
  only. A production build has no Blocks pages. <!-- #400 -->
- A block runs no script. A menu, tab, filter or dialog that needs a script
  stays hidden or at rest. <!-- #399 -->
- A block cannot hold a form or a table from a paste. A paste that is mostly a
  form, or only a table, is refused. <!-- #394 #397 -->
- From code does not copy the address of an image. Choose the image on the
  page.
- From code does not copy a `<style>` element or a `style` attribute.
- A block cuts off what lies outside its own edges, such as a menu that opens
  below the section or the ring around a focused button. <!-- #397 #399 -->
- "Not copied" names what the check finds. The list can be incomplete.
  <!-- #398 -->
- A title is one field, so a pasted icon cannot stay between the words of a
  title. Check its place in the preview. <!-- #404 -->
- When AI writes a pasted label as a paragraph, the space around it can differ
  by a few pixels, and no message says so. <!-- #404 -->
- "Create a dark version" checks texts and icons only. Lines, card frames and
  the surface of a button can be hard to see in dark.
- A colour that you choose in the Block editor can make a text hard to read,
  and no warning says so. <!-- #391 -->
- Block editor: the colours of gradients, of lines between items, of one side
  of a border and of text under the pointer keep their pasted value.
- Block editor: a long formatted text has no text size and no line height
  control.
- One of several equal items that must stand out, such as a middle price, is
  marked by its place in the list. After a move, another item stands out.
  <!-- #398 -->
- If the connection to the backend fails, a finished AI answer can be lost, and
  the next Preview can start a new paid AI call. <!-- #396 #400 -->
- After you sign out in another tab, Create block goes to the sign-in, and the
  pasted code and the name are gone. <!-- #400 -->
- The admin cannot bring back a deleted block. Git can, when the block was in a
  commit. Archive is the choice that you can undo.
- An old published version that contains a deleted block can no longer be
  restored.
- Duplicate page refuses a page that holds an archived block. <!-- #392 -->
- When a delete is refused because the backend stopped, the message can name
  the wrong reason, such as an ended sign-in. The files go back.
  <!-- #396 #399 -->
- `pnpm site:push` checks the backup, not the live site at the moment of the
  deploy. A page that somebody publishes between the two with a deleted block
  shows without that block.
- Menu editor: Back and Forward of the browser, the command palette and Help
  still leave without a question, and unsaved changes are lost. <!-- #380 -->
- After you change the languages of the site, a public page that was already
  open shows every language as not available until it is loaded again.
  <!-- #379 -->
- A very long word in the title of the Hero is cut off on a phone. About 15
  letters fit on a screen of 320 pixels.
- On a site that shows dark only, the "Page not found" page is white for a
  moment. This is an open fault of Next.js. <!-- #386 -->
- Without JavaScript, an address that does not exist shows a blank page.
- Right after Create or Duplicate, the page editor can need about 10 seconds
  before it knows the new block. Until then the page picker may not offer the
  block, or may offer it before Save of the page works, and a title that you
  click in the preview can show "The list changed while you were editing". Wait,
  then press Discard and click again, or use the form. If it stays, restart the
  development server.
- When a page editor opens on a slow connection, the first letters that you
  type in the preview can be lost, and no message says so. Wait a moment before
  you type there, and check the text before Save.
- Right after the page editor opens, a fast double-click or triple-click on a
  title may not select a word. Click again.

## 0.5.4

0.5.4 supports fresh installs only; there is no upgrade path from 0.5.3.
Start a new site and a new Convex deployment from v0.5.4. Do not merge or
pull this release into an older site or reuse its Convex deployment.
`scripts/check-release-transition.ts` refuses the 0.5.3 to 0.5.4 hop as
unsupported and exits 1.

### Added

- From code: in local development, Blocks > Add block > From code turns
  a pasted Tailwind section of static HTML into a block. It uses fixed
  rules and makes no AI call. Each text and image of the paste becomes a
  field that you fill in the page editor. A link or button with a plain
  text label becomes a link field. A link inside a sentence, around a whole
  card or with only an icon is not kept as a link. From code reads HTML
  only: a pasted JSX or TSX component is refused with "JSX and TSX
  conversion is not supported yet." and no block is created.
  <!-- #343 #347 #349 #352 #355 -->
- From code works with the AI module off. Add block then opens on the From
  code tab, and the Prompt and Snapshot tabs ask you to turn on AI.
  <!-- #363 -->
- From code shows a preview next to the form before Create, in light and
  dark. <!-- #346 #352 -->
- The From code preview shows the block and its messages. It does not list
  the page fields, and no message starts with a line number. Each message
  shows once.
- From code keeps the pasted classes, including `dark:` classes, container
  variants such as `@md:` and plain bracket values such as `min-h-[75vh]`.
  A class it cannot keep is left out, with a warning. Each image shows a
  placeholder at its pasted size. A pasted button that becomes a link keeps
  its height and spacing. <!-- #350 #354 #357 #359 #365 -->
- A block that From code creates follows dark mode for white and pale
  neutral backgrounds and for dark neutral text. This applies only when the
  paste has no `dark:` classes of its own. <!-- #369 -->
- From code shows its warnings and refusal reasons in the admin language,
  English or French. <!-- #360 #361 -->
- Create and Duplicate refuse a block name that a block on your pages uses
  or used before. <!-- #370 -->
- Each block has its own style file, `components/blocks/<type>.custom.css`.
  It loads in the last cascade layer, so a rule you write there wins without
  `!important`. The block wrapper carries `data-block="<type>"` and is a
  size container. <!-- #308 #350 -->
- Block editor: Duplicate creates an independent copy of a saved block under
  a new name. <!-- #339 -->
- Block editor: a Rounded corners group, and a marker that shows which side
  of a margin or padding you are editing. <!-- #338 -->
- Block editor: Phone, Tablet and Desktop views. A padding, margin or gap
  that you set in one view stays in that view. <!-- #296 -->
- Block editor: the preview has its own light and dark switch. It does not
  change the admin theme. <!-- #344 -->
- Icons: a block can declare an `icon()` field. The page editor has an icon
  picker with 311 system icons and a My icons tab for icons you upload to
  the Media library. <!-- #314 #315 #318 -->
- Buttons and menu links can have an icon, left or right of the text.
  <!-- #325 #336 -->
- Media library: every file has a Kind, Image or Icon, with a filter. SVG
  files upload and are stored as uploaded. <!-- #316 -->
- Block creator: Snapshot has a design width field for the picture, and
  From code has a Paste button that pastes from the clipboard. <!-- #340 -->
- Block creator: after a block is created, the block editor opens.
  <!-- #305 -->
- A block title or text can be heading 1. The page editor warns when a page
  has no heading 1 or more than one; "Publish anyway" still publishes.
  <!-- #304 -->
- When you change the address of a published page, its published child
  pages move with it. Old addresses redirect to the new ones. <!-- #286 -->
- The Archive and Trash questions name the published pages under the page
  that will become unavailable. <!-- #273 -->
- Trash is refused while a published page uses the page through a relation
  field. The Trash question names the menus the page is in, and Unpublish
  names the language. <!-- #268 -->
- Settings > Account has a time zone, a 12-hour or 24-hour clock and a date
  format. Every admin date follows them. <!-- #287 -->
- `pnpm site:push` backs up and deploys your own application, and
  `pnpm site:restore` puts a recorded push back. See `docs/starter/push.md`.
  <!-- #292 -->
- `pnpm blocks:recover` restores block files after an interrupted write.
  <!-- #280 -->

### Changed

- Next.js is at 16.5.2. <!-- #358 -->
- The production build (`pnpm build`) runs Turbopack. <!-- #345 -->
- The starter ships two example blocks, Hero and Rich text, and the Contact
  form block of the Form module. The block type names are now `hero` and
  `rich-text`. <!-- #254 -->
- Publish needs the page Heading, the address and every required block
  field. Save accepts an empty Heading. The grey placeholder image is a
  warning and no longer blocks Publish. <!-- #270 -->
- After a page has saved a block, the block's field list stays fixed. A
  definition change that adds, removes, renames or retypes a field is
  refused with the reason. <!-- #337 -->
- After the first publication, a page's address no longer follows its
  Heading. Settings shows the live address. <!-- #277 -->
- formulacms no longer adds its own padding or margin to a block. The space
  comes from `--public-block-padding` and `--public-block-margin` in
  `app/globals.css`. <!-- #301 -->
- The formulacms CSS no longer uses `!important`, and `app/globals.css`
  declares the full layer order first. <!-- #306 -->
- Blocks use the same design tokens in the block editor, the page editor
  preview and the public site. <!-- #291 -->
- The Hero block follows its own width, not the screen width. <!-- #310 -->
- Block editor: a simpler top bar with language, Undo, Redo, Discard and
  Save. Spacing shows plain pixels, and Gap has a horizontal and a vertical
  value. <!-- #295 -->
- The Contact form block is a one-column form with Full name, Email and
  Message. You edit its heading, its Send label and its thank-you message.
  A visitor sees an error summary with links to the fields, and each error
  clears while they correct the field. <!-- #317 #320 -->
- When the Form module is off, public pages do not show the Contact form
  block. Nothing is deleted. <!-- #321 -->
- You can always switch off Form, Inbox, Email, SMTP, Resend, Redirects or
  AI. One warning says what stops. The data is kept. <!-- #298 -->
- When you switch AI on, formulacms saves its default instructions, presets
  and spending cap once, in the admin language. Settings > AI shows the
  saved assistant instructions and lets you reset them to their defaults.
  <!-- #293 -->
- Block refusal messages in Admin > Blocks name the rule and the fix. A
  heading count or order problem is a warning and no longer refuses the
  save. <!-- #326 -->
- Hand-written block definitions pass the same checks as created blocks.
  <!-- #285 #288 #289 -->
- A redirect that you make sends `Cache-Control: no-store`, so a browser
  asks the site each time. <!-- #299 -->
- The Reply button on a contact message now reads “Reply in your email app”.
  <!-- #294 -->
- Custom content-type renderers no longer receive a `bylines` prop.
  <!-- #275 -->
- A block has no size limit on its generated code, for From code and the AI
  Block creator. From code has no paste limit of its own (was 80,000
  characters): it refuses only a paste larger than the server can receive
  (14 MiB), and adds its automatic dark colours to large blocks too.
- A block can have any number of lists, nested to any depth, and a list can
  allow any number of rows. The limits of 4 named lists, 2 list levels and
  24 rows per list are gone.

### Removed

- Landing page removed; the home page is a Page; fresh installs only.
  <!-- #261 -->
- The FAQ Simple, Features Icon Grid and Hero Agency example blocks.
  <!-- #254 -->
- Contact messages are no longer deleted after 180 days. They stay until you
  delete them. <!-- #294 -->
- Contact form block: the contact cards, the eyebrow line, the privacy note
  and the intro text. <!-- #317 -->
- Block editor: the zoom menu, the H1 button, the "Show optional fields"
  switch and the whole-block reset. <!-- #295 -->

### Fixed

- The page editor and Settings stay usable when a backend query fails.
  <!-- #251 -->
- The dashboard, the Parent list, the Redirects page and the link picker
  load on a site with several hundred pages. The link picker searches every
  page. <!-- #282 -->
- The page editor shows the real publish state of each language. A change
  to a shared value, such as the parent page or the share image, can be
  published. <!-- #300 -->
- A page under the home page gets a clean address. <!-- #300 -->
- A button or link of type External whose address starts with "/" shows on
  the page, with a warning line in the editor. <!-- #309 -->
- A menu link or a Media link whose stored address leads to another site
  through a malformed path is not rendered as a link. The menu editor
  refuses an address such as `https:example.com/x`. <!-- #312 #313 -->
- Save while a recovered browser draft waits for your answer saves your
  current text and keeps the recovered draft. <!-- #328 -->
- Dragging a collapsed block in the page editor no longer opens its form.
  <!-- #330 -->
- A Page creator job that waits for your review stays listed when the AI
  provider is not ready. <!-- #250 -->
- The Anthropic model list loads again. <!-- #307 -->
- The Block creator accepts plain-text rich text and Tailwind default text
  sizes from pasted classes. <!-- #319 #323 #324 -->
- The block editor shows a button that has no link yet. A block name with a
  number, such as "Testimonial 2", keeps its number. <!-- #342 -->
- After Create, the page editor offers a new block only when the backend
  accepts it. <!-- #356 -->
- Tailwind no longer reads documentation and agent folders for class names.
  <!-- #353 -->
- On a block card without a picture, "No preview image yet" is readable in
  light and dark mode. <!-- #364 -->
- Block creator: the Create block screen no longer asks you to finish
  setup when the Block creator's provider is connected and its key is in
  `.env.local`, even when no other AI assistant is set up.
- Block creator: an AI step that runs longer than one minute no longer
  fails after the provider has answered, and its cost is recorded in AI
  spending. A valid proposal is no longer refused because its explanation
  quotes a short JSON fragment.
- The starter README and `.env.local.example` give the Block creator setup
  steps in order: turn on AI, set the provider key in Convex and press
  "Check connection", add the provider key to `.env.local`, then choose the
  provider and a model in Settings > AI.
- A confirm question with a long text, such as "Publish with warnings?" with
  many warnings, now fits in the window. The text scrolls, and the buttons
  stay within reach.
- Block creator: when the provider's connection is refused or the saved
  model is no longer offered, Generate and Write code show a setup message
  and make no AI request. This also applies on a Create page that was open
  before the change.
- From code leaves out a part that stays hidden until a script opens it,
  such as a closed menu dialog or a popover, with its icon-only menu
  button. Accordion answers stay in the block as open content.
- A block made from code keeps its pasted art inside its own box. A fixed
  layer, a glow or a frame behind the section no longer covers the page or
  takes clicks meant for the rest of the page. A paste whose outer element
  is fixed or absolute is refused.
- From code never turns a toggle, menu, submit, reset or disabled button
  into a link. A link whose only extra text is a decorative arrow stays one
  link with its own colour.
- From code leaves out a form with its labels, fields and buttons, and
  refuses a section that is mostly a form or has fields outside a form.
- From code keeps definition lists, quotes, addresses, dates and small
  print with their classes. A card that was one big link becomes a plain
  card.
- From code leaves out a drawing shape that a gradient paints, instead of
  drawing it black.
- From code names each kind of left-out part once, above the other warnings.
- From code turns each pasted `ul` or `ol` into a list in the block, with
  one or more rows. In the page editor you can add, change, remove and
  reorder its items. If a pasted list cannot become such a list, the paste
  is refused and no block is created. Nested lists are refused with "From
  code can't convert nested lists." A list whose items have different
  structures is refused with "From code can't convert a list whose items
  have different structures. Split it into separate lists." Repeated `div`
  groups stay fixed fields.
- In a pasted list, an item that holds one link becomes a row with an
  editable link and its label.
- A pasted list whose items have different icons becomes a list without
  those icons. An icon that every item shares stays. The preview says once
  "Copying icons in list items is not supported yet."
- From code keeps `role="list"` on a pasted list.
- Security updates for cross-spawn, ws and minimatch. <!-- #256 #258 #259 -->

### Known limits

- From code leaves out a Tailwind arbitrary-value background class that
  points to an image URL and shows a generic warning that does not name the
  class.
- From code does not keep the address of a pasted link. Every link in a
  new block starts with no destination, and a page with the block cannot be
  published until each link has one.
- From code replaces an external source image with a placeholder picture.
- Offline, the From code Preview in French shows the English text
  "Failed to fetch".
- From code drops line breaks written as tags inside headings.
- From code leaves out a hidden part of a section, such as a closed popover
  or dropdown panel, with any list inside it. The paste is not refused for
  that list, and the preview says that a hidden part was left out.
- A content editor cannot set an icon per list item yet.
- When a block has several lists of links, a publish message names a row by
  its link name and number, such as "Link1 5", and does not say which list
  the row is in.
- From code: a pasted class that names a colour your theme does not define
  is kept but paints nothing. No warning shows.
- From code: Create can send you back to sign-in. The block can already
  exist when this happens.
- From code preview: a decorative element that the paste puts behind its
  parent can be hidden. Seen on one testimonial section.
- From code preview: in the Dark view at desktop width, a black band can
  show under the section.
- From code: the warning "This part of the section could not be copied."
  does not name the part, and can show when nothing visible is missing.
- From code: the code field grows with a long paste, so the Block name field
  and the Preview button move far down the page.
- From code: the message for a paste that fails uses the word "convert",
  which the rest of the admin does not use.
- From code in a French admin: one kind of checker detail in a refusal
  shows in English inside the French sentence.
- From code leaves out a pasted `<style>` element and inline `style`
  attributes. A class name that is not a Tailwind class is kept but gives
  no style.
- From code dark mode: dark buttons and banners stay dark, and their labels
  and edges can be hard to see. A hover colour can match the normal colour.
  Borders, shadows, SVG paint and gradients keep their pasted colours.
- From code dark mode: a pasted section with coloured panels, such as orange
  or blue cards, and no `dark:` classes can keep its white background in
  dark mode.
- The block name check reads only the connected backend. A name that was
  used only on another backend, such as your live site, is not refused.
- On some large sites, the block name check cannot finish, and Create
  refuses every new block with "Could not check whether … was used before".
  There is no way around this yet.
- Right after Create, the page editor can offer the new block while the
  block list is still loading, has failed to load or the browser is offline.
- Block creator: Generate can show an internal validation message and
  propose no block. Press Generate again.
- Right after the editor opens, a fast double-click on the page heading may
  not select a word; click again.
- Block creator, Prompt and Snapshot: a block that needs a button or a link
  inside each repeated item, such as a pricing table with one button per
  plan, cannot be created. "Create with default layout" also fails for
  these blocks. From code can create them from pasted HTML, with limits:
  repeated `div` items, such as the plans of a pricing table, stay fixed
  fields, and a pasted `ul` or `ol` whose items hold a `button` is refused.
- Block creator, Prompt and Snapshot: the AI layout can fail. You can then
  create the block with the standard layout.
- From code cannot make forms yet. A pricing table whose monthly and yearly
  switch is made of form fields is refused with the form message.
- A block made from code cuts its pasted art at its own edges. A shadow or
  glow that the original lets spill outside the section stops at the block
  edge.

## 0.5.3

0.5.3 supports fresh installs only; there is no upgrade path from 0.5.2.
Start a new site and a new Convex deployment from v0.5.3. Do not merge or
pull this release into an older site or reuse its Convex deployment.
`scripts/check-release-transition.ts` refuses the 0.5.2 to 0.5.3 hop as
unsupported and exits 1.

### Added

- Optional Form and Inbox modules for contact messages. Form and Inbox may
  change before version 1.0. <!-- #241 -->
- A Contact Form block. Visitors can send it in English and French, with or
  without JavaScript, and the messages appear in the Inbox. Refused,
  throttled and spam-trap sends store nothing. <!-- #241 -->
- Optional SMTP and Resend modules send email. Each one needs the Email
  module. <!-- #242 -->
- In the Inbox, Send again resends a notification that failed or was not
  sent. Delete removes one message. <!-- #243 -->
- Duplicate, in the Content list row menu and the page editor's More menu,
  creates an unpublished copy of a page with all its languages. <!-- #228 #229 -->
- Every page has a Heading and a Title. The Heading is the page's main
  heading; you edit it in the page header, the Settings panel or the
  preview. The Title is the browser tab title; when it is empty, the tab
  shows the Heading and the site name. <!-- #234 -->
- You can write every block text field in the preview, including long rich
  text. A toolbar row above the preview adds Bold and
  Strikethrough. With the keyboard, Tab reaches an Edit button for each
  block. <!-- #237 -->
- When Publish is off, a line under it names the first missing field, and
  "Go to field" opens that field. <!-- #244 -->
- An external menu link can have its own address in French. When it is
  empty, the English address is used. <!-- #226 -->
- On a phone, the page editor's More menu has "Copy content between
  languages". <!-- #239 -->
- Page creator: "Create with Page creator" on New page and New landing page,
  with its own card in Settings > AI. Accept refuses a section that still
  misses required text. <!-- #246 -->

### Changed

- Contact forms trust client IPs only on Vercel or behind explicitly configured
  self-hosted proxies (`FORMULACMS_TRUSTED_PROXY_HOPS` in the Next.js server
  environment). Otherwise only the site-wide rate limit applies. <!-- #241 -->
- Email is now an optional module. Form and Inbox need it. Turning Email off
  first asks you to turn off the modules that need it. <!-- #242 -->
- On a new site, the Email, SMTP, Resend, Inbox and Form modules start
  switched off. Turn them on in Settings > Modules. <!-- #241 #242 -->
- Settings > Email chooses one provider, SMTP or Resend. With none active,
  the Console fallback sends nothing and the Inbox says so. "Test passed"
  shows after a passing test. <!-- #242 -->
- A reply to a contact notification goes to the visitor. The notification
  uses the site's default language, with English as the fallback.
  <!-- #243 -->
- The server refuses Publish when a page has an empty Heading, no address,
  an empty required field, a placeholder image, or a link to a page that is
  missing, unpublished or archived. <!-- #245 -->
- Move to Trash is offered on every page except the home page. Trash
  removes the page's links from every menu in every language, and Restore
  does not bring them back. <!-- #222 -->
- The home page cannot be unpublished, archived, trashed or deleted. Each
  control is greyed out and shows why. <!-- #222 -->
- An unpublished language version answers 404 in that language, also when
  it shares the English address. Your own redirects still apply.
  <!-- #226 -->
- A link in page text to a page that is not public in the reader's language
  shows as plain text. It becomes a link again when that page is public.
  <!-- #222 -->
- An address on your own site pasted into a menu item becomes an internal
  link that follows the page when its address changes. <!-- #226 -->
- Menu fields refuse unsafe addresses, such as `javascript:` links, while
  you type or paste. The server refuses them too. <!-- #226 -->
- Redirects lead only to your own published pages. A redirect cannot start
  at a published address or at the home page. <!-- #226 -->
- AI controls stay visible but disabled, with the reason, when the AI module
  is off or the assistant is not ready. <!-- #227 -->
- The AI model list is shorter and searchable. "Check for new models" shows
  its result, also for Claude Code and Codex. <!-- #227 -->
- Keyboard focus is clearly visible. Text fields, placeholder text and
  status colours meet contrast targets. Error messages stay until you close
  them; success messages close after 5 seconds. <!-- #236 -->
- Settings > General keeps its title and Save at the top while you scroll.
  <!-- #235 -->
- The page readiness button shows a short label, such as "2 warnings".
  <!-- #235 -->
- The switches in Settings > Modules keep one "Enabled" label. <!-- #231 -->
- The Account language button says "Save". <!-- #239 -->
- The Remove language dialog says what happens to each list and shows
  readable menu paths. <!-- #229 -->

### Fixed

- Import as draft saves the imported text with the page. <!-- #232 -->
- A save that the server accepted is kept when you switch language during
  the save. <!-- #232 -->
- Public pages show their full content without JavaScript. <!-- #241 -->
- After a visitor switches to the default language, the browser no longer
  reloads linked pages without end. <!-- #241 -->
- The public footer shows its featured section image. <!-- #231 -->
- A new site icon or logo reaches public pages. Changes to the site name,
  contact details, social links and time zone refresh public pages too.
  <!-- #233 -->
- A page or menu cannot use an image that is in the Trash, and public pages
  never show one. <!-- #233 -->
- Moving a page under a new parent is refused when its new address is
  already taken in any language. <!-- #233 -->
- Deleting a page permanently removes its redirects at once. <!-- #222 -->
- Private preview links stop working after Archive, Trash or removal of
  their language. <!-- #222 -->
- The editor of a trashed or deleted page shows "Page not found", with links
  to Content and Trash. <!-- #222 -->
- A language version that was never published shows no "Unpublished
  changes" badge, and its button says "Publish". <!-- #222 -->
- The language removal preview counts only live pages. <!-- #228 -->
- The text editor's link picker uses the text's language. Command search
  finds pages by their title in every language. <!-- #228 -->
- The site address field refuses a page path, query or login part, with a
  message that names the fix. <!-- #230 -->
- Dialogs stay within the screen and keep their buttons in view.
  <!-- #230 -->
- Settings > Email names the step still missing before you can send a test
  email. <!-- #231 #242 -->
- 404 pages have a title in the visitor's language. <!-- #232 -->
- The Help button no longer covers the last control of the page editor or
  the media library. <!-- #235 -->
- After Copy or Push from another language, the editor waits until the copy
  lands. <!-- #235 -->
- Public quotes show the quote marks you typed. <!-- #237 -->
- The Hero eyebrow and its link wrap on narrow screens instead of
  being cut off. <!-- #240 -->
- An image field that still holds the placeholder image looks empty and is
  marked "Placeholder: replace this image". <!-- #244 -->
- Publish from the Content list on a page that is not ready shows one
  message per page, with "Go to field". <!-- #244 -->
- The editor's unsaved state follows undo. <!-- #234 -->
- Translation through Claude Code or Codex is refused while the Multilingual
  module is off. <!-- #227 -->
- The test email has a plain subject and body. Contact form field labels are
  translated in the admin. <!-- #247 -->

### Known limits

- When you copy a page from English, the Contact form's text and error
  messages stay in English until you translate them in the block's fields.
- The contact form does not yet show a linked list of errors. Without
  JavaScript, screen readers are not told about errors after the page
  reloads, because the error count is not yet in the page title and heading.
  <!-- #241 -->
- After you change the default language, public pages can show the old
  language for up to about 3 minutes. <!-- #241 -->
- The Inbox can show "Sending" without end when a notification outlives its
  24-hour limit. <!-- #243 -->
- A contact form sent without JavaScript can lose its result when
  Multilingual is turned off, or the page address changes, while the visitor
  has the page open. <!-- #241 -->
- On an archived page, the editor allows edits, but Save then fails with
  "This page changed elsewhere". No data is lost. <!-- #237 -->
- Typing a space at the end of a wrapped line can join two words in the
  saved text. <!-- #237 -->
- Save needs a page Heading. The editor does not yet mark required block
  fields; Publish names the missing field. <!-- #244 -->
- A block added from the French tab is filled with English sample text.
  <!-- #244 -->
- When you move a published page under a new parent, another page can take
  its new address before you publish again. <!-- #233 -->
- Make default in Settings > Languages switches the default language at
  once, without a confirmation. <!-- #245 -->
- An AI attempt admitted just before a stop can still run once.
  <!-- #218 -->
- A page unpublished in every language answers 404.
- Behind a reverse proxy, do not start the app with `next start -H
  127.0.0.1`: English pages without a language prefix redirect to
  themselves. <!-- #230 -->
- Not in this release: AI placeholders for facts the AI cannot know, and an
  admin control for changing a single-language site's public language.

### Not tested in this release

- AI with a paid API key, and real email delivery to a mailbox, were not
  tested for this release.
- Browsers: tested in Google Chrome only.
- The starter ships six example blocks. Hero, Rich text and
  Contact Form were tested in depth; FAQ Simple, Features Icon Grid and Hero
  Agency got a short check (add, fill, save, publish, read the public page in
  English and French).

## 0.5.2

0.5.2 supports fresh installs only; there is no upgrade path from 0.5.1.
Start a new site and a new Convex deployment from v0.5.2. Do not merge or
pull this release into an older site or reuse its Convex deployment.
`scripts/check-release-transition.ts` refuses the 0.5.1 to 0.5.2 hop as
unsupported and exits 1.

### Fixed

- Menus accept phone and email links alongside the other link types. Link-type
  labels and Save fit in the menu editor at phone width, in English and French.
  <!-- #214 -->
- A fresh site's home page answers with a published placeholder, "Add blocks
  to your home page.", until it has blocks. <!-- #216 -->
- Restore and Unarchive return pages as unpublished drafts in every language.
  Archive asks for confirmation, and the home page cannot be archived.
  <!-- #215 -->
- The home page always stays published in every public language. It cannot
  be unpublished or moved to Trash. <!-- #220 -->
- Redirects that would create a loop are refused. <!-- #217 -->
- AI page work stops when its page is archived, trashed or deleted, or its
  target language is removed. <!-- #218 -->
- The page editor works in production builds. <!-- #221 -->
- An invalid site address is refused. <!-- #223 -->
- Settings > AI describes the controls that are available, without promising
  editor write, refine or translate controls that are not there.
- Settings pages have one main landmark for assistive technology.
- The selected-language accent stays in the page editor and crowded controls,
  such as the menu editor. Simple language pickers use neutral styling.
- The Unpublish dialog says that the page's link will be hidden in navigation.

### Known limits

- An AI attempt admitted just before the stop can still run once.
- In a production build, an unpublished French version with its own French
  address answers 404. One that shares the English address redirects to English.
  Both cases will answer 404 in 0.5.3.
- A page unpublished in every language answers 404.
- The footer's featured section does not show its image yet. This is planned
  for 0.5.3. <!-- W1 N03 -->

## 0.5.1

0.5.1 supports fresh installs only; there is no upgrade path from 0.4.0.
Start a new site and a new Convex deployment from v0.5.1. Do not merge or
pull this release into an older site or reuse its Convex deployment.
`scripts/check-release-transition.ts` refuses the 0.4.0 to 0.5.1 hop as
unsupported. There is no 0.5.0 release.

### Changed

- New sites use Published Snapshots throughout. Retired page-wide publication,
  migration, membership, entitlement and role tables were removed; the schema
  version is now 7. <!-- #203 #204 -->
- Fresh starters include Page and Landing page. Post and Author remain in the
  source repository, and are not installed in a starter. <!-- #205 -->
- Public reads accept at most 50 ids per call; the public pages split larger
  reads into groups of 50. <!-- #202 -->
- Block Delete checks live drafts, the current public version, retained draft
  bases, pages in Trash and temporary AI copies. Old publish history does not
  block Delete; a breaking block Update still checks it. Incomplete usage
  checks refuse deletion. <!-- #203 -->

### Removed

- Retired publication paths and unused code. <!-- #203 #204 -->

### Fixed

- Opening an untranslated language no longer asks for a checklist before that
  language has saved content. Saved and published language versions still use
  their own checklist.
- Signing out from an open page editor quietly acknowledges presence and lock
  cleanup after the session ends. Signed-in cleanup keeps its owner checks.
- Editing a media item without changing its folder preserves the folder;
  clearing the folder still removes it. Partial tag renames preserve an
  omitted description. <!-- #201 -->
- AI field answers preserve sibling edits and are discarded if their target
  field or language changed while the answer was running. The page-editor
  write-back walk remains deferred until that path is available. <!-- #201 -->
- Settings > AI again shows the setup steps and provider configuration.
  <!-- #207 -->
- Translate + Accept and copy can create a new language version. Translate
  remains available for a title-only version. The selected editor language
  uses the admin accent colour. <!-- #208 -->

### Known limits

- Snapshot site search and draft relation cards remain deferred.
- The dashboard media count is capped at 100. There is no admin control for
  changing a single-language site's public language.
- Stored dynamic menu lists remain for a later release; their removal is not
  part of this release.
- AI page-editor write-back verification belongs to AI-WRITE-LOCALES (0.6.0).

## 0.4.0

0.4.0 supports fresh installs only; there is no upgrade path from 0.3.1.
Do not merge or pull 0.4.0 into a site made from 0.3.x. Start a new site and a
new Convex deployment from v0.4.0; do not reuse a Convex deployment made by an
earlier release. `scripts/check-release-transition.ts` refuses the 0.3.1 to
0.4.0 hop as unsupported.

### Added

- `pnpm content-type:new` creates a content type in your site, during local
  development. It writes source files only.
  `pnpm content-type:new -- --recover` undoes a run that stopped halfway, and
  keeps any file that you changed after it. `pnpm content-type:verify` checks
  a content type. <!-- #194 -->
- The site checks its content types and blocks when it loads. A broken
  definition stops it with one message that names each problem and its
  repair. <!-- #194 -->
- `pnpm build` runs `pnpm check:blocks:coverage` before `next build`. The
  check fails when a block shows a text, rich-text or image field that you
  cannot click in the preview, and it names the file, the block, the field and
  the repair. <!-- #190 -->
- `pnpm check:blocks:render` clicks the text fields of every installed block
  in the block simulator. The starter's GitHub workflow runs it in a new
  `block-clicks` job. <!-- #192 -->
- You can edit one-line text fields, such as an eyebrow, a label or a button
  text, in place in the page preview, as you edit a title. <!-- #193 -->

### Changed

- "Block" replaces the former term "slice" everywhere: in the admin, the code,
  the file paths, the stored field names and the docs. The schema version is
  now 6. <!-- #185 -->
- The block routes are `/admin/blocks` and, during local development,
  `/block-sim`. <!-- #185 -->
- The block commands are `pnpm blocks:sync`, `pnpm blocks:author` and
  `pnpm check:blocks:narrowed-profile`. The new checks
  `pnpm check:blocks:coverage` and `pnpm check:blocks:render` also use the
  block name. <!-- #185 #190 #192 -->
- The block environment variables are `FORMULACMS_BLOCK_*` and
  `NEXTCMS_BLOCK_*`; when both are set, `FORMULACMS_BLOCK_*` wins.
  <!-- #185 -->
- `pnpm build` and `pnpm check:preflight` run `pnpm check:factories`. This one
  check reads the module, block and content-type files without changing them,
  and prints the repair for each problem. <!-- #188 -->
- The page preview is always editable. A click opens the field in place, or
  puts the focus on its field in the form. <!-- #191 -->
- The block simulator lets you click and edit the text of every installed
  block, also the blocks you add. <!-- #192 -->
- Trash refuses a page while a published page still points to it through any
  relation field. Before, only an author used by a published post was
  protected. A page that points to itself does not block its own move to
  Trash. The message now says "A published page still uses this one."
  <!-- #194 -->
- Package updates: Next.js 16.4.6, Convex 1.51.0, the background job queue
  (workpool) 0.5.0, AI SDK 7.0.177, Claude Agent SDK 0.3.328, dotenv 18.0.10
  and smaller updates. After you start the site on 0.4.0, going back to 0.3.x
  does not undo the job queue change. <!-- #178 -->

### Removed

- The "Edit text in preview" button and the "only in the form" notice in the
  page editor. <!-- #191 -->
- `scripts/check-generated-files.ts`. Its check is now part of
  `pnpm check:factories`. <!-- #188 -->

### Fixed

- A language change that replaces the content no longer fails on a page with
  two or more block types. <!-- #195 -->
- On a fresh site, the first permanent image delete in Trash works the first
  time. Before, Trash refused it once, until a background index finished.
  <!-- #197 -->

## 0.3.1

0.3.1 supports fresh installs only; there is no upgrade path from 0.3.0.
Do not merge or pull 0.3.1 into a site made from 0.3.0. Start a new site from
v0.3.1 instead. `scripts/check-release-transition.ts` refuses the 0.3.0 to
0.3.1 hop as unsupported.

### Added

- The page editor shows the block list and the live preview side by side.
  You can drag the divider between them and hide either side. Your browser
  remembers the layout. On a narrow screen, an Edit / Preview switch shows one
  side at a time. <!-- 3353e795 6b85c089 -->
- The Archive list has batch select. You can restore several items or move
  them to Trash at once. <!-- #182 -->
- Trash shows a Retry deletion button when a permanent delete stopped.
  <!-- #180 -->
- One runtime package: `react-resizable-panels` 4.24.1, for the resizable page
  editor. <!-- 3353e795 -->

### Changed

- Delete in Trash no longer waits for the public site. It queues the page, and
  one daily batch removes the queued pages. <!-- #180 -->
- The background job "page purge daily batch" (daily, 08:07 UTC) replaces
  "page purge resume" (daily, 04:20 UTC). <!-- #180 -->
- The menu editor names link destinations "Internal link" and "External
  link". <!-- #183 -->

### Fixed

- The menu page picker lists only the pages that are published in the menu
  language. <!-- #179 -->
- Every content type with a block body has a live preview. <!-- #181 -->
- The public site refreshes at once after you publish, unpublish, archive or
  trash a page. <!-- #184 -->
- A click in the preview puts the caret on the letter or word that you
  clicked, in plain text fields and in rich-text blocks.
  <!-- 0b2159b5 4c0f3359 8ba2424b 5d656399 -->
- A block that is already on screen stays in place when you select it in the
  preview. <!-- 408ee75c -->
- Nothing moves when you double-click or triple-click in the preview.
  <!-- 41306a18, back-port of #189 -->
- When the in-place editor fails to load, you edit the block in the form
  instead. <!-- 41306a18, back-port of #189 -->

## 0.3.0

0.3.0 supports fresh installs only; there is no upgrade path from 0.2.0.
Do not merge or pull 0.3.0 into a site made from 0.2.0. Start a new site from
v0.3.0 instead. `scripts/check-release-transition.ts` refuses the 0.2.0 to
0.3.0 hop as unsupported.

### Added

- During local development, Help, the Block creator, Writing and Translation
  can run on your own Claude Code or Codex, signed in with your plan or key,
  when you open the admin on the computer that runs formulacms. <!-- #138 #147 -->
- The Claude Code and Codex menus in Settings > AI list the models that the
  installed tool offers, with versioned names such as Opus 5.5 and
  GPT-6.1 Sol. <!-- #139 #143 #144 -->
- A Fable model needs a Claude Max or Ultra plan or an API key, and Settings >
  AI shows "Needs Max or Ultra" on a Fable row when your plan does not allow
  it. <!-- #144 -->
- Claude Fable 5.2 is in the Anthropic API model list. <!-- #140 -->
- SMTP is a bundled email provider next to Resend, with its connection values
  `EMAIL_SMTP_HOST`, `EMAIL_SMTP_USER`, `EMAIL_SMTP_PASSWORD` and the optional
  `EMAIL_SMTP_PORT` set only in the Convex environment. <!-- #135 -->
- Trash has a Pages tab and an Images tab, where you can restore or delete
  items permanently, one at a time or with Select all. <!-- #165 -->
- A Languages card on each content type page, shown when Multilingual is on,
  has a "Translate {type}" switch that keeps the type in one language when you
  turn it off. <!-- #167 -->
- The social title and description, noindex, nofollow, structured data,
  keywords, card excerpt and post category now have a value in each language.
  <!-- #167 -->
- `lib/modules/catalog.generated.ts`, the generated list of modules. The
  release generates this file, and `.gitattributes` marks it `-merge`.
  <!-- #171 -->
- `.gitattributes`, which tells git not to merge
  `lib/modules/catalog.generated.ts` line by line; on a conflict, restore that
  file from the release tag. <!-- #171 53676b92 -->
- Two runtime packages: `@anthropic-ai/claude-agent-sdk` 0.3.325, which reads
  the Claude Code model list, and `dotenv` 16.6.1. <!-- faf5c7da 945ad464 -->
- Two backfills that start by themselves each hour until they finish and need
  no command: the per-language fields backfill (minute 40) and the rich-text
  image usage backfill (minute 25). <!-- #167 #168 -->
- Three more background jobs: page purge resume (daily, 04:20 UTC), the
  Anthropic and OpenAI model list refresh (daily, 05:10 UTC) and a key check
  for those lists (hourly). <!-- #168 #141 -->
- `pnpm check:preflight` and `pnpm build` stop when a module file that the
  release owns was changed by hand, and `pnpm check:preflight` stops when your
  backend stores an enabled module that this release does not have.
  `pnpm check:preflight:strict` fails when the backend cannot be read.
  <!-- #173 -->

### Changed

- Settings > AI is rebuilt, with a rail for Assistants, Subscriptions and
  API keys, a tab for each provider, and assistant cards that show the
  provider, model and effort in use. <!-- #148 -->
- Each provider in Settings > AI shows one status word: Ready, Signed out,
  Not set up or Invalid key. <!-- #172 -->
- An assistant card whose saved model the tool no longer offers says "Choose
  another model" instead of "Ready". <!-- #164 -->
- The Anthropic, OpenAI and OpenRouter model lists update daily with your own
  keys, and a model appears only when it has a price. <!-- #141 -->
- The OpenRouter model list refreshes daily instead of weekly. <!-- #141 -->
- The OpenRouter defaults move to GPT-6.1 Sol and Claude Opus 5.5. <!-- #140 -->
- The OpenRouter menu no longer offers GPT-6 Sol Pro. <!-- #149 -->
- The Block creator reads its key from `.env.local` each time you use it, so a
  changed key works without a restart. <!-- #172 -->
- Settings > Modules shows the optional modules first, folds the modules every
  site needs into "Always on", and shows a progress panel while it applies
  your changes. <!-- #169 -->
- A row in Settings > Modules shows only the module name, a one-line
  description and its on/off switch; setup stays on each module's own page.
  <!-- #170 -->
- The SEO panel in the page editor works per language, and the social share
  image and the card image stay shared by every language. <!-- #167 -->
- AI translation also translates the new per-language text fields, except
  structured data. <!-- #167 -->
- Settings > Email lists SMTP first, and a provider becomes active when the
  mail server accepts its test email. <!-- #135 -->
- "More providers" in Settings > Email shows the bundled providers and a link
  to the guide for adding another one. <!-- #135 #157 -->
- The notification email hint, in `/setup` and Settings > Email, says "Enter
  your email to receive formulacms automatic notifications." <!-- #164 -->
- The site now tracks the images inside Rich text blocks, and it refuses to
  save or publish content that still shows the address of a deleted image.
  <!-- #165 -->
- On a phone (below 768 px), the admin sidebar starts hidden and opens over
  the page. <!-- #150 -->
- Machine-local files move from `.nextcms/` to `.formulacms/local/` once, when
  the server starts, and git ignores both folders. <!-- #158 #143 -->
- The content catalog for agents is now `formulacms-catalog` with
  `formulacms://` addresses, and the old `nextcms://` addresses still work in
  this release. <!-- #158 -->
- The border and page-colour reset in `app/globals.css` moves into Tailwind's
  `base` layer, so borders can look different if you edited that reset.
  <!-- #166 ba062a95 -->
- `pnpm-workspace.yaml` stops the install of the Claude Agent SDK's native
  binaries and ignores one audit advisory that has no fixed version.
  <!-- faf5c7da #167 -->

### Removed

- 14 unused database tables from the retired invitation and team features,
  among them `invites` and `authorMemberLinks`. <!-- #160 #161 #164 -->
- The `roundId` field and its index in `pagePublicationReleases`. <!-- #161 -->
- The `invitation` email type, which nothing created since 0.2.0. <!-- #157 -->
- The status badges, the Required badge, the "Needs" rows and the toasts on
  the Modules page. <!-- #169 -->
- The AI setup line and the "Open Languages" button on Modules page rows.
  <!-- #170 -->
- Nine unused block screenshots in `public/slice-sim/`. <!-- #162 -->

### Fixed

- A save from an older browser tab can no longer overwrite a newer change to
  a page, a draft, a menu or the settings. <!-- #153 #154 -->
- Restoring a menu now counts as a change to it. <!-- #153 -->
- A page created or published while a site language change is under review
  now moves into the new language. <!-- #156 -->
- Removing the image of a required Hero image field no longer breaks Save,
  and Publish stays blocked until you choose an image. <!-- #166 -->
- Save and Publish give a plain message when an image on the page was
  deleted from the media library. <!-- #166 -->
- Border, outline and background classes win over the base reset again.
  <!-- #166 -->
- The block simulator no longer shows a "Design system" link to a page that
  the starter does not ship. <!-- #163 -->
- Settings > AI shows a readable model name, not a raw id, when the local
  tool no longer lists the saved model. <!-- #152 -->
- The Effort select is disabled for a saved model that the tool does not
  offer. <!-- #159 -->
- Settings > AI reads the model list again after you update Claude Code or
  Codex, without a restart. <!-- #159 -->
- The Block creator card shows the newer-model line, as the other assistant
  cards do. <!-- #150 -->
- An OpenRouter key alone no longer runs the old Gemini 2.5 Flash default.
  <!-- #141 -->
- Turning AI off no longer logs an error, and Writing and Translation hide
  their controls even when a local tool is present. <!-- #172 -->
- The page job list keeps the local job cards visible when the AI module is
  not ready. <!-- #151 -->
- On a 390 px screen, the Modules progress panel no longer slides under the
  menu button. <!-- #170 -->
- Settings > AI: a long model name stays inside its field. <!-- #174 -->
- The page job list no longer logs an error while the AI module is off.
  <!-- #174 -->

## 0.2.0

0.2.0 cannot be merged or pulled into a 0.1.x site. Before any `git pull` or
merge, read the upgrade file:
`git show v0.2.0:upgrades/v0.1.1-to-v0.2.0.md`. It covers sites made from
0.1.0 and 0.1.1.

### Added

- Sign-in with a username and a password, through Convex Auth.
- `pnpm owner:recover`. It prints a one-time link that lets the owner choose
  a new username and password on the `/recover` page. The page shows the
  expired message at once for a link that was already used.
- Change password, in Settings > Account.
- An optional notification email. It only receives contact messages and the
  test email.
- The `login` and `logout` commands of `pnpm slices:author`. See
  `docs/starter/content-model-authoring.md`.
- `upgrades/v0.1.1-to-v0.2.0.md` and `upgrades/v0.1.0-to-v0.2.0.md`.

### Changed

- Sign-in moves from Better Auth to Convex Auth. It needs no auth secret and
  no auth URL.
- Setup accepts the owner setup code only while the site has no owner.
- `pnpm dev` writes two secrets: `CONTACT_IP_PROOF_SECRET` and
  `REVALIDATE_SECRET`.
- `pnpm lint` also runs the Convex lint rules on `convex/`. Your own Convex
  code can fail these rules.

### Removed

- Sign-in with an email address.
- Password reset by email, and the `/forgot-password` and `/reset-password`
  pages.
- Sign-in with Google, and its settings.
- Invitation email delivery.
- The password-reset script `admin:reset-password`.
- The environment values `BETTER_AUTH_SECRET` and `BETTER_AUTH_URL`.
- Owner replacement with a new owner setup code.
- 11 duplicate database indexes in `convex/schema.ts`.

### Fixed

- `pnpm dev` serves its development files, such as hot reload, at
  `127.0.0.1` and `[::1]` too, not only at `localhost`.
- `pnpm slices:author` runs in a site that you cloned with git.

## 0.1.1

To upgrade a site made from 0.1.0, follow `upgrades/v0.1.0-to-v0.1.1.md`.

### Added

- `upgrades/v0.1.0-to-v0.1.1.md`, the step-by-step upgrade file. It keeps
  your own content types, blocks, text and styling.
- `CHANGELOG.md`, this file.

### Changed

- `docs/starter/hosting.md` has two more sentences: wait about a minute after
  the first deploy, and choose your team when `vercel link` asks.
- The development package `glob` moves from version 13 to 14.

### Fixed

- Restoring a page from Trash keeps a language published when another page
  now uses only the address of the restored page's draft. In 0.1.0, that
  language was unpublished.
- Local setup keeps a secret that you give in your shell exactly as you gave
  it.
- One editor test, `components/admin/page-editor-history-slot.test.tsx`, no
  longer fails at random.

## 0.1.0 - 2026-11-12

The first public release of formulacms.

### Added

- **Multilingual at the core.** Each language has its own content, page addresses and publication, with a language switcher, `hreflang` links and sitemaps.
- **Live preview.** See any draft as visitors will, in each language, before you publish.
- **AI with your own key.** Write a page, translate it, ask the Help assistant, or create a block. Off until you switch it on.
- **Typed content that you own.** Blocks and content types are TypeScript in your repository, styled with design tokens.
- **Your data stays yours.** It lives in your own Convex project, and one command exports it all.
