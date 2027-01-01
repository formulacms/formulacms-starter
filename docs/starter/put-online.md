# Put your site online and go back

Three commands work on your live site:

- `pnpm site:prod` deploys your code to your live site. Visitors then see it.
- `pnpm site:rollback` goes back when the new code is wrong. The earlier code is
  online again. Today's pages, messages and bookings stay.
- `pnpm site:restore` goes back when content is lost. It replaces your pages and
  messages with those of an earlier version, and also brings back its code.

**`git push` saves your code. It does not change your live site.
`pnpm site:prod` deploys your code to your live site.**

Run them in your own site's folder, after linking it to its Convex backend and
Vercel project. They do not run in the formulacms source repository. Commit your
changes first: `site:prod` and `site:restore` refuse changes that are not saved in
Git. `site:rollback` leaves them as they are. Keep the Git history: going back
needs the code of that version.

The commands support sites served at the domain root (no basePath).

The contact form needs the modules Email, Inbox and Form on the live site. Turn
them on in Settings, Modules: Email first.

```sh
pnpm site:prod
pnpm site:rollback [<number of a version>]
pnpm site:restore [<number of a version>]
```

## Which way back

- **The code is wrong**, for example a block looks bad: `pnpm site:rollback`.
  Nothing that you or your visitors saved is lost.
- **Content is lost**, for example pages were deleted: `pnpm site:restore 12`. You
  get the pages and messages from just before version 12 went online. Newer
  changes and messages go away; they stay in a backup.

Do not use Instant Rollback in Vercel alone: it changes only the pages, and the
backend keeps the newer code.

## Versions

Each time that you put your site online, the command saves a **version**: the
code, the data from just before, and the date. The messages name a version by its
date in the time of your computer, and give its number:

```text
Your site is online: https://example.vercel.app. This is the version of Fri 18:25 (number 12).
```

A version that is older than six days has its day too (`Fri Dec 4, 14:10`). A
version of another year also has the year.

Without a number, `pnpm site:restore` chooses the latest version whose backend was
updated. If a restore was interrupted, the same command without a number resumes it
instead.

## Go back to the earlier code

```sh
pnpm site:rollback
```

The command proposes the last earlier version with other code whose pages were
online. For another version, give its number: `pnpm site:rollback 12`. This also
works when the backup of that version is gone.

Before you answer, it shows the date, the number and the commit message of the
version that is online and of the version that comes back. It also says:

- which fields only the newer code has. Their words do not show for now, but they
  are not deleted.
- which fields come back empty, because you removed them and their words were
  deleted. Earlier code cannot bring these words back.

Answer `y` or `yes` to go on. Any other answer changes nothing. Do not change pages
until the command is finished: it compares the earlier code with the pages of the
moment when it started. A broken block in your folder does not stop the command.

The command makes a backup, builds the pages of the earlier code in a temporary
folder, updates the backend and puts the pages online. Your folder, your Git branch
and your unsaved changes stay as they are.

**Then correct the block in your folder and run `pnpm site:prod`.** That command
puts the code of your folder online again. Without a correction, the mistake comes
back too. A rollback is also a version with a number, and its last line gives the
command that returns to the newer code.

After a rollback or a restore, `pnpm site:rollback` asks for a number. It names the
version further back and the newer one. It also asks when it is not known whether
the last version is online, for example after a lost connection. It then names the
last confirmed version. After a page build that failed, nothing was sent: the
command proposes the earlier version by itself.

The command stops, and the live site stays as it is, when the earlier code does not
fit today's content:

- A page uses a block or a choice that the earlier code does not have, or a field
  has another type there. The message names the page.
- Your own data does not fit, for example bookings with a new field. The message
  names the table.
- A panel of the menu has blocks, and the earlier code is FormulaCMS 0.6.7 or older.
  The message names the table `menus`, or a block that the earlier code does not have.
  Do not remove the blocks at once: this deletes their words and settings in the menu,
  and the backup that the command makes after that no longer has them. First make sure
  that the number is the one of the version that you want, and copy what you want to
  keep. Without a number, the command can also choose a version that still has 0.6.8,
  when you put the site online more than once since the update. Then remove the blocks
  from each panel, in every language, and select **Save menu** for each language. Then
  run the command again with the number. The section 0.6.8 of `CHANGELOG.md` has these
  steps. It also says what to do about a language that your site does not have now.
- The pages of the earlier code do not build. This also happens when they read a
  backend function that your newer code no longer has.

Then correct your newest code and run `pnpm site:prod`, or go back to another
version.

