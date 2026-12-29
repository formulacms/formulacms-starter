# formulacms

formulacms is a self-hosted, fair-source, full-stack CMS for Next.js. The admin, the content backend and the public site are one Next.js and Convex app that you own. It includes:

- A public site with a home page, navigation, SEO and responsive blocks.
- An admin for pages, media, menus and settings.
- Convex as the backend and Convex Auth for admin sign-in with a username and password.
- Email through SMTP or Resend, with an owner-restricted test.

## Quickstart

You need Node.js 22 or newer, pnpm 11 and git. You do not need a Convex account.

1. Get the code and install it:

   ```bash
   git clone https://github.com/formulacms/formulacms-starter.git my-site
   cd my-site
   pnpm install
   ```

   Keep the `.git` folder: it holds the history of your site.

2. Start the site:

   ```bash
   pnpm dev
   ```

   The first time, Convex asks where to run the backend:

   - If it asks "Would you like to login to your account?", choose "Start without an account" and press Enter. Then press Enter at "Continue?". Everything runs on your computer.
   - If you are already signed in to Convex, it asks "What would you like to configure?" instead. Press Enter at each question to create a new project. Your development backend then runs in your Convex account. If Convex also asks "Use cloud or local dev deployment?", choose "local deployment (BETA)" to keep it on your computer.

   The first start takes about a minute. When it is ready, the terminal shows your owner setup code in a box, just above the line "Ready". Keep the terminal open.

   On the first start, the log may show errors that say "Too many writes per second". You can ignore them: Convex runs those jobs again by itself.

3. Open `http://localhost:3000/setup` and complete the three steps:
   1. Choose the "Site language" and the "Timezone". Select "Continue".
   2. Create your account: your name, a username, a password of at least 10 characters (twice) and the "Owner setup code" from the terminal. Select "Create account". You sign in with the username and the password.
   3. Enter the "Site name". The "Site address" is filled in. Select "Finish setup".

   Until you publish a page in step 4, `http://localhost:3000` shows "Page not found".

4. Publish the home page:
   1. In the admin, open "Content". Select the title of the page marked "Home page".
   2. The page is empty and shows "Choose content to add". Select "Add example" on "Rich text".
   3. Select "Save", then "Publish". When "Publish with warnings?" appears, select "Publish anyway". You see two warnings: the page has no H1, and its SEO description is empty. You can repair both later. For the H1, click the title in the page and choose H1 in the toolbar.
   4. Open `http://localhost:3000` in a private window. You see your page.

To stop the site, press Ctrl+C. To start it again, run `pnpm dev`.

If something goes wrong, see [Local setup](docs/starter/local-setup.md).

When the folder `site/` is not there yet, `pnpm dev` makes it. It holds the look, the words and the blocks of your site: colours, fonts, header, footer, fixed words and blocks. Commit all changes: some generated files outside `site/` change with it. See [The site folder](docs/starter/site-folder.md).

### Keep your site in your own Git repository

After `git clone`, the address `origin` is the official starter. Never push your site there. Make an empty repository of your own, for example on GitHub, commit all changes, then run:

```bash
git remote rename origin starter
git remote set-url --push starter no-push
git remote add origin <address of your empty repository>
git push -u origin main
```

The second line makes a push to the starter fail.

## Put your site online

Vercel can serve the Next.js app, and Convex runs the backend in its cloud. Follow [`docs/starter/hosting.md`](docs/starter/hosting.md) from the folder where the Quickstart works.

## After setup

In Settings -> General, replace the logo, the favicon, the OG image (the picture for shared links), the contact details and the social links.

## Email

Email is off in a new site. First open Settings -> Modules, turn on **Email** and **SMTP** (or **Resend**), and select **Apply reviewed changes**. Until then, Settings -> Email sends you to Modules.

SMTP and Resend are the two email providers in formulacms. A provider sends nothing until you enable it in Settings -> Email and the mail server accepts its test. Before that, the Console fallback sends nothing and returns a `not_configured` result.

Set every email value only in the Convex environment. Do not put any of them in `.env.local`, in Settings or in application data. Run the commands in the site folder; they target the deployment in `.env.local`. For hosted sites, add `--prod`.

