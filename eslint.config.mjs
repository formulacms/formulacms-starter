import { readFileSync } from "node:fs"
import { defineConfig, globalIgnores } from "eslint/config"
import nextVitals from "eslint-config-next/core-web-vitals"
import nextTs from "eslint-config-next/typescript"
import jsxA11y from "eslint-plugin-jsx-a11y"
import tseslint from "typescript-eslint"
import convexPlugin from "@convex-dev/eslint-plugin"

// The one list of formulacms modules that files under site/ may import. The
// site check (lib/site/site-check.ts) reads the same JSON file through
// lib/site/import-allowlist.ts. This config cannot import TypeScript, so the
// data lives in JSON. ESLint checks only `@/` imports; the build check is the
// full check (relative paths, packages, computed names, look fields).
const siteImportList = JSON.parse(
  readFileSync(new URL("./lib/site/import-allowlist.json", import.meta.url), "utf8")
)
const allowedSiteModules = siteImportList.modules.map((entry) => entry.path)
// Test files in site/ (their names are in the same JSON file) are outside the
// list. A file that is not a test file may not import one, so that a test file
// is no way around the list.
const siteTestFilePatterns = siteImportList.testFiles
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
// Flags `@/...` unless it names site/ or a listed module (with the optional
// `/index` and script extension that findAllowedMotherModule also accepts). A
// path with a `.` or `..` part is left to the build check.
const SITE_IMPORT_OUTSIDE_LIST = `^(?!.*/\\.{1,2}(?:/|$))@/(?!(?:site(?:/.*)?|(?:${allowedSiteModules
  .map(escapeRegex)
  .join("|")})(?:/index)?(?:\\.(?:d\\.ts|[cm]?[jt]s|[jt]sx))?)$)`
// Flags an import of a test file, with or without its extension, by `@/site/...` or a relative path.
const SITE_IMPORT_OF_TEST_FILE = `^(?:@/site/|\\.{1,2}/)(?:.*/)?(?:${[
  ...new Set(
    siteTestFilePatterns.map((pattern) =>
      pattern
        .replace(/\.(?:d\.ts|[cm]?[jt]s|[jt]sx)$/, "")
        .split("*")
        .map(escapeRegex)
        .join("[^/]*")
    )
  ),
].join("|")})(?:\\.(?:d\\.ts|[cm]?[jt]s|[jt]sx))?$`

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Convex rules with type information (https://docs.convex.dev/linting/eslint),
  // scoped to the root convex/ folder. A finding you keep on purpose gets an
  // inline `// eslint-disable-next-line <rule> -- <reason>` on that line.
  {
    files: ["convex/**/*.ts"],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        // One set of types for all of convex/. With projectService, a site loads its
        // types a second time for the test files, and 2 GB of memory is not enough.
        project: "./tsconfig.lint.json",
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  ...convexPlugin.configs.recommended.map((config) => ({
    ...config,
    files: ["convex/**/*.ts"],
  })),
  {
    // eslint-config-next already registers the jsx-a11y plugin instance
    // (via core-web-vitals) for all js/jsx/ts/tsx files, so re-declaring
    // `plugins` here (a different plugin object reference) would throw
    // "Cannot redefine plugin". Reuse that registration and only add the
    // plugin's recommended rule set, scoped to JSX/TSX files.
    files: ["**/*.{jsx,tsx}"],
    rules: jsxA11y.flatConfigs.recommended.rules,
  },
  {
    files: ["components/blocks/*.tsx", "components/blocks/presentations/*.tsx", "site/blocks/*/renderer.tsx"],
    ignores: [
      "**/*.test.tsx",
      "**/render-helpers.tsx",
      "**/rich-text-content.tsx",
      "**/contact-form-client.tsx",
      "**/block-list.tsx",
      "**/block-registry.tsx",
      "**/fallback-block.tsx",
      "**/heading-slot.tsx",
    ],
    rules: {
      "react/jsx-props-no-spreading": [
        "error",
        {
          html: "enforce",
          custom: "enforce",
          explicitSpread: "enforce",
        },
      ],
    },
  },
  {
    files: [
      "app/**/*.{ts,tsx}",
      "components/**/*.{ts,tsx}",
      "lib/**/*.{ts,tsx}",
    ],
    ignores: ["lib/toast.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "sonner",
              importNames: ["toast"],
              message: "Use @/lib/toast for accessible toast lifetimes.",
            },
          ],
        },
      ],
    },
  },
  {
    // Files under site/ may import only the formulacms modules on the list
    // (ownership boundary design, section 6; lib/site/import-allowlist.json).
    files: ["site/**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}"],
    ignores: siteTestFilePatterns.map((pattern) => `site/**/${pattern}`),
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex: SITE_IMPORT_OUTSIDE_LIST,
              message:
                "This formulacms module is not on the list that files under site/ may use. Copy what you need into site/, or use an npm package. The list is lib/site/import-allowlist.json.",
            },
            {
              regex: SITE_IMPORT_OF_TEST_FILE,
              message:
                "This import names a test file. A test file is not part of your site, so a file that formulacms builds cannot use it. Move what you need into a file that is not a test file, and import that file instead.",
            },
          ],
        },
      ],
    },
  },
  {
    // To migrate later.
    files: [
      "components/admin/ai-settings-screen.tsx",
      "components/admin/block-builder.tsx",
      "components/admin/general-settings.test.tsx",
      "components/admin/general-settings.tsx",
      "components/admin/media-library.tsx",
      "components/admin/new-page-form.tsx",
      "components/admin/page-editor-default-language-slug.test.tsx",
      "components/admin/page-editor-empty-title.test.tsx",
      "components/admin/page-editor-history-slot.test.tsx",
      "components/admin/page-editor-target-draft.test.tsx",
      "components/admin/page-editor-unpublish-confirm.test.tsx",
      "components/admin/page-editor.tsx",
      "components/admin/page-editor/hooks/use-page-save.test.tsx",
      "components/admin/page-editor/hooks/use-page-save.ts",
      "components/admin/page-editor/lib/host-await-lifetime.test.tsx",
      "components/admin/page-editor/lib/host-await-lifetime.types.test.tsx",
      "components/admin/rich-text-editor.test.tsx",
      "components/admin/rich-text-editor.tsx",
      "lib/blocks/authoring/verify.test.ts",
    ],
    rules: { "no-restricted-imports": "off" },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    "app/(sim)/block-sim/from-code/preview.jsx",
    ".formulacms/local/**",
    // The build that `pnpm site:prod` leaves on this computer.
    ".vercel/**",
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "convex/_generated/**",
    ".reference/**",
    "scripts/starter/overlay/**",
    // Local agent evidence (git-excluded via .git/info/exclude; never tracked).
    ".handoffs/**",
    // Parked example blocks (A2): kept for restore, never linted.
    "parked/**",
    // The fixture checkouts are inert *source under test*, not
    // repository source: the legacy and mixed ones deliberately contain the
    // styling systems this repository forbids.
    "lib/design-system/__fixtures__/**",
  ]),
])

export default eslintConfig
