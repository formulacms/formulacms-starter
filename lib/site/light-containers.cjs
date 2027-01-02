// Runs after Tailwind, which has put every file of the CSS together. The site gives its light colours to the page and its
// dark ones to the page and to `.dark`. A container with the class `light` in a dark page or container needs the light ones
// again, so this step repeats them, each in its own layer, with the value that the site has now.
const SURFACE = "[data-public-ui]"
const reads = value => [...value.matchAll(/var\(\s*(--[\w-]+)/g)].map(([, name]) => name)
// False in an `@media` or another condition; a layer is none.
const always = ({ parent }) => parent.type === "root" || ((parent.type !== "atrule" || parent.name === "layer") && always(parent))

module.exports = () => ({
  postcssPlugin: "light-containers",
  Once(root, { AtRule }) {
    const dark = new Set()
    const values = new Map()
    const [surface, sometimes, top] = [new Set(), new Set(), new Set()]
    const places = []
    root.walkRules(rule => {
      const isDark = rule.selectors.some(one => /\.dark(?![\w-])/.test(one) && !/[\\()]/.test(one))
      const place = rule.selectors.includes(SURFACE) ? SURFACE : rule.selectors.includes(":root") ? ":root" : undefined
      if (place) places.push({ rule, place })
      // Also in an `@supports` inside the rule, where Tailwind puts a mixed colour.
      rule.walkDecls(/^--/, node => {
        if (isDark) dark.add(node.prop)
        if (!place) return
        ;(place !== SURFACE ? top : always(node) ? surface : sometimes).add(node.prop)
        values.set(node.prop, [...(values.get(node.prop) ?? []), { place, parts: reads(node.value) }])
      })
    })
    // A colour that is made from one that changes is worked out once, on the page: it changes too.
    // One of `:root` that reads a name of the surface has no value on the page, so a container gives it none either.
    const follows = ({ place, parts }) => parts.some(part => dark.has(part) || derived.has(part)) && (place === SURFACE || parts.every(part => top.has(part)))
    const derived = new Set()
    for (let size = -1; size !== derived.size;) {
      size = derived.size
      for (const [name, all] of values) if (!dark.has(name) && all.some(follows)) derived.add(name)
    }
    // A name that the surface has only under a condition: the copy from `:root` lies in an early layer, so the surface wins where its condition holds.
    for (const { rule, place } of places) for (const early of [false, true]) {
      const copy = (selector, wanted) => {
        const again = rule.clone({ selector })
        again.walkDecls(node => { if (!wanted(node.prop)) node.remove() })
        again.walkComments(node => { node.remove() })
        again.walkAtRules(node => { if (!node.nodes?.length) node.remove() })
        if (again.nodes.length) rule.parent.insertAfter(rule, early ? new AtRule({ name: "layer", params: "base-tokens", nodes: [again] }) : again)
      }
      const mine = name => place === SURFACE ? !early : name.startsWith("--") && !surface.has(name) && sometimes.has(name) === early
      copy(`${SURFACE} .dark`, name => derived.has(name) && mine(name))
      copy(`${SURFACE} .light`, name => (dark.has(name) || derived.has(name) || name === "color-scheme") && mine(name))
    }
  },
})
module.exports.postcss = true
