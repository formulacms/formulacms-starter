import { dropAnswer } from "@/app/(sim)/block-sim/from-code/held"
import { validate } from "@/app/(sim)/block-sim/from-code/paste-input"
import { api } from "@/convex/_generated/api"
import { fetchAuthQuery } from "@/lib/auth/server"
import { isLocalDevelopment } from "@/lib/assert-local-dev"
import { SERVER_ACTION_BODY_LIMIT_BYTES } from "@/lib/server-action-body-limit"
import { runDarkRound, type DarkRoundInput } from "../../ai-dark-round"
import { runPasteRound, waiting, type PasteRoundInput } from "../../ai-paste-round"
import { runPromptRound, type PromptRoundInput } from "../../ai-prompt-round"
import { runSiteRound, type SiteRoundInput } from "../../ai-site-round"

// One round of AI for a new block, from code or from a description. A route and not a server action: the browser sends the actions of a tab one
// after the other, so Cancel would wait for AI. Here a request that ends stops the call (`request.signal`).
// Under /admin, so that the proxy renews the login for each round.

const empty = (status: number) => new Response(null, { status, headers: { "Cache-Control": "no-store" } })

/** A route has no check of its own for a request from another site, as a server action has. No Origin is refused too. */
function sameOrigin({ headers }: Request) {
  const origin = headers.get("origin")
  const host = headers.get("x-forwarded-host") ?? headers.get("host")
  return !!origin && !!host && URL.canParse(origin) && new URL(origin).host === host
}

/** The text of the body, or undefined as soon as it is above the limit. */
async function readBody(request: Request) {
  if (Number(request.headers.get("content-length")) > SERVER_ACTION_BODY_LIMIT_BYTES) return
  const decoder = new TextDecoder()
  let text = "", size = 0
  for await (const chunk of (request.body ?? []) as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength
    if (size > SERVER_ACTION_BODY_LIMIT_BYTES) return
    text += decoder.decode(chunk, { stream: true })
  }
  return text + decoder.decode()
}

function readInput(text: string): PasteRoundInput | DarkRoundInput | SiteRoundInput | PromptRoundInput | undefined {
  try {
    const { id, dark, site, again, press, pasted, described, name = "" } = JSON.parse(text)
    if (typeof dark === "string") return { dark, again: again === true }
    if (typeof site === "string") return { site, again: again === true }
    if (typeof id === "string") return { id }
    if (typeof press === "string" && press && typeof described === "string" && typeof name === "string") return { press, described, name }
    validate(pasted)
    if (typeof press === "string" && press) return { press, pasted }
  } catch {
    // Not a request of our screen.
  }
}

export async function POST(request: Request) {
  if (!isLocalDevelopment()) return empty(404)
  if (!sameOrigin(request)) return empty(403)
  if (request.headers.get("content-type")?.split(";")[0]!.trim() !== "application/json") return empty(415)
  try {
    const text = await readBody(request)
    if (text === undefined) return empty(413)
    const input = readInput(text)
    if (!input) return empty(400)
    // Asked here and not with `requireAuth`, for which a backend that does not answer is a sign-in that has ended.
    if (!(await fetchAuthQuery(api.auth.isAuthenticated, {}))) return empty(401)
    const isDescription = "described" in input || ("id" in input && waiting().get(input.id)?.kind === "description")
    const round = await ("dark" in input ? runDarkRound : "site" in input ? runSiteRound : isDescription ? runPromptRound : runPasteRound)(input as never, request.signal)
    if (!request.signal.aborted) return Response.json(round, { headers: { "Cache-Control": "no-store" } })
    // A version of a held copy stays: the next press gets it, and pays nothing.
    if (round.status === "held" && !("dark" in input || "site" in input)) dropAnswer(round.nonce)
  } catch (error) {
    if (!request.signal.aborted) {
      console.error("[block-creator] a round for a new block failed: " + (error instanceof Error ? error.message : String(error)))
      return empty(500)
    }
  }
  // Cancelled: nobody reads this.
  return empty(499)
}
