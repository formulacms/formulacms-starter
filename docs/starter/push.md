# Push your site and restore a backup

Run these commands in your own site's folder, after linking it to its Convex
backend and Vercel project. They do not run in the formulacms source repository.
Commit your changes first: both commands refuse uncommitted files. Keep the Git
history available; a restore needs the recorded commit.

Safe push supports sites served at the domain root (no basePath).

```sh
pnpm site:push
pnpm site:restore [<push number>]
```

For example, `pnpm site:restore 12` chooses record 12. Without a number, restore
chooses the latest push whose backend step succeeded. If a restore was
interrupted, the same command without a number resumes it instead.

## What a push does

1. Checks the committed files, generated Convex bindings and project settings,
   then runs the type and block factory checks and pulls production Vercel settings
   with `vercel pull --yes --environment=production`. If that pull fails, nothing
   is backed up or pushed.
2. Confirms which backend will receive the push and saves a full data backup,
   including uploaded files and component data such as sign-in accounts. Then it
   compares the blocks in that backup with the blocks in your code. See
   [Deleted and archived blocks](#deleted-and-archived-blocks).
3. Calls `pnpm deploy:backend` with Convex's `--cmd` build step. **The pages build
   first; the backend is pushed only after that build succeeds.** The build runs
   `vercel build --prod --yes` and checks that its backend matches the backup's target.
4. Publishes those built pages with `vercel deploy --prebuilt --prod`.
5. Saves a numbered push record with the time, commit, backend, Vercel project,
   backup path, deployment address and step results. A failed push after a backup
   also records which steps finished.

The build reads the backend that is already live. After the first recorded
backend push, push builds stop on a failed CMS read instead of using fallback
content. If a page needs a new backend function, push in two steps: first add
the function without using it in pages, then push the pages that use it.
The first push keeps the usual fallback because there is no earlier push.
Ordinary `pnpm build`, development and visitor requests keep their usual behavior.
Public pages keep static rendering and refresh through ISR (normally 300 seconds);
paths missing at build time can render when first requested.

If the backend was pushed but publishing the pages failed, **fix and push again,
or re-push the previous commit shown in the message**. A data restore also undoes
content changes and visitor messages; use it only when that is what you intend.

## Deleted and archived blocks

A push stops when a page still uses a block that your code no longer has. The
backend and the pages stay as they are. The message names the block and the
pages, and after a page it can name the place. Clear each use on the live site,
then push again:

- **No place named.** Remove the block from the page and publish the page. An
  unpublished page also keeps its last public version, so publish it and then
  unpublish it again. For a page that was never public, saving the draft is
  enough.
- **`language is off`.** Switch that language on in Settings, Languages. Remove
  the block from the page in that language and publish it. Then switch the
  language off again.
- **`in Trash`.** Restore the page, remove the block and publish the page. Or
  delete the page permanently, and push again after it is erased.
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

The push also stops when it cannot read a published version of a page. The
check reads the backup, not the live site at the moment of the deploy. If
somebody publishes a page with the deleted block between the two, the public
page leaves out that block.

Archive and Restore of a block change `site/blocks.manifest.json` in your code
(`lib/blocks/blocks.manifest.json` in a site without that file). Commit the
changed files and push. The live site then no longer offers an archived
block for a page. Archive refuses a block that a page of your local site uses. A
page of the live site that still holds the block keeps it.

`pnpm site:restore` stops in the same way when a page in the chosen backup uses
a block that the code of that record does not have. Choose another backup.

## Where records and backups live

On the machine that runs the command:

```text
~/.formulacms/<project>/pushes.jsonl
~/.formulacms/<project>/backups/
```

`<project>` combines the Vercel project id and Convex deployment name. The commands
refuse a missing identity or a different backend or Vercel project at restore.
Records contain UTC times; the restore warning shows your machine's local time.

Backups stay outside your repository and temporary folders. Their folders are
private to your account (0700); records and backup files are private (0600).
After saving a backup the command prints its path and size, never its contents.
**Backups hold visitor messages and password hashes. Keep them private.** Do not
commit them or attach them to a support report.

The default is to keep the 10 newest backups. To change that, put this setting in
`formulacms.push.json` at your site's root and commit it:

```json
{ "keepBackups": 10 }
```

Use a positive whole number. Backups needed by the current restore are protected,
so there can temporarily be more than this number. Records remain even when an
older backup is removed; a record without its backup cannot be restored. These
files live on this machine, not in Git or on Vercel. Keep a private copy elsewhere
if you need recovery after losing the machine.

## Restore code and data

Restore first checks the target, reads the chosen backup and exports the current
data to a private temporary comparison file for the warning. This is not a backup
record and does not count toward retention. The comparison file is deleted when
the command ends; any file left by a killed command is deleted on the next restore.

The warning says which push and commit you chose and what will be removed or
undone: added pages, changes to existing pages, contact messages and images.
It shows counts, the newest message time and up to two page titles, without
showing message text or senders. Unknown backup layouts stop the restore rather
than give misleading counts. The warning also says:

> Sign-in: the password from that push comes back. If you changed it since then,
> sign in with the old one.

Choose one letter:

- **d — Download them first:** keeps the comparison export as a full backup,
  records it, shows its path and size, reminds you to keep it private, then stops.
  This choice does not take a second export.
- **r — Restore anyway:** continues with code and data replacement.
- **c — Cancel:** deletes the comparison file without keeping a backup or changing
  the live site. Enter also cancels.

If nothing was added or changed, the warning says so and offers only r or c.

After r, the command takes and records a fresh backup for undo, then records
that a restore is in progress and creates a separate, temporary checkout under
`~/.formulacms/<project>/work/`. Your working files stay as they are. The checkout
pulls production build settings before any restore backend change. If that pull
fails during undo, the backend undo still runs; pages retry the pull before building.
A repeated failure keeps the recovery marker and backup for a pages-only retry. Unlike push, restore puts the backend back **before** building pages:

1. Pushes the chosen commit's backend with root schema validation temporarily
   off. The schema edit happens only in the temporary checkout. Existing plain
   schema options are kept; options that cannot safely be edited stop the restore.
2. Replaces the data with the chosen backup in one atomic import.
3. Pushes that backend again with validation on, so Convex re-checks the stored
   documents against the schema.
4. Builds and publishes the chosen commit's pages, then checks for a successful
   2xx response from the home page of each public language at the site address.
   Redirects must stay on that origin, allowing HTTPS apex/www redirects, with
   at most five hops. A final `/setup`, `/sign-in`, `/admin` or address under
   `/admin` fails even with a 2xx. A successful import or matching row counts
   alone do not mean the restore succeeded.
5. Saves the restore record and removes the in-progress marker and temporary
   checkouts.

The chosen record pairs its commit with the data backed up **before that push**.
It is not a continuous backup of content saved afterward. Data backups include
uploaded files and sign-in accounts, but not environment settings or pending
scheduled jobs. Your old password may therefore be needed after the restore.

## If a restore fails or is interrupted

If a backend restore step fails, the command tries to undo it once: it pushes the
previously live code with validation off, imports the fresh pre-restore backup,
pushes that code with validation on, rebuilds the pages and checks them. It reports
that the restore failed even when this undo succeeds.

A page check that ends at `/setup`, `/sign-in`, `/admin` or an address under
`/admin` starts that same one-time undo immediately, including on a retry.
For any other page-check failure, the command keeps the marker and tells you to
retry. If the same check for the same language fails on that retry, it undoes
the restore. A different check or language is a new first failure. If the retry
passes, the restore finishes without undo. An undo replaces any writes made
since the pre-restore backup.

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
restore or undo. It resumes without another warning or another backup. Once all
backend steps have passed, retry only rebuilds and publishes the pages and checks
them, unless a restoring-phase page-check failure triggers the one-time undo
described above. A failed page build or publication also leaves the marker for
retry. During undo, retries after backend completion never replace the data again.
While it is present, `pnpm site:push` and restore with a number refuse to start.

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
zero downtime. Whether existing sign-in sessions survive was not measured.
The workflow targets one owner site: tens of pages, hundreds of messages and
backups up to a few hundred MB. It reads backup document files line by line,
then holds the comparison rows in memory.

The commands use Convex's documented [export](https://docs.convex.dev/database/import-export/export),
[import](https://docs.convex.dev/database/import-export/import),
[deploy](https://docs.convex.dev/cli/reference/deploy) and
[schema validation option](https://docs.convex.dev/database/schemas#schemavalidation-boolean),
and Vercel's [build](https://vercel.com/docs/cli/build) and
[prebuilt deployment](https://vercel.com/docs/cli/deploy#prebuilt).
The combined restore procedure is specific to formulacms; those providers do
not document it as one operation. Taking a fresh backup follows Convex's
[backup and restore guidance](https://docs.convex.dev/database/backup-restore).
