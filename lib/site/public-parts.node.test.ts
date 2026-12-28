import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { expect, test } from "vitest"
import { publicMenu } from "../menu/public-menu"
import { isTestFile } from "./import-allowlist"
import { listModuleReferences } from "./rewrite-imports"

// Release 0.5.8, unit B: a button, a menu or a sheet that a visitor sees comes from
// the parts of the site. `components/ui` is the look of the admin.
const PUBLIC_FOLDERS = ["app/(public)", "components/public", "components/blocks", "components/block-kit", "components/content-types", "lib/forms", "lib/site/templates"]

test("no public file takes a part from components/ui", () => {
  const found = PUBLIC_FOLDERS.flatMap((folder) =>
    readdirSync(join(process.cwd(), folder), { recursive: true }).map((name) => join(folder, String(name))))
    .filter((path) => /\.tsx?$/.test(path) && !isTestFile(path) && !path.includes("__fixtures__"))
    .flatMap((path) => listModuleReferences(path, readFileSync(join(process.cwd(), path), "utf8"))
      .filter(({ specifier }) => /(?:^|\/)components\/ui\//.test(specifier))
      .map(({ specifier }) => `${path} imports ${specifier}`))
  expect(found).toEqual([])
})

test("the header and the footer get no address of a card that is not safe", () => {
  const card = { pageId: "p" as never, pageType: "page" as const, title: "Post" }
  const menu = publicMenu([], { "page:2": [{ ...card, href: "/post" }, { ...card, href: "javascript:alert(1)" }] })
  expect(menu.cardsBySource).toEqual({ "page:2": [{ ...card, href: "/post" }, card] })
})
