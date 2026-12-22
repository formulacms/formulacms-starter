import { buildFieldDoc } from "@/convex/lib/richtext/build"

/** The Gridwork Services design as a site owner pastes it (TSX plus its full
 *  index.css), copied verbatim from the oracle-dev paste B-services-with-css.tsx. */
export const GRIDWORK_PASTE = `const services = [
  { n: '01', t: 'Strategy & Research', d: 'Audits, user interviews and roadmaps that turn a vague brief into a measurable plan.' },
  { n: '02', t: 'Brand & Interface Design', d: 'Identity systems and product interfaces built on rigorous grids and honest typography.' },
  { n: '03', t: 'Web Development', d: 'Fast, accessible React and headless builds, shipped with tests and documentation.' },
  { n: '04', t: 'Growth & Care', d: 'Analytics, SEO and continuous improvement after launch, on a fixed monthly retainer.' },
]

        <section id="services" className="section">
          <div className="wrap">
            <p className="kicker">Services</p>
            <h2 className="h2" style={{ marginTop: 'var(--space-4)' }}>Four disciplines. One team.</h2>
            <p className="lead" style={{ marginTop: 'var(--space-4)' }}>Every engagement is scoped, designed, built and maintained by the same people.</p>
            <div className="grid-cells cols-4" style={{ marginTop: 'var(--space-12)' }}>
              {services.map((s) => (
                <div key={s.n} style={{ minHeight: '17rem' }}>
                  <span className="kicker">{s.n}</span>
                  <h3 style={{ fontSize: '1.5rem', margin: 'var(--space-6) 0 var(--space-3)' }}>{s.t}</h3>
                  <p style={{ color: 'var(--color-muted)' }}>{s.d}</p>
                </div>
              ))}
            </div>
          </div>
        </section>


/* index.css */
@import url('https://fonts.googleapis.com/css2?family=Archivo:wght@400;500;600;700;800;900&display=swap');
@import 'tailwindcss';

:root {
  --color-bg: #f3f2f2;
  --color-surface: #e9e8e7;
  --color-text: #201e1d;
  --color-muted: #5f5c5a;
  --color-divider: #9d9b99;
  --color-accent: #ec3013;
  --color-accent-100: #fdeae6;
  --color-accent-200: #fbd0c8;
  --color-accent-300: #f6a496;
  --color-accent-400: #f06a52;
  --color-accent-600: #c92409;
  --color-accent-700: #a01c07;
  --color-accent-900: #5a1004;
  --font-heading: 'Archivo', sans-serif;
  --font-body: 'Archivo', sans-serif;
  --space-1: 0.25rem;
  --space-2: 0.5rem;
  --space-3: 0.75rem;
  --space-4: 1rem;
  --space-6: 1.5rem;
  --space-8: 2rem;
  --space-12: 3rem;
  --space-16: 4rem;
  --space-24: 6rem;
  --radius-md: 0;
  --rule: 2px solid var(--color-divider);
}

html {
  scroll-behavior: smooth;
}
body {
  margin: 0;
  background: var(--color-bg);
  color: var(--color-text);
  font-family: var(--font-body);
  font-size: 1rem;
  line-height: 1.65;
  -webkit-font-smoothing: antialiased;
}
h1, h2, h3, h4 {
  font-family: var(--font-heading);
  font-weight: 800;
  letter-spacing: -0.03em;
  line-height: 1.02;
  margin: 0;
}
p { margin: 0; }
::selection { background: var(--color-accent-200); color: var(--color-accent-900); }
:focus-visible { outline: 2px solid var(--color-accent); outline-offset: 2px; }
* { scrollbar-width: none; }

.wrap { max-width: 80rem; margin: 0 auto; padding: 0 var(--space-8); }
.section { border-top: var(--rule); padding: var(--space-24) 0; }
.kicker {
  font-size: 0.75rem; font-weight: 800; letter-spacing: 0.14em;
  text-transform: uppercase; color: var(--color-accent);
}
.lead { color: var(--color-muted); font-size: 1.125rem; max-width: 40rem; }
.display { font-size: clamp(3rem, 8.5vw, 7.5rem); letter-spacing: -0.045em; line-height: 0.92; }
.h2 { font-size: clamp(2rem, 4.5vw, 3.5rem); }

.grid-cells {
  display: grid;
  border: var(--rule);
  background: var(--color-bg);
}
.grid-cells > * { padding: var(--space-8); border-right: var(--rule); border-bottom: var(--rule); margin: 0 -2px -2px 0; }
.cols-4 { grid-template-columns: repeat(4, 1fr); }
.cols-3 { grid-template-columns: repeat(3, 1fr); }
.cols-2 { grid-template-columns: repeat(2, 1fr); }
.grid-cells { overflow: hidden; }

.btn {
  display: inline-flex; align-items: center; justify-content: space-between; gap: var(--space-8);
  text-align: left; padding: var(--space-4) var(--space-6);
  font: 700 0.9375rem/1 var(--font-body); border: 2px solid var(--color-text);
  border-radius: var(--radius-md); cursor: pointer; text-decoration: none;
  transition: background 0.15s, color 0.15s, border-color 0.15s;
}
.btn-primary { background: var(--color-accent); border-color: var(--color-accent); color: #fff; }
.btn-primary:hover { background: var(--color-accent-600); border-color: var(--color-accent-600); }
.btn-primary:active { background: var(--color-accent-700); border-color: var(--color-accent-700); }
.btn-secondary { background: transparent; color: var(--color-text); }
.btn-secondary:hover { background: var(--color-text); color: var(--color-bg); }
.btn-secondary:active { background: var(--color-accent-900); }
.btn-ghost { border-color: transparent; background: transparent; color: var(--color-accent-700); padding-left: 0; }
.btn-ghost:hover { color: var(--color-accent); }

.tag {
  display: inline-block; padding: 0.3rem 0.6rem; font-size: 0.75rem; font-weight: 600;
  background: var(--color-accent-100); color: var(--color-accent-700);
}
.tag-outline { background: transparent; border: 1px solid var(--color-accent); }
.tag-neutral { background: var(--color-surface); color: var(--color-text); }

.nav-link {
  font-weight: 600; font-size: 0.9375rem; color: var(--color-text); text-decoration: none;
  padding: var(--space-2) 0; border-bottom: 2px solid transparent;
}
.nav-link:hover { border-bottom-color: var(--color-accent); color: var(--color-accent-700); }

.grayscale { background: var(--color-surface); overflow: hidden; }
.grayscale img { filter: grayscale(1) contrast(1.08); display: block; width: 100%; height: 100%; object-fit: cover; }

.input {
  width: 100%; padding: var(--space-4); background: var(--color-surface);
  border: 2px solid var(--color-divider); border-radius: var(--radius-md);
  font: 400 1rem var(--font-body); color: var(--color-text);
}
.input:hover { border-color: var(--color-text); }
textarea.input { resize: vertical; min-height: 7rem; }
label.field-label { display: block; font-size: 0.75rem; font-weight: 800; letter-spacing: 0.1em; text-transform: uppercase; margin-bottom: var(--space-2); }

.faq-row { border-top: var(--rule); }
.faq-q {
  width: 100%; display: flex; justify-content: space-between; align-items: center; text-align: left;
  background: none; border: 0; padding: var(--space-6) 0; cursor: pointer;
  font: 600 1.125rem var(--font-body); color: var(--color-text);
}
.faq-q:hover { color: var(--color-accent-700); }

.link-row { transition: background 0.15s; }
.link-row:hover { background: var(--color-surface); }

@media (max-width: 1000px) {
  .cols-4 { grid-template-columns: repeat(2, 1fr); }
  .cols-3 { grid-template-columns: 1fr; }
  .cols-2 { grid-template-columns: 1fr; }
  .section { padding: var(--space-16) 0; }
  .nav-links { display: none !important; }
}
@media (max-width: 600px) {
  .cols-4 { grid-template-columns: 1fr; }
  .wrap { padding: 0 var(--space-4); }
}

.menu-btn { display: none; }
@media (max-width: 1000px) { .menu-btn { display: inline-flex; } }

.hero-mosaic { grid-template-columns: 2fr 1fr; grid-template-rows: 1fr auto; }
.hero-a { grid-row: 1 / 3; }
.feature-row { display: grid; grid-template-columns: 1fr 1fr; }
.feature-img img { min-height: 22rem; }
.footer-top { grid-template-columns: 1.6fr 1fr 1fr 1fr 1.4fr; }
.btn:focus-visible, .nav-link:focus-visible { outline: 2px solid var(--color-accent); outline-offset: 2px; }
@media (max-width: 1000px) {
  .hero-mosaic { grid-template-columns: 1fr; grid-template-rows: auto; }
  .hero-a { grid-row: auto; }
  .feature-row { grid-template-columns: 1fr; }
  .feature-img, .feature-text { order: initial !important; }
  .footer-top { grid-template-columns: repeat(2, 1fr); }
  .proc-body { grid-template-columns: 1fr !important; padding-left: 0 !important; }
  .proc-time { display: none; }
}
@media (max-width: 600px) { .footer-top { grid-template-columns: 1fr; } }

.nav-trigger { background: none; border-top: 0; border-left: 0; border-right: 0; font-family: inherit; cursor: pointer; display: inline-flex; align-items: center; gap: var(--space-1); height: 100%; padding: 0; }
.nav-trigger.is-open { border-bottom-color: var(--color-accent); color: var(--color-accent-700); }
.nav-trigger .chev { transition: transform .15s; }
.nav-trigger.is-open .chev { transform: rotate(180deg); }
.menu-panel { position: absolute; top: 100%; background: var(--color-bg); border: var(--rule); border-top: 0; z-index: 40; }
.menu-panel[style*="left: 0"] { border-left: 0; border-right: 0; }
.dropdown, .flyout { border-top: var(--rule); }
.menu-item { display: flex; gap: var(--space-3); align-items: flex-start; padding: var(--space-3); text-decoration: none; color: var(--color-text); transition: background .15s; }
.menu-item:hover, .menu-item:focus-visible { background: var(--color-surface); }
.menu-item:active { background: var(--color-accent-100); }
.menu-item svg { flex-shrink: 0; margin-top: 2px; }
.menu-label { display: block; font-weight: 700; font-size: 0.9375rem; line-height: 1.3; }
.menu-desc { display: block; font-size: 0.8125rem; color: var(--color-muted); }
.mega-grid { display: grid; grid-template-columns: repeat(4, 1fr) 1.1fr; padding-top: var(--space-8); padding-bottom: var(--space-8); }
.mega-col { padding-right: var(--space-4); }
.mega-feature { border-left: var(--rule); padding-left: var(--space-6); }
@media (max-width: 1000px) { .menu-panel.nav-links { display: none !important; } }
`

