import { blockProfileAny, blockProfile, formulacmsBlockTypes, isBlockTypeInstalled } from "@/test-utils/block-profile"
import { spawnSync } from "node:child_process"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { describe, expect, test, vi } from "vitest"
import { INSTALLED_BLOCK_TYPES } from "@/convex/lib/blocks"

// Slowest in 53 full checks on a busy server (2027-01-02): one command 14 s, a test with two commands 20 s. The limits are three times that.
vi.setConfig({ testTimeout: 60_000 })

const ourTypes = INSTALLED_BLOCK_TYPES.filter((type) => formulacmsBlockTypes.includes(type))
const hero = blockProfile(["hero"])
// The command runs in a process of its own, with the Hero of the site. A Hero that the owner changed is not ours to judge.
const ourHero = { ...hero, skip: hero.skip || (isBlockTypeInstalled("hero") && !ourTypes.some((type: string) => type === "hero")) }

function runCli(type: string, mutation?: string, bothLocales = false) {
  const cli = resolve("scripts/verify-block.ts")
  const bootstrap =
    mutation &&
    `
    import { registerHooks } from "node:module";
    const stubs = ${JSON.stringify(
      Object.fromEntries(
        ["image", "link"].map((name) => [
          `next/${name}`,
          pathToFileURL(resolve(`scripts/verify-block-stubs-${name}.mjs`)).href,
        ])
      )
    )};
    registerHooks({ resolve(specifier, context, nextResolve) {
      return stubs[specifier]
        ? { url: stubs[specifier], shortCircuit: true, format: "module" }
        : nextResolve(specifier, context);
    }});
    const { createElement, Fragment } = await import("react");
    const { BLOCK_COMPONENTS } = await import(${JSON.stringify(pathToFileURL(resolve("components/blocks/block-registry.tsx")).href)});
    const original = BLOCK_COMPONENTS[${JSON.stringify(type)}];
    BLOCK_COMPONENTS[${JSON.stringify(type)}] = (block, ctx) => {
      const rendered = original(block, ctx);
      return ${bothLocales ? "true" : 'ctx.locale === "fr"'} ? (${mutation}) : rendered;
    };
    process.argv = [process.execPath, ${JSON.stringify(cli)}, ${JSON.stringify(type)}, "--no-fidelity"];
    await import(${JSON.stringify(pathToFileURL(cli).href)});
  `
  return spawnSync(
    process.execPath,
    [
      "--import",
      "tsx",
      ...(bootstrap
        ? ["--input-type=module", "--eval", bootstrap]
        : [cli, type, "--no-fidelity"]),
    ],
    {
      encoding: "utf8",
      timeout: 45_000,
      maxBuffer: 4 * 1024 * 1024,
      env: { ...process.env, BLOCK_FIDELITY: "off" },
    }
  )
}

