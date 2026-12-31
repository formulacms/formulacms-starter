// The checks that draw blocks in Node (`pnpm build`, verify-block) load the client parts of the site owner.
import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { expect, onTestFinished, test } from "vitest"

function draw(part: string) {
  const root = mkdtempSync(join(tmpdir(), "block-stubs-"))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  // As leaflet and swiper ship their CSS: a file, and a name in `exports` that has no `.css`.
  mkdirSync(join(root, "node_modules/some-map"), { recursive: true })
  writeFileSync(join(root, "node_modules/some-map/package.json"), JSON.stringify({ name: "some-map", exports: { "./css": "./map.css", "./dist/map.css": "./map.css" } }))
  writeFileSync(join(root, "node_modules/some-map/map.css"), ".map { height: 10rem }")
  writeFileSync(join(root, "package.json"), JSON.stringify({ type: "module" }))
  writeFileSync(join(root, "cards.module.css"), ".row { display: grid }")
  writeFileSync(join(root, "part.mjs"), part)
  const url = (path: string) => JSON.stringify(pathToFileURL(path).href)
  const { stdout, stderr } = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "--eval", `
    const { registerBlockStubs } = await import(${url(resolve("scripts/verify-block-stubs.ts"))});
    registerBlockStubs();
    const { html } = await import(${url(join(root, "part.mjs"))});
    console.log(html);
  `], { encoding: "utf8", timeout: 20_000 })
  return stdout.trim() || stderr
}

test("a part may import the CSS of a package and a CSS module of its own", () => {
  expect(draw(`import "some-map/dist/map.css"
import "some-map/css"
import styles from "./cards.module.css"
export const html = "drawn " + typeof styles.row`)).toBe("drawn undefined")
})

test("a CSS file that does not exist is still an error", () => {
  expect(draw('import "./missing.css"\nexport const html = "drawn"')).toContain("missing.css")
})
