import { describe, expect, test } from "vitest"
import { readFileSync } from "node:fs"
import { tweakTargetsForSource } from "./tweak-target"
import { gapAxesForElement } from "./gap-layout"

const file = "components/blocks/example.tsx"
function fixture(source: string, container: string, boxes: number[][], display = "flex", mixed = false) {
  const targets = tweakTargetsForSource(source, file)
  const target = targets.find(t => t.tag === container || t.sourceClassTokens.includes(container))!
  const el = document.createElement("div");el.style.display = display
  for (const [i, box] of boxes.entries()) {
    const child = document.createElement("div")
    const repeat = targets.find(t => t.templateWide)
    child.dataset.tweakLoc = mixed && i === boxes.length - 1 ? target.loc : repeat?.loc ?? "fixed"
    child.getBoundingClientRect = () => ({ left:box[0],top:box[1],right:box[0]+box[2],bottom:box[1]+box[3],width:box[2],height:box[3],x:box[0],y:box[1],toJSON:()=>({}) })
    el.append(child)
  }
  document.body.append(el)
  try { return gapAxesForElement(el,target,(loc:string)=>targets.find(t=>t.loc===loc)) } finally { el.remove() }
}
const row = [[0,0,100,40],[112,0,100,40]]
const stack = [[0,0,100,40],[0,52,100,40]]
const wrapped = [...row,[0,52,100,40]]
const buttons = 'import { Buttons } from "@/components/block-kit";export function Example(){return <Buttons fields={fields} fieldPath="items" ctx={ctx} />}'
const loop = 'export function Example(){return <ul className="grid">{items.map(item=><li className="p-2">{item.label}</li>)}</ul>}'
describe("fixed Gap list and measured axes", () => {
  test.each([[row,["gap-x"]],[stack,["gap-y"]],[wrapped,["gap-x","gap-y"]]])("Buttons follows child boxes %j",(boxes,want)=>expect(fixture(buttons,"Buttons",boxes as number[][])).toEqual(want))
  test("every child must come from a loop",()=>{
    expect(fixture(loop,"ul",row,"grid")).toEqual(["gap-x"])
    expect(fixture(loop,"ul",row,"grid",true)).toEqual([])
  })
  test.each(["flex flex-col","grid","inline-flex gap-2"])("fixed text column/pill %s has no Gap",classes=>expect(fixture(`export function Example(){return <div className="${classes}"><p>A</p><p>B</p></div>}`,"div",row,classes.includes("grid")?"grid":"flex")).toEqual([]))
  test.each(["grid grid-cols-1 sm:grid-cols-2", "flex flex-col lg:flex-row"])("declared columns %s qualify",classes=>expect(fixture(`export function Example(){return <div className="${classes}"><p>A</p><p>B</p></div>}`,"div",stack,classes.startsWith("grid")?"grid":"flex")).toEqual(["gap-y"]))
  test("one child and non-layout hosts have no Gap",()=>{
    expect(fixture(buttons,"Buttons",row.slice(0,1))).toEqual([])
    expect(fixture(buttons,"Buttons",row,"block")).toEqual([])
  })
  test("real authoring point list and Contact one-column source are recognized",()=>{
    const prompts=readFileSync("lib/blocks/authoring/agent-prompts.ts","utf8")
    const points=prompts.slice(prompts.indexOf('<ul className="grid gap-4 sm:grid-cols-2">'),prompts.indexOf("</ul>")+5).replace(/\\`/g,"`").replace(/\\\$/g,"$")
    expect(fixture(`export function Example(){return (${points})}`,"ul",wrapped,"grid")).toEqual(["gap-x","gap-y"])
    const source=readFileSync("lib/forms/contact-form-client.tsx","utf8")
    const targets=tweakTargetsForSource(source,"lib/forms/contact-form-client.tsx")
    expect(targets.some(t=>t.sourceClassTokens.includes("grid-cols-1"))).toBe(true)
    expect(targets.some(t=>t.sourceClassTokens.includes("sm:grid-cols-2"))).toBe(false)
  })
})