export const GRIDWORK_TYPE = "gridwork-services"

/** The design's values: site colour names, Tailwind sizes with their line
 *  heights, and block-own names for the accent and the fluid title. */
export const GRIDWORK_DECLARATIONS = `
--background: #f3f2f2;
--foreground: #201e1d;
--muted-foreground: #5f5c5a;
--border: #9d9b99;
--services-accent: #ec3013;
--text-xs: 0.75rem;
--text-xs--line-height: 1.65;
--text-lg: 1.125rem;
--text-lg--line-height: 1.65;
--text-2xl: 1.5rem;
--text-2xl--line-height: 1.02;
--text-base: 1rem;
--text-base--line-height: 1.65;
--title-size: clamp(2rem, 4.5vw, 3.5rem);
--title-line-height: 1.02;
`

/** The renderer body in today's creator style, with the paste's colours and
 *  sizes taken from names the style file sets. */
export const GRIDWORK_RENDERER_BODY = `<section className="bg-background text-foreground">
  <div className="mx-auto max-w-wide px-4 py-24 sm:px-8">
    <Text fields={fields} fieldPath="primary.kicker" ctx={ctx} as="p" className="text-xs font-extrabold tracking-widest uppercase text-(--services-accent)" />
    <RichText fields={fields} fieldPath="primary.title" ctx={ctx} className="mt-4 text-(length:--title-size) leading-(--title-line-height) font-extrabold tracking-tight text-foreground" />
    <Text fields={fields} fieldPath="primary.lead" ctx={ctx} as="p" className="mt-4 max-w-prose-content text-lg text-muted-foreground" />
    <div className="mt-12 grid border-2 border-border sm:grid-cols-2 lg:grid-cols-4">
      {Array.isArray(primary.cards) && primary.cards.map((item, index) => (
        <div key={index} className="flex min-h-68 flex-col border-r-2 border-b-2 border-border p-8">
          <Text fields={fields} fieldPath={\`primary.cards[\${index}].number\`} ctx={ctx} as="p" className="text-xs font-extrabold tracking-widest uppercase text-(--services-accent)" />
          <RichText fields={fields} fieldPath={\`primary.cards[\${index}].title\`} ctx={ctx} className="mt-6 mb-3 text-2xl font-extrabold tracking-tight text-foreground" />
          <Text fields={fields} fieldPath={\`primary.cards[\${index}].description\`} ctx={ctx} as="p" className="text-base text-muted-foreground" />
        </div>
      ))}
    </div>
  </div>
</section>`