When the connection is lost during the update, the message says that it is not known
which version is online. Run the command of the message again: it finishes the work.

## What happens when you put your site online

1. The command checks the committed files, generated Convex bindings and project
   settings. Then it runs the type and block factory checks and reads the
   production Vercel settings with `vercel pull --yes --environment=production`.
   If that fails, nothing is backed up or put online.
2. It confirms which backend it will update and saves a full data backup,
   including uploaded files and component data such as sign-in accounts. Then it
   compares the blocks in that backup with the blocks in your code. See
   [Deleted and archived blocks](#deleted-and-archived-blocks). It also stops when
   a field that pages use got another type, or when pages use a choice that is
   gone from a field.
3. It calls `pnpm deploy:backend` with Convex's `--cmd` build step. **The pages
   build first; the backend is updated only after that build succeeds.** The build
   runs `vercel build --prod --yes` and checks that its backend is the one of the
   backup. When a block, the header or the footer has an error on a page of this
   build, the command stops, names it, and the live site stays as it is.
4. It puts those built pages online with `vercel deploy --prebuilt --prod`.
5. It deletes the words of the fields that you removed from your blocks
   (`site/removed-fields.json`). A command that stops earlier deletes nothing. The
   backup of step 2 still has these words.
6. It saves the version with its number, time, commit, backend, Vercel project,
   backup path, address and step results. When the command fails after the backup,
   it also saves which steps finished.

The build reads the backend that is already live. After the first time that the
backend was updated, the build stops on a failed CMS read instead of using
fallback content. If a page needs a new backend function, put your site online in
two steps: first add the function but do not use it in a page, then use it in the
pages. The first time keeps the usual fallback, because there is no earlier
version. Ordinary `pnpm build`, development and visitor requests keep their usual
behavior. Public pages keep static rendering and refresh through ISR (normally 300
seconds); paths missing at build time can render when first requested.

If the backend was updated but its pages did not go online, **correct the problem
and run `pnpm site:prod` again**. Or go back to an earlier version: the message names
its number for `pnpm site:rollback`. When the connection is lost during the
update, the message says that it is not known which version is online: run
`pnpm site:prod` again. A data restore also undoes content changes and visitor
messages; use it only when that is what you intend.

## Deleted and archived blocks

`pnpm site:prod` stops when a page still uses a block that your code no longer
has. The backend and the pages stay as they are. The message names the block and
the pages, and after a page it can name the place. Clear each use on the live
site, then run the command again:

- **No place named.** Each language of a page has its own draft and its own
  public content. Look at each language by itself, in this order:
  1. The page was never public, or its public content does not have the block.
     Remove the block and select **Save**. That is enough. Do not publish the page.
  2. The page is public with the block. Only Publish removes the block there.
     **Publish shows visitors the whole draft of that page in that language, and
     the saved fields that all languages share, such as the social share image.**
     Copy your unfinished changes first. Then select **Discard unpublished changes**
     under **More page actions**: the last public words come back. It is there only
     when the page has changes in that language. Put the shared fields back by hand.
     Now remove the block and select **Save** and **Publish**. Then put your unfinished
     changes back, without the block, and select **Save**.
  3. The page is unpublished, but it was public with the block. It keeps its last
     public content. If you do not need the page in any language, move it to Trash
     and delete it permanently: visitors see nothing. If you need it, you must
     publish it once. **Visitors can see the page until you unpublish it again.**
     Choose a quiet moment, do the steps of 2, and unpublish the page before you
     put your unfinished changes back.

  If you are not sure about the public content, start with 1 and run the command
  again. It names the page again when the public content has the block. The command
  names no place for a page in the Archive. Bring it back first: **Unarchive** in
  the page editor, or **Restore** on the Archive screen. Visitors do not see it
  then. Then follow 1 or 3.
- **`language is off`.** If you do not need the page in any language, move it to
  Trash and delete it permanently: visitors see nothing. If you need it, you must
  add the language again in Settings, Languages. **Visitors then see all published
  pages and the menus of that language at once.** Choose a quiet moment. Remove
  the block from the page in that language, as under **No place named**. Then
  remove the language again at once. For a menu, section 0.6.8 of `CHANGELOG.md`
  has a way that does not show the language.
- **`in Trash`.** If you do not need the page, delete it permanently, in every
  language, and run the command again after it is erased. If you need it, restore
  it. Visitors do not see it then. Then follow 1 or 3 under **No place named**: a
  page that was public before is now an unpublished page.
- **`being erased`.** Wait. FormulaCMS erases the page within a day.
- **`open AI suggestion`.** The block stands in an AI job for the page, not on
  the page, so an edit of the page does not clear it. This holds for every job
  that nobody has accepted or dismissed: one that still runs, was canceled or
  has failed, and one with a finished result. Cancel a job that still runs. Then
  dismiss the job. For a finished result, Dismiss is in its review. The card of
  a Page creator job is on the screen for a new page. The card of a translation
  is in the editor of the page. You see the cards only while AI is on, and those
  of translations only while Multilingual is on too. Without a card, wait:
  FormulaCMS deletes this work of AI seven days after the job started.

The command also stops when it cannot read a published page. The check reads the
backup, not the live site at the moment when the pages go online. If
somebody publishes a page with the deleted block between the two, the public
page leaves out that block.

Archive and Restore of a block change `site/blocks.manifest.json` in your code
(`lib/blocks/blocks.manifest.json` in a site without that file). Commit the
changed files and run `pnpm site:prod`. The live site then no longer offers an
archived block for a page. Archive refuses a block that a page of your local
site uses. A page of the live site that still holds the block keeps it.

`pnpm site:restore` stops in the same way when a page in the backup of a version
uses a block that the code of that version does not have. Choose another version.

## Where versions and backups live

On the machine that runs the command:

```text
~/.formulacms/<project>/pushes.jsonl   the list of your versions
~/.formulacms/<project>/backups/       the backups
```

`<project>` combines the Vercel project id and Convex deployment name. The commands
refuse a missing identity or a different backend or Vercel project at restore.
The list contains UTC times; the messages show the local time of your computer.

Backups stay outside your repository and temporary folders. Their folders are
private to your account (0700); the list and the backup files are private (0600).
After saving a backup the command prints its path and size, never its contents.
**Backups hold visitor messages and password hashes. Keep them private.** Do not
commit them or attach them to a support report.

The default is to keep the 10 newest backups. `pnpm site:prod` deletes older ones
that the list names, but never the backup of the last version that went online,
nor the one that `pnpm site:restore` takes when you give no number.

It also never deletes a backup that `pnpm site:restore` saved: each one that you
downloaded with `d`, and the one from before each restore. One of these can hold
the only copy of a visitor message. They all stay and take disk space. When you
no longer need one, you may delete its file yourself; the command printed its path.

To change the number, put this setting in `formulacms.versions.json` at your
site's root and commit it:

```json
{ "keepBackups": 10 }
```

Use a positive whole number. Backups needed by the current restore are
protected, so there can temporarily be more than this number. A version stays in
the list when its backup is removed, but it cannot be restored without its
backup. These files live on this machine, not in Git or on Vercel. Keep a private
copy elsewhere if you need recovery after losing the machine.

## Restore code and data

Restore first checks the target, reads the chosen backup and exports the current
data to a private temporary comparison file for the warning. This is not a backup
and does not count toward the number that is kept. The comparison file is deleted when
the command ends; any file left by a killed command is deleted on the next restore.

The warning says which version and commit you chose and what will be removed or
undone: added pages, changes to existing pages, contact messages and images.
It shows counts, the newest message time and up to two page titles, without
showing message text or senders. Unknown backup layouts stop the restore rather
than give misleading counts. **A page that you unpublished after that version, or
a language that you removed after it, becomes public again.** The warning does not
say this: it only counts such a page as changed. It also says:

> Sign-in: the password from that version comes back. If you changed it since then,
> sign in with the old one.

Choose one letter:

- **d — Download them first:** keeps the comparison export as a full backup,
  saves it in the list, shows its path and size, reminds you to keep it private,
  then stops. This choice does not take a second export.
- **r — Restore anyway:** continues with code and data replacement.
- **c — Cancel:** deletes the comparison file without keeping a backup or changing
  the live site. Enter also cancels.

If nothing was added or changed, the warning says so and offers only r or c.

**During the restore visitors can read the site, but nobody can save or send a
message.** The admin and the contact form refuse with a clear sentence, and the
typed text stays. Saving starts again as the last step. What was saved after you
read the warning is only in the fresh backup; the command names its path.
Everyone may have to sign in again.

After r, the command records that a restore is in progress and creates separate,
temporary checkouts of the live and the chosen version under
`~/.formulacms/<project>/work/`. Your working files stay as they are. It checks
the files that it must change there, and pulls the production build settings,
before it touches the site. Unlike `pnpm site:prod`, restore puts the backend
back **before** building pages:

1. Closes the site: it updates the backend to the live code with every public
   mutation and action refused, also your own, and root schema validation off.
   It tries one message; only when the site refuses it does the restore go on.
2. Saves a fresh backup. An undo uses it, and it holds everything that was accepted.
3. Replaces the data with the chosen backup in one atomic import, then updates the
   backend to the chosen version, still closed, with validation on, so Convex
   re-checks the stored documents against the schema.
4. Builds the pages of the chosen version and puts them online, then checks for
   a successful 2xx response from the home page of each public language at the
   site address. Redirects must stay on that origin, allowing HTTPS apex/www
   redirects, with at most five hops. A final `/setup`, `/sign-in`, `/admin` or
   address under `/admin` fails even with a 2xx. A successful import or matching
   row counts alone do not mean the restore succeeded.
5. Opens the site: it updates the backend to the unchanged code of the chosen version.
   Then it saves the restore as a new version and removes the in-progress marker
   and temporary checkouts.

A version holds its code and the data from **just before it went online**. It is
not a continuous backup of content saved afterward. Data backups include
uploaded files and sign-in accounts, but not environment settings or pending
scheduled jobs. Your old password may therefore be needed after the restore.

## If a restore fails or is interrupted

If a step fails before the import began, the command puts the live code back and
opens the site. No content is replaced. If the import or a later backend step
fails, the command tries to undo the restore once: it imports the fresh backup,
updates the backend to the previously live code and, when the pages were already
replaced, rebuilds and checks them. Then it opens the site.

A page check that ends at `/setup`, `/sign-in`, `/admin` or an address under
`/admin` starts that same one-time undo immediately, including on a retry.
For any other failure of the pages (build, publication or check), the command
keeps the marker and tells you to retry; the site stays closed until then. If the
same step or check fails on that retry, it undoes the restore. A different one is
a new first failure. If the retry passes, the restore finishes without undo.

If the undo also fails, the command stops. It reports the last known code,
validation and data state (or that the result is uncertain), the fresh backup
path and one retry command:

```sh
pnpm site:restore
```

If the undo's page check ends at `/setup`, the undo finishes and removes the
marker. It tells you the site before this restore was not set up yet and to open
the site's `/setup` address to finish setting it up.
If the undo's page checks otherwise fail, the pre-restore code and data are already
back, but the page checks have not passed. The retry line ends the restore's report
and tells you to run `pnpm site:restore` to try the pages again. The CLI then prints
`Restore failed: <message>`. It never starts another undo.

Ctrl-C or closing the terminal **does not guarantee that a running import stops**.
The backend may still be working. Leave the saved backup and in-progress marker
in place, then run `pnpm site:restore` without a number to finish the recorded
restore or undo. It resumes without another warning and keeps the backup that it
has. Convex runs imports one after the other, so a repeated import also waits for
the interrupted one. Once the data and code are back, a retry only rebuilds the
pages, checks them and opens the site, unless the pages trigger the one-time undo
described above. Once the site has started to open, a retry never replaces data.
While it is present, `pnpm site:prod`, `pnpm site:rollback` and restore with a
number refuse to start.

## Supported limits

Restore is supported for changes to typed tables in the site's **root schema**.
Restoring across a change to a **component's own schema is not supported**. The
backup reader includes component data, including nested components; that does
not prove that changing a component schema can be restored safely.

The validation re-check was proven with typed root documents. Published page
text stored inside strings is outside that schema check; the public-page checks
catch failures in the language home pages they request, not every page or every
possible content error. Check other important pages yourself after a restore.

Local rehearsals did not prove uninterrupted service for uncached reads, writes
or the newer frontend during the rebuild. Cached-page observations do not promise
zero downtime. In a rehearsal, signed-in
people had to sign in again about a minute after the import.
The workflow targets one owner site: tens of pages, hundreds of messages and
backups up to a few hundred MB. It reads backup document files line by line,
then holds the comparison rows in memory.

The commands use Convex's documented
[export](https://docs.convex.dev/database/import-export/export),
[import](https://docs.convex.dev/database/import-export/import),
[deploy](https://docs.convex.dev/cli/reference/deploy) and [schema validation
option](https://docs.convex.dev/database/schemas#schemavalidation-boolean), and
Vercel's [build](https://vercel.com/docs/cli/build) and [prebuilt
deployment](https://vercel.com/docs/cli/deploy#prebuilt). The combined restore
procedure is specific to formulacms; those providers do not document it as one
operation. Taking a fresh backup follows Convex's [backup and restore
guidance](https://docs.convex.dev/database/backup-restore).