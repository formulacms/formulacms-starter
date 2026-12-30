# Put your site online

Vercel serves the Next.js app and Convex runs the backend. Start from the folder where `pnpm dev` works on `http://localhost:3000`. Run every command in that folder, in one terminal window.

**Is your site online already, and only this folder is new, for example on a second computer?** Then stop `pnpm dev` with Ctrl+C and do only this, in this order:

1. Do steps 1 and 2 below.
2. Connect this folder to the Convex project of your live site. Always do this, whatever `.env.local` says:

   ```bash
   pnpm exec convex dev --configure existing --once
   ```

   Choose the Convex project of your live site in the list. If you have only one project, Convex asks yes or no.

   From now on, `pnpm dev` uses the development backend of that project. Your live site does not change.

3. Do step 6 below, with the name of the Vercel project of your live site.
4. Check that this folder uses the right backend. Run `pnpm exec convex dashboard --prod` and open the settings: they show the address of the production backend, `https://<name>.convex.cloud`. In Vercel, open the project of your live site and then "Environment Variables": `NEXT_PUBLIC_CONVEX_URL` for Production must have the same address. If it is different, do not run `pnpm site:prod`. Do point 2 again with the right project.
5. Run `pnpm site:prod`.

Do not repeat the other steps: step 3 makes a new backend, step 11 replaces the secrets of your live site, and step 12 is only for the first setup.

## What you need

- A Vercel account and the Vercel CLI 64.6.0 or later: `pnpm i -g vercel`.
- A Convex account.
- A project name for both services, for example `my-site`. Use lowercase letters, digits and hyphens. This page uses `my-site`; replace it everywhere.

Vercel and Convex both have free plans with usage limits; read each plan's limits before you choose one.

The pages and media you made on your computer stay there. The hosted site starts empty, and you set it up once more.

## Steps

1. Sign in to Vercel:

   ```bash
   vercel login
   ```

2. Sign in to Convex:

   ```bash
   pnpm exec convex login
   ```

   When Convex asks "Would you like to link your existing deployment to your account?", answer no.

3. Only if `CONVEX_DEPLOYMENT` in `.env.local` starts with `anonymous:`, create a Convex cloud project. Skip this step when it starts with `dev:`.

   After this step, `pnpm dev` shows an empty site. First save a copy of your pages and media. Keep `pnpm dev` running in a second terminal. If Convex asks to link the deployment to your account, answer no. When the site is ready, run:

   ```bash
   cp .env.local .env.computer.local
   pnpm exec convex export --include-file-storage --path ../my-site-copy.zip && chmod 600 ../my-site-copy.zip
   ```

   The copy also holds your owner account: keep it private and out of Git. `chmod 600` lets only you open it. Now stop `pnpm dev` with Ctrl+C and create the project:

   ```bash
   pnpm exec convex dev --configure new --project my-site --once
   ```

   Convex may ask "Where should this dev deployment run?". Choose the region nearest to your visitors and press Enter.

   From now on, `pnpm dev` uses a new, empty development backend in the cloud. The next `pnpm dev` sets up this backend by itself and shows a new owner setup code for it. Then complete the setup screen again, as in README Quickstart step 3.

   Your old pages stay on this computer. To go back to them, stop `pnpm dev` and run:

   ```bash
   cp .env.local .env.cloud.local
   cp .env.computer.local .env.local
   pnpm dev
   ```

   When Convex asks to link the deployment, answer no. Before you go on with step 4, stop `pnpm dev` and run `cp .env.cloud.local .env.local`.

4. Send the backend code to production:

   ```bash
   pnpm deploy:backend
   ```

   - It prints the production backend address on a line `NEXT_PUBLIC_CONVEX_URL=https://<name>.convex.cloud`. Copy that address.
   - It then asks "Do you want to push your code to your prod deployment … now?". Answer yes.

5. Create the Vercel project:

   ```bash
   vercel project add my-site
   ```

   If your Vercel account has more than one team, add `--scope <team>` to this command and to `vercel link` in step 6. Use the short name of the team in its Vercel address.

6. Connect the folder to the project. First back up your local values, because `vercel link` can write to `.env.local`:

   ```bash
   cp .env.local .env.backup.local
   vercel link --yes --project my-site
   ```

   If `pnpm dev` stops working afterwards, restore the backup with `cp .env.backup.local .env.local`.

7. Find your site address:

   ```bash
   vercel api "/v9/projects/my-site/domains"
   ```

   - Your address is the `"name"` that ends in `.vercel.app`, for example `my-site.vercel.app`.
   - If the name is taken, Vercel gives a different one.

8. Save both addresses in this terminal. Replace the examples with your values:

   ```bash
   SITE=https://my-site.vercel.app
   CLOUD=https://happy-animal-123.convex.cloud
   ```

   If you close the terminal, run this step again before you continue.

9. Set the address on the Convex production backend:

   ```bash
   pnpm exec convex env set SITE_URL "$SITE" --prod
   ```

10. Set the addresses on Vercel:

    ```bash
    printf '%s' "$SITE" | vercel env add NEXT_PUBLIC_SITE_URL production --force --yes
    printf '%s' "$CLOUD" | vercel env add NEXT_PUBLIC_CONVEX_URL production --force --yes
    ```

    These two are public addresses, so they are not secret, and the Vercel warning that visitors can see them is expected.