**SMTP.** Set the server, the user name and the password. The port is optional and defaults to 465:

```bash
pnpm exec convex env set EMAIL_SMTP_HOST mail.example.com
pnpm exec convex env set EMAIL_SMTP_USER your-user-name
pnpm exec convex env set EMAIL_SMTP_PASSWORD
pnpm exec convex env set EMAIL_SMTP_PORT 587
```

Run the password command without a value. It asks for the password and shows it on screen while you type. On macOS you can instead copy the password, then run `pbpaste | pnpm exec convex env set EMAIL_SMTP_PASSWORD`. The connection is always encrypted: port 465 uses TLS from the start, and any other port, such as 587, must upgrade with STARTTLS. The mail server needs a publicly trusted certificate. Not supported: OAuth sign-in, connection pools, delivery webhooks, servers that need no sign-in, and self-signed or mismatched certificates. Spaces and line breaks at the start or end of a value are ignored.

**Resend.** Set its key. On macOS, copy the key, then pipe it from the clipboard:

```bash
pbpaste | pnpm exec convex env set RESEND_API_KEY
```

Otherwise run `pnpm exec convex env set RESEND_API_KEY` without a value. It asks for the key and shows it on screen while you type. If you already put a key or an SMTP value in `.env.local`, delete that line.

Then open Settings -> Email. Set the sender, enable a provider, check the configuration and send the owner-restricted test. The provider becomes active when the mail server accepts the test. Enabling another provider turns email off until that provider passes its own test. Set up the sending domain with your provider's SPF, DKIM and DMARC instructions. Provider acceptance is not proof of inbox delivery.

