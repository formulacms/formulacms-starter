import { expect, test } from "vitest"
import { readAiAnswer, readPromptAnswer } from "./read-answer"

const json = '{ "fields": { "hours": { "kind": "text" } }, "sample": { "hours": "Open daily" }, "lost": [] }'
const jsx = '<section className="p-4"></section>'
const block = (name: string, text: string) => `\`\`\`${name}\n${text}\n\`\`\``
const faults = (text: string) => {
  const read = readAiAnswer(text)
  return read.ok ? [] : read.faults.map(({ line }) => line)
}

test("reads one json block and then one jsx block, also with words around them", () => {
  for (const [before, between, after] of [["", "", ""], ["Here is the block:", "And its code:", "The picture is empty."]]) expect(readAiAnswer(`${before}\n${block("json", json)}\n${between}\n${block("jsx", jsx)}\n${after}`)).toEqual({ ok: true, answer: {
    fields: { hours: { kind: "text" } }, sample: { hours: "Open daily" }, body: jsx } })
})

test.each([
  ["a missing block", block("json", json), "the blocks: json"],
  ["no block", "I cannot do this.", "no block"],
  ["one block with both names", block("json,jsx", jsx), "the blocks: json,jsx"],
  ["two jsx blocks", `${block("json", json)}\n${block("jsx", jsx)}\n${block("jsx", jsx)}`, "the blocks: json, jsx, jsx"],
  ["the blocks in the other order", `${block("jsx", jsx)}\n${block("json", json)}`, "the blocks: jsx, json"],
  ["a block without an end", `${block("json", json)}\n\`\`\`jsx\n${jsx}`, "the blocks: json, jsx; the last block has no end"],
])("%s is one fault", (_name, text, found) => {
  expect(faults(text)).toEqual([`answer | the answer | one json block, then one jsx block | ${found}`])
})

test("the same fault in two answers is known, and another one at the same place is not", () => {
  const same = (definition: string, code = jsx) => {
    const read = readAiAnswer(`${block("json", definition)}\n${block("jsx", code)}`)
    return read.ok ? [] : read.faults.map(({ same }) => same)
  }
  // A comma that is missing after one value, again further on, and then after another value.
  const comma = same('{ "fields": { "hours": 1 "price": 2 } }')
  expect(comma).toHaveLength(1)
  expect(same('{ "lost": [],\n "fields": { "hours": 1 "price": 2 } }')).toEqual(comma)
  expect(same('{ "fields": { "hours": 1, "price": 2 "place": 3 } }')).not.toEqual(comma)
  // A tag without its end, again with another class before it, then another tag, and then another fault.
  const open = same(json, '<section className="p-4"><div><p>Open daily</div></section>')
  expect(open).toHaveLength(1)
  expect(same(json, '<section className="p-4 text-sm"><div><p>Open daily</div></section>')).toEqual(open)
  expect(same(json, '<section className="p-4"><div><p>Open daily</p></section>')).not.toEqual(open)
  expect(same(json, '<section className="p-4"><div><p id=>Open daily</p></div></section>')).not.toEqual(open)
  expect(same(json, "")).not.toEqual(open)
})

test("a definition that is no json and code that cannot be read are both named", () => {
  expect(faults(`${block("json", "{ fields: 1 }")}\n${block("jsx", "<section><p>Open | daily</section>")}`)).toEqual([
    expect.stringMatching(/^answer \| the json block \| json that can be read \| .*JSON/),
    expect.stringMatching(/^answer \| the jsx block: p>Open ¦ daily<\/section> \| jsx that can be read \| .*closing tag/)])
  expect(faults(`${block("json", '{ "fields": [] }')}\n${block("jsx", jsx)}`)).toEqual([expect.stringMatching(/^answer \| the json block \| an object /)])
})

test("the answer to a description has what the picker shows, without an icon or a group that does not exist", () => {
  const read = (more: object) => {
    const result = readPromptAnswer(`${block("json", JSON.stringify({ ...JSON.parse(json), ...more }))}\n${block("jsx", jsx)}`)
    return "answer" in result ? result.answer : result
  }
  const known = { label: "Hours", description: "When we are open.", icon: "Clock", group: "features" }
  expect(read(known)).toMatchObject(known)
  expect(read({ label: "Hours", description: " ", icon: "clock-face", group: "opening" })).toEqual(
    { label: "Hours", fields: { hours: { kind: "text" } }, sample: { hours: "Open daily" }, body: jsx })
})

// Real case: a countdown is drawn, and its script is missing. AI also writes "false" or "yes" where the text asks for true or nothing.
test("an answer to a description says that a script is missing with true or not at all, and a paste does not know it", () => {
  const said = (value?: unknown, code = jsx) => `${block("json", JSON.stringify({ ...JSON.parse(json), designOnly: value }))}\n${block("jsx", code)}`
  expect(readPromptAnswer(said(true))).toEqual({ ...readAiAnswer(said()), designOnly: true })
  expect(readPromptAnswer(said())).not.toHaveProperty("designOnly")
  for (const value of [false, "true", null]) {
    expect(readPromptAnswer(said(value))).toEqual({ ok: false, faults: [expect.objectContaining({ line: `answer | "designOnly" | true, or left out | ${JSON.stringify(value)}` })] })
    expect(readAiAnswer(said(value))).toEqual(readAiAnswer(said()))
  }
  // Its repair needs to know it.
  expect(readPromptAnswer(said(true, ""))).toMatchObject({ ok: false, faults: [{}], designOnly: true })
})

test("a refusal counts alone and with a code of our list, in a json block or bare", () => {
  for (const text of [block("json", '{ "refused": "form" }'), '{ "refused": "form" }\n']) expect(readPromptAnswer(text)).toEqual({ ok: false, refused: "form" })
  for (const code of ['"toString"', "true", '"videoMap"', '"latestArticles"', '"needsScript"']) expect(readPromptAnswer(block("json", `{ "refused": ${code} }`)))
    .toMatchObject({ ok: false, faults: [{ line: expect.stringContaining(code) }] })
  expect(readPromptAnswer(`${block("json", '{ "refused": "form" }')}\n${block("jsx", jsx)}`)).toMatchObject({ ok: false, faults: [{}] })
})