const CARDS: [string, string, string][] = [
  ["01", "Strategy & Research", "Audits, user interviews and roadmaps that turn a vague brief into a measurable plan."],
  ["02", "Brand & Interface Design", "Identity systems and product interfaces built on rigorous grids and honest typography."],
  ["03", "Web Development", "Fast, accessible React and headless builds, shipped with tests and documentation."],
  ["04", "Growth & Care", "Analytics, SEO and continuous improvement after launch, on a fixed monthly retainer."],
]
const title = (role: "blockTitle" | "itemTitle") => ({
  kind: "richText",
  config: { contract: "title", heading: { role } },
})
const doc = (text: string, role: "blockTitle" | "itemTitle") =>
  JSON.stringify(buildFieldDoc(text, { contract: "title", heading: { role } }, role))

/** The block's field model. The preview values carry the paste's exact texts
 *  so a measure can find each element by its text on every surface. */
export function gridworkSpecJson() {
  return {
    type: GRIDWORK_TYPE,
    label: "Gridwork services",
    description: "A kicker, a title, a lead and four numbered service cards.",
    icon: "Layers",
    group: "misc",
    primary: {
      kind: "group",
      fields: {
        kicker: { kind: "text" },
        title: title("blockTitle"),
        lead: { kind: "text" },
        cards: {
          kind: "list",
          config: { max: 4 },
          item: {
            kind: "group",
            fields: { number: { kind: "text" }, title: title("itemTitle"), description: { kind: "text" } },
          },
        },
      },
    },
    preview: {
      primary: {
        kicker: "Services",
        title: doc("Four disciplines. One team.", "blockTitle"),
        lead: "Every engagement is scoped, designed, built and maintained by the same people.",
        cards: CARDS.map(([number, name, description]) => ({
          number,
          title: doc(name, "itemTitle"),
          description,
        })),
      },
    },
  }
}

