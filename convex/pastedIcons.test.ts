/// <reference types="vite/client" />
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { convexTest } from "../convexTestWithExplicitAdmin"
import { api } from "./_generated/api"
import schema from "./schema"

const modules = import.meta.glob("./**/*.ts")
beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

const OWNER = { subject: "pasted-icon-owner", tokenIdentifier: "pasted-icon-owner" }
const drawing = (shape: string, paint = "currentColor") =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" fill="${paint}">${shape}</svg>`
const cap = drawing('<path d="M12 2 3 9l9 7z"/>'), logo = drawing('<circle cx="12" cy="12" r="9"/>', "#0af")

async function site() {
  const t = convexTest({ schema, modules, ownerIdentity: OWNER })
  const owner = t.withIdentity(OWNER)
  return { t, owner,
    save: (files: string[]) => owner.action(api.cms.media.savePastedIcons, { files }),
    rows: () => t.run((ctx) => ctx.db.query("media").collect()),
    files: () => t.run(async (ctx) => (await ctx.db.system.query("_storage").collect()).length) }
}

test("a block added twice, and two cards with the same drawing, use one file in My icons", async () => {
  const { save, rows, files } = await site()
  const first = await save([cap, logo])
  expect(await save([logo, cap, cap])).toEqual([first[1], first[0], first[0]])
  expect(await files()).toBe(2)
  const kept = await rows()
  expect(kept).toHaveLength(2)
  for (const row of kept) expect(row).toMatchObject({ kind: "icon", mimeType: "image/svg+xml", width: 24, height: 24, filename: expect.stringMatching(/^Pasted icon [0-9a-f]{8}\.svg$/) })
  // Only the one that has the colour of the text says so.
  expect(first.map(({ textColour }) => textColour)).toEqual([true, undefined])
  expect(kept.find((row) => row.storageId === first[0]!.storageId)).toMatchObject({ textColour: true })
})

test("a drawing whose file is in the trash gets a new file", async () => {
  const { owner, save, rows } = await site()
  const [first] = await save([cap])
  await owner.mutation(api.cms.media.softDelete, { id: (await rows())[0]!._id })
  const [second] = await save([cap])
  expect(second!.storageId).not.toBe(first!.storageId)
  expect((await rows()).filter((row) => row.deletedAt === undefined).map(({ storageId }) => storageId)).toEqual([second!.storageId])
})

test("a file that could run code is refused, and nothing is stored; so is a visitor", async () => {
  const { t, save, rows, files } = await site()
  for (const file of [drawing("<script>alert(1)</script>"), drawing('<path d="M0 0h9" onload="alert(1)"/>'), drawing('<use href="https://other.example/i.svg#a"/>'),
    drawing("<foreignObject><p>Hi</p></foreignObject>"), drawing('<path d="M0 0h9" style="fill:url(https://other.example/a)"/>'), drawing('<path d="M0 0h9" fill="url(#a)"/>')])
    await expect(save([file]), file).rejects.toThrow("not the drawing of an icon")
  await expect(t.action(api.cms.media.savePastedIcons, { files: [cap] })).rejects.toThrow()
  expect([await rows(), await files()]).toEqual([[], 0])
})

test("when one icon of a block cannot be saved, nothing is still on its way, and no file is without its row in My icons", async () => {
  const { t, save } = await site()
  const icons = Array.from({ length: 6 }, (_, n) => drawing(`<path d="M${n} 2h9v9z"/>`))
  const digest = crypto.subtle.digest.bind(crypto.subtle)
  let endSlow = () => {}
  const slow = new Promise<void>((resolve) => { endSlow = resolve })
  // The third fails, and the fourth is slow. A server ends what still runs when the answer is given.
  const broken = vi.spyOn(crypto.subtle, "digest").mockImplementation(async (name, data) => {
    const text = new TextDecoder().decode(data as ArrayBuffer)
    if (text === icons[2]) throw new Error("storage is away")
    if (text === icons[3]) await slow
    return digest(name, data)
  })
  const stored = () => t.run(async (ctx) => [(await ctx.db.system.query("_storage").collect()).map(({ _id }) => _id), (await ctx.db.query("media").collect()).map(({ storageId }) => storageId)])
  try {
    await expect(save(icons)).rejects.toThrow("storage is away")
    const [files, rows] = await stored()
    expect(files).toEqual(rows)
    endSlow()
    vi.useRealTimers()
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(await stored()).toEqual([files, rows])
  } finally {
    broken.mockRestore()
  }
  // The next try is whole, and uses what is there.
  expect(new Set((await save(icons)).map(({ storageId }) => storageId)).size).toBe(6)
  expect((await stored()).map(({ length }) => length)).toEqual([6, 6])
})
