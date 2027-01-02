/** A name that stands in a command as it is: one that npm takes (`validate-npm-package-name`), without a sign that a terminal reads. */
export const isPackageName = (name: string) =>
  name.length <= 214 && /^(?:@[a-z\d][\w.-]*\/)?[a-z\d][\w.-]*$/i.test(name) && !/^(?:node_modules|favicon\.ico)$/i.test(name)

/** `motion` of `motion/react`, and `@gsap/react` of `@gsap/react/x`. What names no package stays as it was written. */
export function packageOf(from: string) {
  const [name = from] = /^(?:@[^/]+\/)?[^/]+/.exec(from) ?? []
  return isPackageName(name) ? name : from
}