/** B688: verbatim Offer cards paste, independent of handoff files at runtime. */
export const OFFER_PASTE = `const plans = [
  { name: 'Discovery', price: '2 weeks', text: 'Interviews, analytics review and a written plan you can act on.' },
  { name: 'Design sprint', price: '4 weeks', text: 'Wireframes, a tested prototype and a component list for your team.' },
  { name: 'Build', price: '8 weeks', text: 'A fast, accessible site with tests, docs and a handover session.' },
  { name: 'Content', price: 'Monthly', text: 'Two articles and one landing page each month, edited and published.' },
  { name: 'Care', price: 'Monthly', text: 'Updates, backups and a small-fix budget, answered within one day.' },
  { name: 'Training', price: '1 day', text: 'A hands-on session for editors, with recordings and a checklist.' },
]

export function Offer() {
  return (
    <section className="bg-white px-6 py-24 sm:py-32">
      <div className="mx-auto max-w-6xl">
        <p className="text-sm font-semibold uppercase tracking-wide text-[#0f766e]">What we offer</p>
        <h2 className="mt-3 text-4xl font-bold text-[#111827]">Six ways to work with us</h2>
        <p className="mt-4 max-w-2xl text-lg text-[#4b5563]">Pick one engagement or combine them. Every card is a fixed scope with a fixed price.</p>
        <div className="mt-12 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3 lg:gap-8">
          {plans.map((p) => (
            <div key={p.name} className="rounded-xl border border-[#e5e7eb] bg-[#f9fafb] p-8">
              <h3 className="text-xl font-semibold text-[#111827]">{p.name}</h3>
              <p className="mt-1 text-sm font-medium text-[#0f766e]">{p.price}</p>
              <p className="mt-4 text-base text-[#4b5563]">{p.text}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
`

