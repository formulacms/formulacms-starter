"use client"

import { AuthClient, defaultStorage } from "@convex-dev/auth/browser"
import type { AuthSessionResponse } from "@convex-dev/auth/ssr"

const RENEW_LIMIT_MS = 5_000

/** POST to a Convex Auth route. 401 means signed out; any other failure throws,
 * because "no tokens" would sign out the other tabs. */
async function post(route: string) {
  const response = await fetch(route, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  })
  if (!response.ok && response.status !== 401) throw new Error("Login not renewed")
  return ((await response.json()) as AuthSessionResponse).tokens
}

/**
 * Renews the 60-second login just before a server action that writes only after
 * a long check: an action keeps the login that its request came with. The Convex
 * Auth client does it, under the lock that all tabs share. Never throws: without
 * a renewal the action starts all the same.
 */
export async function renewLogin(): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const client = new AuthClient({
      mode: "ssr",
      storage: defaultStorage(),
      // The namespace of the page's own client, so the lock is the same one.
      storageNamespace: process.env.NEXT_PUBLIC_CONVEX_URL!,
      authApi: {
        refreshSession: () => post("/auth/refresh"),
        signOut: async () => void (await post("/auth/signout")),
      },
    })
    await Promise.race([
      client.fetchAccessToken({ forceRefreshToken: true }),
      new Promise((done) => { timer = setTimeout(done, RENEW_LIMIT_MS) }),
    ])
  } catch {
    // The action says itself when nobody is signed in.
  } finally {
    clearTimeout(timer)
  }
}
