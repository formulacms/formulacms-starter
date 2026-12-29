import { ConvexHttpClient } from "convex/browser"
import { makeFunctionReference } from "convex/server"
import { ConvexError } from "convex/values"

/** Every sentence that the terminal says about the closed site. */
export const PAUSE_TEXT = {
  before: "Visitors can still read the site during the restore. Saving changes and sending messages will be paused.",
  closed: "Restore started. Visitors can still read the site, but nobody can save changes or send messages.",
  finished: (version: string) => `The ${version} is online again, and saving and messaging are available. Sign in again if prompted.`,
  undone: "Saving and messaging are available again.",
  signIn: "Sign in again if prompted.",
  unfinished: "The restore is incomplete, so saving and messaging are still paused.",
  lateTables: (backup: string) => `Your own tables changed after you reviewed the changes. The only copy of these changes is in ${backup}.`,
  late: ({ pages, messages }: { pages: number; messages: number }, backup: string) => {
    const count = (n: number, word: string) => n ? [`${n} ${word}${n === 1 ? "" : "s"}`] : []
    return `${[...count(pages, "page"), ...count(messages, "message")].join(" and ")} ${pages + messages === 1 ? "was" : "were"} saved after you reviewed the changes. ${pages + messages === 1 ? "Its" : "Their"} only copy is in ${backup}.`
  },
}

/** For the temporary checkout only: each public save answers SITE_PAUSED; reading and sign-in go on. */
export function pausedServer(source: string): string {
  let paused = source
  for (const kind of ["mutation", "action"]) {
    const line = `export const ${kind} = ${kind}Generic;`
    if (source.split(line).length !== 2) {
      throw new Error(`Restore needs the line "${line}" exactly once in convex/_generated/server.js.`)
    }
    paused = paused.replace(line, `export const ${kind} = () => ${kind}Generic({ handler: () => { throw new ConvexError({ code: "SITE_PAUSED" }); } });`)
  }
  return `import { ConvexError } from "convex/values";\n${paused}`
}

/** One real write. Without its fields it stores nothing, also when the site is still open. */
export async function assertPaused(url: string): Promise<void> {
  try {
    await new ConvexHttpClient(url, { logger: false })
      .mutation(makeFunctionReference<"mutation">("cms/formSubmissions:submitContact"), {})
  } catch (error) {
    if (error instanceof ConvexError && error.data?.code === "SITE_PAUSED") return
  }
  throw new Error("Saving and messages could not be turned off.")
}