/** Controlled answer: all five pairs used by the Offer cards design. */
export const OFFER_PAIRS = [
  ["sm", "0.875rem", "calc(1.25 / 0.875)"],
  ["lg", "1.125rem", "calc(1.75 / 1.125)"],
  ["xl", "1.25rem", "calc(1.75 / 1.25)"],
  ["4xl", "2.25rem", "calc(2.5 / 2.25)"],
  ["base", "1rem", "calc(1.5 / 1)"],
] as const

/** The same literal size pair with each property-name spelling or reference. */
export const TEXT_OVERRIDE_PASTES = [
  ["unquoted CSS", '<p className="text-sm">Offer</p>\n@theme { --text-sm: 2rem; --text-sm--line-height: 1.7; }'],
  ["double-quoted JSX", `<p className="text-sm" style={{
  "--text-sm": "2rem",
  "--text-sm--line-height": "1.7"
} as React.CSSProperties}>Offer</p>`],
  ["single-quoted JSX", `<p className="text-sm" style={{
  '--text-sm': '2rem',
  '--text-sm--line-height': '1.7'
} as React.CSSProperties}>Offer</p>`],
  ["computed double-quoted JSX", `<p className="text-sm" style={{
  ["--text-sm"]: "2rem",
  ["--text-sm--line-height"]: "1.7"
} as React.CSSProperties}>Offer</p>`],
  ["computed single-quoted JSX", `<p className="text-sm" style={{
  ['--text-sm']: '2rem',
  ['--text-sm--line-height']: '1.7'
} as React.CSSProperties}>Offer</p>`],
  ["var() references", `<p className="text-sm" style={{
  fontSize: "var(--text-sm, 2rem)",
  lineHeight: "var(--text-sm--line-height, 1.7)"
}}>Offer</p>`],
] as const

export const OFFER_DECLARATIONS = OFFER_PAIRS.map(([size, value, line]) =>
  `--text-${size}: ${value};\n--text-${size}--line-height: ${line};`
).join("\n")
export const OFFER_RENDERER_BODY = `<section>${OFFER_PAIRS.map(([size]) =>
  `<p className="text-${size}">Offer</p>`
).join("")}</section>`

export const CARDS_GAP_PASTE = "const plans = [\n  { name: 'Discovery', price: '2 weeks', text: 'Interviews, analytics review and a written plan you can act on.' },\n  { name: 'Design sprint', price: '4 weeks', text: 'Wireframes, a tested prototype and a component list for your team.' },\n  { name: 'Build', price: '8 weeks', text: 'A fast, accessible site with tests, docs and a handover session.' },\n  { name: 'Content', price: 'Monthly', text: 'Two articles and one landing page each month, edited and published.' },\n  { name: 'Care', price: 'Monthly', text: 'Updates, backups and a small-fix budget, answered within one day.' },\n  { name: 'Training', price: '1 day', text: 'A hands-on session for editors, with recordings and a checklist.' },\n]\n\nexport function Offer() {\n  return (\n    <section className=\"bg-white px-6 py-24 sm:py-32\">\n      <div className=\"mx-auto max-w-6xl\">\n        <p className=\"text-sm font-semibold uppercase tracking-wide text-[#0f766e]\">What we offer</p>\n        <h2 className=\"mt-3 text-4xl font-bold text-[#111827]\">Six ways to work with us</h2>\n        <p className=\"mt-4 max-w-2xl text-lg text-[#4b5563]\">Pick one engagement or combine them. Every card is a fixed scope with a fixed price.</p>\n        <div className=\"mt-12 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3 lg:gap-8\">\n          {plans.map((p) => (\n            <div key={p.name} className=\"rounded-xl border border-[#e5e7eb] bg-[#f9fafb] p-8\">\n              <h3 className=\"text-xl font-semibold text-[#111827]\">{p.name}</h3>\n              <p className=\"mt-1 text-sm font-medium text-[#0f766e]\">{p.price}</p>\n              <p className=\"mt-4 text-base text-[#4b5563]\">{p.text}</p>\n            </div>\n          ))}\n        </div>\n      </div>\n    </section>\n  )\n}\n"
