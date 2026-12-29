# Starter E2E Gate

Phase 14's browser gate is intentionally split by deployment state:

- Existing app whose backend records completed setup:
  `PUBLIC_BASE_URL=http://localhost:3001 pnpm check:e2e`
- Fresh setup: `STARTER_E2E_ONBOARDING=single PUBLIC_BASE_URL=http://localhost:3001 pnpm check:e2e`

The onboarding mode requires a disposable fresh deployment where `/setup`
renders the wizard; it creates the owner account, finishes setup in one step
with one site language, and then confirms `/` shows the not-found page, because
setup publishes nothing. It then publishes the draft home from the page editor
and confirms `/` no longer shows the not-found page. Then it signs in as the owner by
username. Both modes check that sign-in refuses an unknown username with the
neutral message (`scripts/verify-starter-e2e.ts`). The default mode skips the
setup workflow so that check can run against an app whose backend already
records completed setup, without resetting data. Browser verification
never supplies an onboarding cookie or other client-side bypass; a redirect to
`/setup` fails with an explicit completed-setup precondition.

Run these static gates normally:

```bash
pnpm typecheck
pnpm lint
pnpm test:run
pnpm blocks:sync --check
pnpm check:tokens
```

For browser gates, keep Convex alive while serving the production Next build:

```bash
pnpm exec playwright install chromium
pnpm exec convex dev --tail-logs disable --start "pnpm exec next start -p 3001"
```

Install Chromium once for the pinned Playwright version before browser checks.
`pnpm check:preflight` stops first with this same command when the managed
executable is missing.

Then run, in another terminal:

```bash
pnpm check:public
PUBLIC_BASE_URL=http://localhost:3001 pnpm check:e2e
```

CI runs the extraction gate against a disposable local Convex deployment:

- `pnpm blocks:sync --check` checks that the generated block files match the block list.
- `pnpm check:public` checks the Next image configuration.
- `STARTER_E2E_ONBOARDING=single pnpm check:e2e` runs against a
  production-local Next server and a fresh local Convex process. It completes
  setup through the wizard, confirms `/` shows the not-found page until something
  is published, publishes the draft home, signs in as the owner, and checks the refused
  sign-in.

When verifying a production build against local Convex storage URLs, build with
`FORMULACMS_ALLOW_LOCAL_IMAGE_IPS=1`. That opt-in is only for private local
verification; leave it unset for public production deployments.

## Writing tests
Wait for the result the test checks (an auto-waiting assertion such as toHaveURL, toBeVisible, toHaveAttribute, or expect.poll) under one bounded deadline; never wait a fixed time for something to happen. A fixed pause is allowed only when the pause itself is the input under test (click spacing, typing gaps).
