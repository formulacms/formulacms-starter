import { accountingOperation } from "./accounting-contract"
import "server-only"
import { fetchAuthMutation } from "@/lib/auth/server"
import { convexConnectionFailed } from "@/lib/convex-connection"
import { api } from "@/convex/_generated/api"
import {
  LOCAL_AI_SETTLE_PROOF,
  signLocalAiAudit,
} from "@/convex/lib/localAiAuditProof"
import type {
  AttemptSettlement,
  GenerationAccounting,
} from "./accounting-contract"

/**
 * Owner-only mutations re-establish authority for each admission/settlement.
 * A provider call can outlive the 60-second access token, and a server action
 * cannot refresh it. So the settlement of an attempt that this operation
 * admitted (the owner's session proved the owner then) also carries a server
 * proof of that settlement. Convex uses it only when the session is gone, and
 * only for that open attempt of the current owner (`settleLocalAttempt`).
 */
export function createLocalAccounting(): GenerationAccounting {
  const admitted = new Set<string>()
  return accountingOperation({
    admit: async (request) => {
      const admission = await fetchAuthMutation(api.cms.ai.admitLocalAttempt, {
        request,
      })
      if (
        admission?.admitted === true &&
        admission.attemptKey === request.attemptKey
      )
        admitted.add(request.attemptKey)
      return admission
    },
    settle: async (request) => {
      const settlement = admitted.has(request.attemptKey)
        ? await withSettleProof(request)
        : request
      for (const delay of SETTLE_RETRY_DELAYS_MS) {
        try {
          return await fetchAuthMutation(api.cms.ai.settleLocalAttempt, settlement)
        } catch (error) {
          if (!convexConnectionFailed(error)) throw error
          await new Promise((done) => setTimeout(done, delay))
        }
      }
      return fetchAuthMutation(api.cms.ai.settleLocalAttempt, settlement)
    },
  })
}

/** One lost connection must not lose a paid answer. To send a settlement again
 * is safe: the first receipt wins (`settleAttempt`). An admission is sent once. */
const SETTLE_RETRY_DELAYS_MS = [250, 1_000]

async function withSettleProof(request: AttemptSettlement) {
  try {
    const signed = await signLocalAiAudit({
      proof: LOCAL_AI_SETTLE_PROOF,
      ...request,
    })
    return {
      ...request,
      serverProofExpiresAt: signed.auditProofExpiresAt,
      serverProofSignature: signed.auditProofSignature,
    }
  } catch {
    // No proof secret on this server: the settlement needs the live session.
    return request
  }
}