describe("RF4d verify-block accessibility consumer", () => {
  test("image stub returns Next responsive props for hero", () => {
    const script = `
      import assert from "node:assert/strict";
      import { getImageProps as stub } from "./scripts/verify-block-stubs-image.mjs";
      import { getImageProps as next } from "next/image.js";
      const input = { src: "/block-samples/hero.webp", alt: "", fill: true, sizes: "(min-width: 1024px) 50vw, 100vw", loading: "eager", fetchPriority: "high" };
      assert.ok(stub(input).props.srcSet);
      assert.deepEqual(stub(input), next(input));
    `
    const result = spawnSync(process.execPath, ["--input-type=module", "--eval", script], { encoding: "utf8" })
    expect(result.status, result.stderr).toBe(0)
  })

  test.skipIf(ourTypes.length === 0).each(ourTypes)(
    "RF4d CLI checks %s in EN and FR", blockProfileAny(ourTypes),
    (type) => {
      const result = runCli(type)
      expect(result.error).toBeUndefined()
      expect(result.status, result.stderr).toBe(0)
      for (const locale of ["en", "fr"]) {
        expect(result.stdout).toContain(
          `${type} accessibility(${locale}): passed`
        )
      }
      expect(result.stderr).toContain("semantic checks only")
    }
  )

  test("refuses duplicate IDs through the block verifier", ourHero, () => {
    const mutation = 'createElement(Fragment, null, rendered, createElement("div", { id: "duplicate" }), createElement("div", { id: "duplicate" }))'
    const result = runCli("hero", mutation)
    expect(result.status, result.stderr).toBe(1)
    expect(result.stderr).toContain("no-dup-id")
  })

  test("accepts responsive image preload links and refuses links without a target", ourHero, () => {
    const preload = 'createElement(Fragment, null, rendered, createElement("link", { rel: "preload", as: "image", imageSrcSet: "/image.webp 1x" }))'
    const valid = runCli("hero", preload)
    expect(valid.status, valid.stderr).toBe(0)
    const missing = 'createElement(Fragment, null, rendered, createElement("link", { rel: "stylesheet" }))'
    const invalid = runCli("hero", missing)
    expect(invalid.status, invalid.stderr).toBe(1)
    expect(invalid.stderr).toContain("element-required-attributes")
    expect(invalid.stderr).toContain("imagesrcset")
  })

  test("refuses a stylesheet imagesrcset without href", ourHero, () => {
    const stylesheet = 'createElement(Fragment, null, rendered, createElement("link", { rel: "stylesheet", imageSrcSet: "/a.webp 1x" }))'
    const invalid = runCli("hero", stylesheet)
    expect(invalid.status, invalid.stderr).toBe(1)
    expect(invalid.stderr).toContain("element-required-attributes")
  })

  test("refuses a preload imagesrcset without as or href", ourHero, () => {
    const preload = 'createElement(Fragment, null, rendered, createElement("link", { rel: "preload", imageSrcSet: "/a.webp 1x" }))'
    const result = runCli("hero", preload)
    expect(result.status, result.stderr).toBe(1)
    expect(result.stderr).toContain("element-required-attributes")
  })

  test("refuses a script preload imagesrcset without href", ourHero, () => {
    const preload = 'createElement(Fragment, null, rendered, createElement("link", { rel: "preload", as: "script", imageSrcSet: "/a.webp 1x" }))'
    const result = runCli("hero", preload)
    expect(result.status, result.stderr).toBe(1)
    expect(result.stderr).toContain("element-required-attributes")
  })

  test("refuses a javascript form action", ourHero, () => {
    const mutation = 'createElement(Fragment, null, rendered, createElement("form", { action: "javascript:alert(1)" }))'
    const result = runCli("hero", mutation)
    expect(result.status, result.stderr).toBe(1)
    expect(result.stderr).toContain("attribute-allowed-values")
  })

  test("refuses an axe incomplete requiring manual review", ourHero, () => {
    const mutation = 'createElement(Fragment, null, rendered, createElement("div", { "aria-hidden": "true" }, createElement("button", null, "Focus")))'
    const result = runCli("hero", mutation)
    expect(result.status, result.stderr).toBe(1)
    expect(result.stderr).toMatch(/axe aria-hidden-focus could not decide/)
  })

  test.each([
    [
      "heading in button",
      'createElement(Fragment, null, rendered, createElement("button", null, createElement("h2", null, "Action")))',
      "heading inside button or link",
    ],
    [
      "heading in link",
      'createElement(Fragment, null, rendered, createElement("a", { href: "#target" }, createElement("h2", null, "Link")))',
      "heading inside button or link",
    ],
    [
      "unnamed action",
      'createElement(Fragment, null, rendered, createElement("button"))',
      "axe button-name",
    ],
  ])("RF4d CLI refuses French-only %s", ourHero, (_label, mutation, diagnostic) => {
    const result = runCli("hero", mutation)
    expect(result.error).toBeUndefined()
    expect(result.status, result.stderr).toBe(1)
    expect(result.stderr).toContain("accessibility(fr)")
    expect(result.stderr).toContain(diagnostic)
  })
  // The site owner chooses the levels: a second H1 or a skipped level is no finding.
  test("accepts any heading levels", ourHero, () => {
    const result = runCli("hero", 'createElement(Fragment, null, rendered, createElement("h1", null, "Extra"), createElement("h4", null, "Skipped"))', true)
    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout + result.stderr).not.toMatch(/heading/i)
  })
})