To register another email provider, follow [Register another email provider](docs/starter/operations.md#register-another-email-provider). That is a code, test, build and release change; **More providers** in Settings -> Email only shows the bundled-provider list and a developer link; it never installs code or changes a running app. Once registered, the provider appears in the list and you enable it with its checkbox.

## AI setup

AI is off by default. Turn it on in Settings -> Modules, then set up the assistants in Settings -> AI. Set `OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` in the Convex environment for the provider you use. Run the command in the site folder, with your provider's key name. On macOS:

```bash
pbpaste | pnpm exec convex env set OPENROUTER_API_KEY
```

Otherwise run the command without a value. It asks for the key and shows it on screen while you type. For the hosted site, add `--prod`.

The Block creator (Settings -> AI -> Block creator) runs on your computer during local development. It makes your blocks in all three tabs of **Add block**: see [Authoring Blocks](#authoring-blocks). It works with an API key, or with Claude Code or Codex when you are signed in to it on this computer.

With an API key, it needs the provider's Convex key above and its own key in `.env.local`. Set it up in this order:

1. Settings -> Modules: turn AI on.
2. Set the provider key in the Convex environment, as shown above, then press **Check connection** in Settings -> AI. This is the same step as for the other AI features.
3. Add the Block creator's key for the same provider as one line in `.env.local`, for example `FORMULACMS_DEV_OPENROUTER_API_KEY=<your key>` (`FORMULACMS_DEV_ANTHROPIC_API_KEY` and `FORMULACMS_DEV_OPENAI_API_KEY` also work). The Block creator sends its requests with this key, from this computer. This key stays on this computer and is not sent to Convex.
4. Settings -> AI -> Block creator: choose the provider and a model, then save.

With Claude Code or Codex, you need no key: do step 1, then choose Claude Code or Codex as the provider in step 4.

Only the Block creator's key goes in `.env.local`; the Convex key, `RESEND_API_KEY` and the `EMAIL_SMTP_*` values never do.

## Releases and upgrades

A published formulacms release is identified only by its immutable, annotated SemVer Git tag. Package, engine, schema and release-recipe versions are component versions, separate from release identity.

formulacms is before version 1.0. Until then, any release, for example 0.3.0 to 0.3.1 or 0.3 to 0.4, may bring breaking changes and may have no upgrade path. When a release has no upgrade path, start a fresh site with it. The release notes and `starter.transitions.json` say whether you can upgrade to a release. From 1.0 on, a breaking change or a release without an upgrade path comes only with a new major version.

This starter becomes your own fork. Regeneration creates a fresh starter for a new project; it never updates or overwrites an existing fork. To adopt a compatible release, use the [manual fork-upgrade playbook](./docs/starter/operations.md#fork-upgrade-playbook) and review every change in your own upgrade branch. Read the upgrade file for your version, if the release declares one, before any `git pull` or merge of a release, for example `git show <new-tag>:upgrades/<your-tag>-to-<new-tag>.md`. The releases 0.2.0 to 0.5.11 cannot update an older site: each one is for new sites only. Before you merge, validate the exact declared pair in `starter.transitions.json`:

```bash
node --import tsx scripts/check-release-transition.ts \
  --source-tag <source-tag> \
  --target-tag <target-tag>
```

## Page limit

This release supports at most 499 total pages and 499 published pages. Page writes reject the 500th total or published page.

After you import content, and before each release, run `pnpm check:pilot-envelope` against the deployment. It fails at the limit. For an early signal, run `pnpm check:pilot-envelope:capacity` on a schedule. It returns nonzero at 400 of 499 pages (80%), for total or published pages. Send that result to the site owner and plan for the limit.

After an email provider is active, Settings -> Email provides an owner-restricted test. It sends a fixed, redacted message to the owner's account. Provider acceptance is not inbox delivery, and the starter does not configure alert routing or runtime-error monitoring.

## Where each value goes

Use `.env.local` for local development, not `.env`. The table lists names only. The two secrets must be equal in `.env.local` and the development deployment, and equal on Vercel and the production deployment. Sign-in needs no auth secret: Convex Auth signs its own tokens in the deployment (`convex/auth.ts`).

| Value                                                       | Local (`.env.local`)                     | Convex                                            | Vercel   |
| ----------------------------------------------------------- | ---------------------------------------- | ------------------------------------------------- | -------- |
| `CONVEX_DEPLOYMENT`                                         | Written by `convex dev`                  | —                                                 | —        |
| `NEXT_PUBLIC_CONVEX_URL`                                    | Written by `convex dev`                  | —                                                 | Required |
| `CONTACT_IP_PROOF_SECRET`                                   | Written by `pnpm dev` on the first start | Required                                          | Required |
| `REVALIDATE_SECRET`                                         | Written by `pnpm dev` on the first start | Required                                          | Required |
| `NEXT_PUBLIC_SITE_URL`                                      | Optional                                 | —                                                 | Required |
| `SITE_URL`                                                  | —                                        | Hosted site: the address used for publish refresh | —        |
| `FORMULACMS_OWNER_CLAIM`                                    | Never                                    | Owner setup code                                  | Never    |
| `EMAIL_SMTP_HOST`, `EMAIL_SMTP_USER`, `EMAIL_SMTP_PASSWORD` | Never                                    | Optional (required for SMTP)                      | Never    |
| `EMAIL_SMTP_PORT`                                           | Never                                    | Optional (default 465)                            | Never    |
| `RESEND_API_KEY`                                            | Never                                    | Optional                                          | Never    |
| `OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` | Never                                    | Optional                                          | Never    |
| `FORMULACMS_DEV_OPENROUTER_API_KEY` and the other two       | Optional, for the Block creator          | —                                                 | —        |
| `FORMULACMS_ALLOW_LOCAL_IMAGE_IPS`                          | Local production-build check only        | —                                                 | Never    |

The installation owner is the only CMS user. A sign-in account on its own has no admin access. The starter has one fixed admin role and no other users, invitations or roles; see `docs/starter/community-roles.md`. See `docs/starter/operations.md` for the operator contract.

If you forget your password, or wrong guesses lock your account, run `pnpm owner:recover` in the site's folder. It prints a one-time link that works once and expires after 15 minutes. Open it, choose a new username and password, and the site moves to that account. There is no password reset by email. See "Owner recovery" in `docs/starter/operations.md`.

## Development

The main commands are `pnpm dev`, `pnpm typecheck`, `pnpm lint`, `pnpm test:run`, `pnpm blocks:sync --check`, `pnpm check:tokens`, `pnpm check:public:images` and `pnpm check:preflight`. `pnpm test:run` proves that formulacms itself works in your site. Of your own blocks it checks only a few basic rules, for example that each one has an `aiHint`. Check your blocks, parts and words with `pnpm typecheck`, `pnpm lint` and `pnpm build`, and look at the site. `pnpm lint` also shows warnings in the code of formulacms: look at the errors, and at the files in `site/`. `pnpm dev` runs one Convex watcher and starts Next.js after Convex is ready. `pnpm dev:dashboard` opens the Convex dashboard.

Three commands work on your live site: `pnpm site:prod` deploys your code, `pnpm site:rollback` brings the earlier code back and keeps today's content, and `pnpm site:restore` brings back the code and the content of an earlier version. See [`docs/starter/put-online.md`](docs/starter/put-online.md).

Cookies belong to the host name, not the port, so `localhost:3000` and `localhost:3001` share sign-in cookies. If one local app sends you to `/sign-in` unexpectedly, stop the other app, use separate browser profiles or host names, or clear the local session. This affects local browsers only.

`pnpm check:preflight` finds common local setup problems: a missing `.env.local`, placeholder values, old Node.js or pnpm versions, a production deployment and non-local addresses. It also compares the two secrets in `.env.local` with the Convex deployment and checks that `FORMULACMS_OWNER_CLAIM` is set. It reports variable names only and never prints a value. When the Convex CLI is signed out or has no deployment, these checks warn instead of fail.

`pnpm check:preflight` also protects an upgrade. First, the module files that the formulacms release owns, such as `lib/modules/catalog.generated.ts`, must match the release. If one was changed by hand, `pnpm check:preflight` and `pnpm build` stop and print how to restore it from the release tag. Second, every module that your backend stores as enabled must exist in this release. If one does not, the check stops, names it and lists the steps to disable it first. When the backend cannot be read, this check never passes: the check ends with "Starter preflight finished: N verified, M could not run". `pnpm check:preflight:strict` turns that into a failure.

### Browser checks

The local image allowlist is built from `NEXT_PUBLIC_CONVEX_URL` at build time, so rebuild after changing the local Convex port.

Build the site and start it. `pnpm start` also keeps Convex running, and does not end by itself:

```bash
pnpm exec playwright install chromium
pnpm build:local
pnpm start
```

Then run the checks in a second terminal:

```bash
pnpm check:preflight
pnpm check:e2e:local
pnpm check:app-creation
pnpm check:app-creation:report
pnpm check:app-creation:feedback
```

- On Windows, run these commands in WSL. Some of them begin with `NAME=value`, which the Windows command prompt does not know.
- Install Chromium once for the pinned Playwright version. `pnpm install` does not download it.
- `check:e2e:local` and `check:app-creation` need a deployment where setup is complete. They never skip the setup screen. To test setup itself, set `STARTER_E2E_ONBOARDING=single` and `STARTER_E2E_OWNER_CLAIM` against a fresh, disposable deployment.
- `check:app-creation` checks the home page in the state it finds: private and not indexed before the first publish, or with its language, canonical address and language alternates after it. Set `STARTER_APP_QA_HOME=unpublished` or `STARTER_APP_QA_HOME=published` to require one state.
- For a release check, name the languages so a missing route cannot weaken the check: `STARTER_APP_QA_DEFAULT_LOCALE=en STARTER_APP_QA_LOCALES=en pnpm check:app-creation`.
- `check:app-creation:report` writes JSON reports and a feedback summary to `.cms-starter/`, which git ignores. Review these files before you share them, because they can contain local paths and values you entered. `check:app-creation:feedback` rebuilds only the summary from fresh reports.
- `pnpm build:local` and `pnpm start` serve the production build on `http://localhost:3000` against the development deployment. Use `pnpm build` and `pnpm start:deploy` only with real hosted values on both sides.
- Do not bind `next start` or `next dev` to `127.0.0.1`, another `127.x` address or `[::1]`. Leave out `-H` or use `-H localhost`, and point a reverse proxy at `localhost:PORT`. See [Next.js #94745](https://github.com/vercel/next.js/issues/94745). Remove this note once a Next.js release includes [#95917](https://github.com/vercel/next.js/pull/95917).

## Continuous integration

The GitHub Actions workflow (`.github/workflows/ci.yml`) runs on every pull request and every push to `main`. It installs dependencies, runs the dependency audit, lint, type-check and tests, builds the app and runs the fresh-setup test against a local Convex deployment. A second job opens every block in the block simulator and checks that its text fields respond to one, two and three clicks (`pnpm check:blocks:render`). The workflow needs no Convex account.

Add a `CONVEX_DEPLOY_KEY` repository secret to also run a dry run of the Convex deployment on pushes to `main`. Without it, that step is skipped with a warning. To create the key: in the Convex dashboard, open your production deployment, then Deployment Settings › General › Generate Production Deploy Key.

## Authoring Blocks

A block is one section of a page. There are two ways to make your own block: in the admin, or by hand. Both make the same files, in `site/blocks/<type>/`.

You make blocks on your computer. The hosted site does not have the screens for it. It gets a new block with your code.

### In the admin

1. Run `pnpm dev`. In the admin, open Settings -> Blocks and select **Add block**.
2. Choose a tab. All three need AI: an API key, or Claude Code or Codex signed in on this computer. See [AI setup](#ai-setup).
   - **Prompt**: describe the block in words.
   - **Snapshot**: paste or upload a picture of the block.
   - **From code**: paste the HTML or the React code of one section.
3. Fill in **Block name**.
4. In **Prompt** and **From code**, select **Preview**, look at the block, then select **Create**. In **Snapshot**, select **Generate proposal**, check the fields, then select **Write code**.
5. The Block editor opens. Correct there how the block looks. You add fields in the code, in `site/blocks/<type>/`.
6. Add the block to a page and publish the page.
7. Commit all changes.

Without AI, start from a block that you have: open it in Settings -> Blocks, select **Duplicate** and give the copy a name. Then go on with step 5.

The Block creator cannot make forms yet.

### By hand

You write three things: the fields in `descriptor.ts`, the HTML in `renderer.tsx`, and one entry in `site/blocks.manifest.json`. Then you run `pnpm blocks:sync` and restart `pnpm dev`. Follow [Write a block by hand](docs/starter/content-model-authoring.md#write-a-block-by-hand): it has a full example to copy, and the checks to run.

For a block that shows data of your own, such as bookings, see [Show it in a block](docs/starter/site-folder.md#show-it-in-a-block).

## Authoring Content Types

A content type is for things with their own list or their own address, such as events or products. The shipped type Page is only an example. The quickest way to add a type:

1. Write a JSON file, for example `my-type.json`. [Create a content type](docs/starter/content-model-authoring.md#create-a-content-type) has an example to copy.
2. Run `pnpm content-type:new -- --spec my-type.json`.
3. Restart `pnpm dev`: stop it with Ctrl+C, then start it again. Until it restarts, the admin can show raw label keys, such as `sidebar.contentType.<type>.plural`, instead of the new type's labels.
4. Run the checks and finish the type, as the same guide says. Then commit all changes.

The guide also says how to write a type by hand.

## Public addresses, routes and revalidation

The starter uses three kinds of path. Keep them apart when you edit menus, links, metadata, redirects or cache refresh.

- **Public addresses** are what visitors see and share. The default language has no prefix (`/`, `/services`). Other languages have one (`/fr`, `/fr/services`). Menus, canonical links, hreflang links, sitemaps, redirects and page links use these addresses.
- **Internal route paths** are the App Router paths that render public pages, under `app/(public)/[locale]/[[...path]]`. The public address `/services` renders through `/en/services`. Use `toInternalRoutePath` to convert one.
- **Revalidation paths** go to `revalidatePath`. They are internal route paths. When an address or parent page changes, include the old public addresses too. `pageRevalidationPaths` builds the full set.

## Security headers and license

The security-header contract is in [`docs/starter/security-headers.md`](docs/starter/security-headers.md). For the license, see `LICENSE`.
