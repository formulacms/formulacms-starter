import { defineConfig } from "vitest/config"
import { relative } from "node:path"
import { fileURLToPath } from "node:url"
import wasmModule from "vite-plugin-wasm-module"
import { BaseSequencer, type TestSpecification } from "vitest/node"

// Mirror the `@/*` -> project-root path alias from tsconfig so tests can import
// shared modules the same way app code does. Vitest projects each carry their
// own resolve config, so the alias is declared per project rather than at root.
const alias = {
  "@": fileURLToPath(new URL(".", import.meta.url)),
  "server-only": fileURLToPath(
    new URL("./vitest.server-only.ts", import.meta.url)
  ),
}

// Establish an offline revalidation baseline before application modules load,
// regardless of the environment inherited from the invoking shell or CI.
// Convex Auth reads CONVEX_CLOUD_URL when it mints and checks tokens; this is
// the default origin convex-test signs tokens for.
const revalidationEnv = {
  REVALIDATE_SECRET: "",
  SITE_URL: "",
  CONVEX_CLOUD_URL: "https://some-deployment.convex.cloud",
}

// The two longest test files of the last run start first, all others in
// Vitest's own order. Vitest orders by project name before time, so the longest
// file of the last project starts late and one worker ends alone. Only two: with
// all long files at the start, tests ran into their time limits. Without an
// earlier run the order is Vitest's own.
class TwoLongestFirst extends BaseSequencer {
  async sort(files: TestSpecification[]) {
    const time = ({ project, moduleId }: TestSpecification) =>
      this.ctx.cache.getFileTestResults(
        `${project.name}:${relative(this.ctx.config.root, moduleId)}`
      )?.duration ?? 0
    const first = files
      .filter((file) => time(file) > 0)
      .sort((a, b) => time(b) - time(a))
      .slice(0, 2)
    return [
      ...first,
      ...(await super.sort(files.filter((file) => !first.includes(file)))),
    ]
  }
}

export default defineConfig({
  test: {
    sequence: { sequencer: TwoLongestFirst },
    globalSetup: ["./scripts/test-support/temp-root.global-setup.ts"],
    // `environmentMatchGlobs` was removed in Vitest 4; the supported way to run
    // different files under different environments is `projects`. We split by
    // file extension: `.test.ts` (pure logic + Convex) stays on edge-runtime,
    // `.test.tsx` (React component tests) runs under jsdom with jest-dom.
    projects: [
      {
        plugins: [wasmModule()],
        resolve: { alias },
        test: {
          env: revalidationEnv,
          name: "edge",
          environment: "edge-runtime",
          // next-intl's middleware imports `next/server` without an extension,
          // which Node's ESM resolver rejects; Vite resolves it when inlined.
          // convex-test loads function modules dynamically; the Convex Auth
          // password hash is a .wasm import that `wasmModule` loads as a
          // WebAssembly.Module, as the Convex bundler does.
          server: {
            deps: {
              inline: ["next-intl", "convex-test", "password-hash-wasm"],
            },
          },
          include: ["**/*.test.ts"],
          setupFiles: ["./vitest.setup.site.ts"],
          exclude: [
            "**/node_modules/**",
            "**/.reference/**",
            "**/.kilo/**",
            "**/.handoffs/**",
            "**/.formulacms/local/**",
            "**/parked/**",
            "**/*.node.test.ts",
            "**/*.test.tsx",
          ],
          testTimeout: 60_000,
        },
      },
      {
        plugins: [wasmModule()],
        resolve: { alias },
        test: {
          env: revalidationEnv,
          name: "node",
          environment: "node",
          include: ["**/*.node.test.ts"],
          setupFiles: ["./vitest.setup.next-font.ts", "./vitest.setup.site.ts"],
          exclude: ["**/node_modules/**", "**/.reference/**", "**/.kilo/**", "**/.handoffs/**", "**/.formulacms/local/**", "**/parked/**"],
          testTimeout: 20_000,
        },
      },
      {
        resolve: { alias },
        test: {
          env: revalidationEnv,
          name: "dom",
          environment: "jsdom",
          include: ["**/*.test.tsx"],
          exclude: ["**/node_modules/**", "**/.reference/**", "**/.kilo/**", "**/.handoffs/**", "**/.formulacms/local/**", "**/parked/**"],
          setupFiles: ["./vitest.setup.dom.ts", "./vitest.setup.next-font.ts", "./vitest.setup.site.ts"],
          testTimeout: 20_000,
        },
      },
    ],
  },
})
