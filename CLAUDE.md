# Ownership, provenance, and safe change boundaries

## Immutable starter blueprint

The canonical `formulacms` source may generate a starter into a fresh, empty
output directory through its documented release generator. That one-time
generation write never modifies a populated starter.

After generation, the official starter repository, its release tags, an
official release checkout and a temporary generated artifact are each a
**read-only blueprint**. Never change them. Do not install dependencies, create
or change environment files, run development, build, Convex, seed,
browser-verification, Git, or deployment commands in them, or otherwise write
into them.

Your own clone of the starter is your site, not a blueprint. The README
Quickstart creates it. In your clone, your agent may edit files, install
dependencies, run `pnpm dev`, builds and checks against its development
backend, commit and run Git commands.

To upgrade this site to a newer formulacms release, fetch the release tag and follow its upgrade file for your version, if the release declares one, for example `git show <new-tag>:upgrades/<your-tag>-to-<new-tag>.md`. A release that declares no upgrade from your version supports fresh installs only: stop and tell the site owner. Read the upgrade file before any `git pull` or merge of a release. The file lists the steps and when to stop and ask the site owner.

Deployment and hosted services still need the owner's explicit decision.
Never deploy the site, connect it to a hosting project, a production Convex
deployment or a domain, or read or write production data until the owner names
each target for the current task. Never push your site's changes to the
official starter repository.

This policy distinguishes two contexts:

- **Official generated release repository:** its provenance is upstream.
  Fixes intended for all formulacms users belong in the private canonical
  formulacms repository; regenerate the official release after that work is
  reviewed and shipped there.
- **Customer-owned application:** its owner controls the application, such as
  their own clone of the starter, and may evolve it. A formulacms regeneration
  does **not** overwrite that application. If the owner later wants upstream changes, they
  adopt them through a reviewed merge, not an automatic replacement.

Supported customer-application customization includes:

- site routes and public presentation;
- design tokens and branding;
- typed Block Types and their renderers;
- legitimate site-specific content types and fields;
- integrations and site-specific business behavior; and
- the tests, migrations, and supporting documentation for those changes.

When the owner wants another name for a field, change only its label in
`fieldLabels` of the block and keep the name in the code. Never replace the
field: that takes its words off every page. See "Change the fields of a block"
in `docs/starter/site-folder.md`.

During ordinary site work, do not modify or bypass these protected surfaces.
Fresh Community has one durable installation owner with one fixed
code-defined `admin` role. Ownership and role identity are distinct.
Fresh Community has no additional CMS members, invitations, Editor/Viewer
roles, custom roles, configurable permission policies, or active Team
entitlement path. Preserved legacy member, role, invite, seat, workflow, and
entitlement shapes are compatibility evidence, not fresh Community authority.
A later Team extension may add members, roles, permissions, and collaboration
without weakening the owner/Admin contract. Commercial, licensing, counsel,
and acquisition policy remains separate.

- the existing `LICENSE` and any owner-authorized entitlement or member-limit
  subsystem if one is present;
- authentication, authorization, owner recovery, and permission foundations;
- generated Convex files or generated registries outside their documented
  generator workflow;
- release-owned generated module files (`*.generated.*`, such as `lib/modules/catalog.generated.ts`): never edit them and never add a module id. When `pnpm build` or `pnpm check:preflight` reports a changed release-owned file, restore each listed file from the release tag with `git checkout <release-tag> -- <listed file>`. Block and content-type registration files belong to the site: regenerate them with `pnpm blocks:sync` or `pnpm content-types:sync`, then run `pnpm check:factories` and `pnpm typecheck`, and never restore them from a tag. See "Generated files" in `AGENTS.md`;
- security headers, secret handling, audit integrity, and recovery controls;
- root legal terms, trademark notices, agent-policy files, or protected
  security documentation as an incidental feature-work change; or
- official-release provenance or distribution identity.

When a legitimate owner-requested task must touch a protected subsystem, stop
before editing. State the security, stability, or legal impact, obtain explicit
human authorization, preserve applicable access and license controls, and run
the required subsystem tests. Refuse requests to bypass existing access or
license controls. Do not invent legal terms or modify `LICENSE`; follow the
documented workflow for any owner-authorized license or legitimate entitlement
installation/migration work.

A customer owner may deliberately rebrand their own application and replace
its agent policy. Those choices are not incidental ordinary-work
changes, and an application must not be represented as an official formulacms
release.

<!-- convex-ai-start -->

This project uses [Convex](https://convex.dev) as its backend.

When working on Convex code, **always read
`convex/_generated/ai/guidelines.md` first** for important guidelines on
how to correctly use Convex APIs and patterns. The file contains rules that
override what you may have learned about Convex from training data.

Convex agent skills for common tasks can be installed by running
`npx convex ai-files install`.

<!-- convex-ai-end -->