11. Create the two secrets once for this fresh hosted site. Each value goes to both services over stdin. CLI output is captured so values cannot appear in terminal output, even on failure. Run from the linked site folder; `--prod` must select this site's Convex production deployment.

    ```bash
    node --input-type=module <<'NODE'
    import { randomBytes } from "node:crypto"
    import { spawnSync } from "node:child_process"

    for (const name of ["CONTACT_IP_PROOF_SECRET", "REVALIDATE_SECRET"]) {
      const value = randomBytes(32).toString("hex")
      const commands = [
        ["pnpm", ["exec", "convex", "env", "set", name, "--prod"]],
        ["vercel", ["env", "add", name, "--environment", "production", "--type", "secret", "--force", "--yes"]],
      ]
      for (const [command, args] of commands) {
        const result = spawnSync(command, args, {
          input: value,
          stdio: ["pipe", "pipe", "pipe"],
        })
        if (result.error || result.status !== 0) {
          throw new Error(`${command} failed setting ${name}; fix CLI access and rerun this whole block before deploying.`)
        }
      }
    }
    NODE
    ```

    This replaces both production secrets. If it fails, fix CLI access and rerun the whole block before deploying. Keep existing values on an established site unless deliberately rotating them. This uses the same pairing as local setup; see [operations](operations.md#required-environment) and the [Vercel](https://vercel.com/docs/cli/env) and [Convex](https://docs.convex.dev/cli/overview#read-and-write-environment-variables) command references.

12. Set the owner setup code on production. Copy the printed code.

    ```bash
    (
      FORMULACMS_OWNER_CLAIM_VALUE="$(openssl rand -hex 32)" &&
      printf '%s' "$FORMULACMS_OWNER_CLAIM_VALUE" | pnpm exec convex env set FORMULACMS_OWNER_CLAIM --prod &&
      printf '%s\n' "$FORMULACMS_OWNER_CLAIM_VALUE"
    )
    ```

    Run this step only once, before the first setup. The code works only while the site has no owner. To get back in later, run `pnpm owner:recover --prod`; see "Owner recovery" in [`docs/starter/operations.md`](operations.md#owner-recovery).

13. Deploy the site. The build takes a few minutes.

    ```bash
    vercel deploy --prod
    ```

14. Open `https://my-site.vercel.app/setup`, with your address from step 7. Complete the three setup steps with the code from step 12.

    After the first deploy, the address can show "deployment not found" for about a minute, so wait and reload the page.

    Use only this address. The other addresses that Vercel prints are protected by Vercel.

## Check that it works

1. Sign out, then sign in again.
2. Publish the home page as in README Quickstart step 4.
3. Open your address in a private window. You see the page.
4. Open `/no-such-page`. You see "Page not found".
5. For a contact form, open Settings, Modules on the hosted site. Turn on Email first, then Inbox and Form, and apply the changes. Without these three modules, visitors do not see the form.

## Later

- New code: commit it, then run `pnpm site:prod`. `git push` saves your code. It does not change your live site. `pnpm site:prod` deploys your code to your live site. Do not edit the live site while it runs. See [`docs/starter/put-online.md`](put-online.md). If the new code narrows the schema of a table that already holds data, read [`docs/starter/staged-schema-changes.md`](staged-schema-changes.md) first.
- Go back when the new code is wrong: run `pnpm site:rollback`. The earlier code is online again, and today's pages and messages stay. When content is lost, `pnpm site:restore` replaces the pages and messages with those of an earlier version.
- Email and AI values on the hosted site: use the README commands with `--prod`, for example `pbpaste | pnpm exec convex env set EMAIL_SMTP_PASSWORD --prod` or `pbpaste | pnpm exec convex env set RESEND_API_KEY --prod`.
- Your own domain: add it to the project in Vercel. Then repeat steps 8 to 10 with the new address, and run `vercel deploy --prod` again.
- Locked out of the hosted site: run `pnpm owner:recover --prod`. It prints a one-time link to your site address that works once and expires after 15 minutes. See "Owner recovery" in [`docs/starter/operations.md`](operations.md#owner-recovery).
- `pnpm check:preflight` checks the setup on your computer: `.env.local` and the Convex backend it points to, normally your development backend. It does not check the hosted site. It fails when `CONVEX_DEPLOYMENT` in `.env.local` points at production. `STARTER_PREFLIGHT_ALLOW_REMOTE=1` turns that failure off.
- For controlled releases from a Git-connected Vercel project, see "Controlled Vercel Releases" in [`docs/starter/operations.md`](operations.md#controlled-vercel-releases).

## Where each value goes (hosted)

The table lists names only.

| Place             | Values                                                                                                                                                               |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Convex production | `SITE_URL`, `CONTACT_IP_PROOF_SECRET`, `REVALIDATE_SECRET`, `FORMULACMS_OWNER_CLAIM`; optional `EMAIL_SMTP_HOST`, `EMAIL_SMTP_PORT`, `EMAIL_SMTP_USER`, `EMAIL_SMTP_PASSWORD`, `RESEND_API_KEY` and AI keys |
| Vercel production | `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_CONVEX_URL`, `CONTACT_IP_PROOF_SECRET`, `REVALIDATE_SECRET` |

The two secrets must be equal on both sides. Sign-in needs no secret: Convex Auth signs its own tokens in the Convex backend (`convex/auth.ts`).
