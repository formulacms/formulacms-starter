import { expect, it } from "vitest"
import { team } from "./fixtures/tailblocks"
import { parseBlockTsx } from "./parse-tsx"
import { previewFromCode } from "./server"

// From the owner's Icon Blocks paste, retaining both kinds of comment position.
const icons = `{/* Icon Blocks */}
<div className="max-w-340 px-4 py-10 sm:px-6 lg:px-8 lg:py-14 mx-auto">
  {/* Grid */}
  <div className="grid md:grid-cols-2 gap-12">
    <div className="lg:w-3/4">
      <h2 className="text-3xl text-gray-800 dark:text-neutral-200 font-bold lg:text-4xl">
        Collaborative tools to design better user experience
      </h2>
    </div>
    {/* End Col */}
  </div>
</div>
{/* End Icon Blocks */}`

it("scopes the spacing default to the pasted type in both looks", async () => {
  for (const look of ["as-pasted", "site-styles"] as const) {
    const result = await previewFromCode(team, "tsx", "Team", look)
    expect(result.creatable).toBe(true)
    expect(result.styleSource).toMatch(/^\[data-block="team"\] \{\n  --public-block-padding: 0;/)
    expect(result.styleSource).not.toMatch(/\s+padding:|!important/)
    expect(result.rendererBody).toMatch(/^<section className="text-gray-600 body-font dark:text-muted-foreground contain-paint">/)
  }
})

it("lists both stock colour defaults and applies them on the wrapper", async () => {
  const { styleSource, replacements } = await previewFromCode(icons, "tsx", "Icons", "as-pasted")
  for (const [property, stock, site] of [["color", "#000", "inherit"], ["background-color", "#fff", "transparent"]]) {
    const replacement = replacements.find(r => r.site === site)
    expect(replacement?.stock).toBe(stock)
    expect(styleSource).toContain(`${replacement?.name}: ${stock};`)
    expect(styleSource).toContain(`  ${property}: var(${replacement?.name});`)
  }
})

it("leaves both base colours to the site in Site design", async () => {
  const result = await previewFromCode(icons, "tsx", "Icons", "site-styles")
  expect(result.creatable).toBe(true)
  expect(result.styleSource).not.toMatch(/\s(?:background-color|color):|--icons-base-(text|background)/)
  expect(result.styleSource).toContain("var(--font-sans)")
})

it("drops JSX comments and preserves dark classes", async () => {
  const blank = icons.replace(/\{\/\*.*?\*\/\}/g, comment => " ".repeat(comment.length))
  const result = await previewFromCode(icons, "tsx", "Icons", "as-pasted")
  expect(result.rendererBody).toContain("dark:text-neutral-200")
  expect(result).toEqual(await previewFromCode(blank, "tsx", "Icons", "as-pasted"))
})

// Case 6. A commented-out break must not split or demote an editable field.
for (const language of ["tsx", "html"] as const) {
  const comment = language === "tsx" ? "{/* <br /> */}" : "<!-- <br /> -->"
  it.each([
    ["heading", "<h2>Meet |our team</h2>", "Meet our team", "<RichText "],
    ["paragraph", "<p>We design.| We build.</p>", "We design. We build.", 'as="p"'],
    ["start", "<span>|Our team</span>", "Our team", 'as="span"'],
    ["end", "<p>Our team|</p>", "Our team", 'as="p"'],
    ["between elements", "<div></div>|<h2>Our team</h2>", "Our team", "<RichText "],
    ["inside a word", "<span>Team|work</span>", "Teamwork", 'as="span"'],
  ])(`${language} comment at %s preserves the element and its single field`, async (_, markup, sample, host) => {
    const convert = (gap: string) =>
      previewFromCode(`<section>${markup.replace("|", gap)}</section>`, language, "Team", "as-pasted")
    const result = await convert(comment)
    expect(result.warnings).toEqual([])
    expect(result.rendererBody).toContain(host)
    expect(result.fields).toEqual([expect.objectContaining({ sample })])
    const plain = await convert("")
    expect(result.rendererBody).toBe(plain.rendererBody)
    expect(result.fields).toEqual(plain.fields)
  })
}

// Case 6. Delete just the comment, retaining every surrounding space and newline.
it.each<["tsx" | "html", string, string, string?]>([
  ["tsx", "formatted explicit space", '<h2>\n  Meet{" "}\n  |\n  our team\n</h2>'],
  ["tsx", "own line", "<h2>Meet\n  |\n  our team</h2>"],
  ["tsx", "after explicit space", '<h2>Meet{" "}|our team</h2>'],
  ["tsx", "before explicit space", '<h2>Meet|{" "}our team</h2>'],
  ["tsx", "consecutive", "<h2>Meet|| our team</h2>"],
  ["tsx", "inline", "<p>Meet |our team</p>"],
  ["tsx", "multiline", "<h2>Meet |our team</h2>", "{/* Old title\n  <br /> */}"],
  ["tsx", "first child", "<h2>\n  |\n  Meet our team\n</h2>"],
  ["tsx", "last child", "<h2>\n  Meet our team\n  |\n</h2>"],
  ["tsx", "between elements", "<h2>Meet</h2>\n  |\n  <p>Our team</p>"],
  ["tsx", "real break", "<p>Meet<br />|our team</p>"],
  ["tsx", "end of line", "<h2>Meet |\n  our team</h2>"],
  ["tsx", "start of line", "<h2>Meet\n  | our team</h2>"],
  ["tsx", "between literals", '<h2>{"Meet "}|{"our team"}</h2>'],
  ["tsx", "line comment", "<p>Meet\n  |\n  our team</p>", "{// old break\n  }"],
  ["tsx", "tabs and CRLF", "<span>Meet\r\n\t|\r\n\tour team</span>"],
  ["html", "own line", "<h2>Meet\n  |\n  our team</h2>"],
  ["html", "inline", "<p>Meet |our team</p>"],
  ["html", "multiline", "<h2>Meet |our team</h2>", "<!-- Old title\n  <br> -->"],
  ["html", "real break", "<p>Meet<br>|our team</p>"],
  ["html", "pre leading newline", "<pre>|\nMeet our team</pre>"],
  ["html", "preserved whitespace", '<p class="whitespace-pre">Meet \n  |\n  our team</p>'],
])("%s comment deletion — %s", async (language, form, markup, custom) => {
  const comment = custom ?? (language === "tsx" ? "{/* <br /> */}" : "<!-- <br> -->")
  const convert = async (gap: string) => {
    const code = `<section>${markup.replaceAll("|", gap)}</section>`
    const result = await previewFromCode(code, language, "Team", "as-pasted")
    // The wrapper spans the original paste. Compare what each range points at.
    const replacements = result.replacements.map(replacement => ({
      ...replacement,
      uses: replacement.uses.map(({ tag, range }) => ({
        tag, source: code.slice(range.start, range.end).replaceAll(comment, ""),
      })),
    }))
    return { ...result, replacements }
  }
  const plain = await convert("")
  expect(plain.creatable).toBe(true)
  if (language === "tsx" && markup.startsWith("<h2>") && form !== "between elements") {
    expect(plain.fields).toEqual([{ path: "primary.heading", kind: "richText", sample: "Meet our team" }])
  }
  if (form === "real break") {
    expect(plain.fields.map(field => field.sample)).toEqual(["Meet", "our team"])
    expect(plain.rendererBody.match(/<br \/>/g)).toHaveLength(1)
    expect(plain.rendererBody).not.toContain("</br>")
  }
  expect(plain.warnings).toEqual([])
  expect(await convert(comment)).toEqual(plain)
})

// Case 6. A damaged paste must keep the original syntax refusal.
it("keeps a nested HTML comment from exposing a draft offer", async () => {
  const source = `<section>
  <p>Published introduction</p>
  <!-- Temporarily hide these cards
    <!-- Card one -->
    <p>Draft offer</p>
  -->
</section>`
  const result = await previewFromCode(source, "html", "Cards", "as-pasted")
  expect(result.creatable).toBe(false)
  expect(result.warnings.map(w => w.code)).toEqual(["cannot-adapt", "nested-comment"])
  expect(JSON.stringify(result)).not.toContain("Draft offer")
})

it.each([
  ["html", "unclosed comment", "<section><p>Intro</p><!-- hidden", ["missing-end-tag", "eof-in-comment"]],
  ["tsx", "unclosed comment", "<section><p>Intro</p>{/* hidden", ["syntax-17008", "syntax-1109", "syntax-1005", "syntax-1010"]],
] as const)("%s keeps the original errors for %s", async (language, _, source, errors) => {
  const result = await previewFromCode(source, language, "Cards", "as-pasted")
  expect(result.creatable).toBe(false)
  const codes = result.warnings.map(w => w.code)
  expect(codes).toContain("cannot-adapt")
  expect(codes.filter(code => code.startsWith("syntax-") || code === "missing-end-tag" ||
    code === "eof-in-comment")).toEqual(errors)
})

it("keeps the first JSX parse when the next element has a mismatched closing tag", async () => {
  const source = "<h2>Meet{/* old break */} our team</h2>;\n<p>Intro</h2>"
  // Deleting the comment and reparsing would fuse the two original text nodes.
  expect(parseBlockTsx(source).roots).toMatchObject([
    { tag: "h2", children: [{ value: "Meet" }, { value: " our team" }] },
  ])
  const result = await previewFromCode(source, "tsx", "Team", "as-pasted")
  expect(result.creatable).toBe(false)
  expect(result.warnings.map(w => w.code)).toEqual(expect.arrayContaining(["cannot-adapt", "syntax-17002"]))
})

it("keeps a well-formed comment silent and the surrounding heading editable", async () => {
  const source = "<section><h2>Meet{/* old break */} our team</h2></section>"
  const result = await previewFromCode(source, "tsx", "Team", "as-pasted")
  expect(result.creatable).toBe(true)
  expect(result.warnings).toEqual([])
  expect(result.fields).toEqual([{ path: "primary.heading", kind: "richText", sample: "Meet our team" }])
})
