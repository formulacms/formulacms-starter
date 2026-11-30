import type { NextConfig } from "next"

type RemotePattern = NonNullable<
  NonNullable<NextConfig["images"]>["remotePatterns"]
>[number]

type ImageOptimizationEnv = {
  NEXT_PUBLIC_CONVEX_URL?: string
  NEXT_PUBLIC_CONVEX_SITE_URL?: string
  NODE_ENV?: string
  FORMULACMS_ALLOW_LOCAL_IMAGE_IPS?: string
  NEXTCMS_ALLOW_LOCAL_IMAGE_IPS?: string
}

export function allowsLocalIpImageOptimization(
  env: ImageOptimizationEnv = process.env
): boolean {
  const configured =
    env.FORMULACMS_ALLOW_LOCAL_IMAGE_IPS ?? env.NEXTCMS_ALLOW_LOCAL_IMAGE_IPS
  return env.NODE_ENV === "development" || configured === "1"
}

// Keep hosted patterns narrow and local ports tied to the selected backend.
export function getConvexStorageRemotePatterns(
  env: ImageOptimizationEnv = process.env
): RemotePattern[] {
  const ports = new Set<string>()
  for (const raw of [env.NEXT_PUBLIC_CONVEX_URL, env.NEXT_PUBLIC_CONVEX_SITE_URL]) {
    if (!raw) continue
    try {
      const url = new URL(raw)
      if (
        url.protocol === "http:" &&
        (url.hostname === "localhost" ||
          url.hostname === "[::1]" ||
          /^127\.\d+\.\d+\.\d+$/.test(url.hostname))
      ) {
        ports.add(url.port)
      }
    } catch {
      // Unset or non-local endpoints use the normal local-backend fallback.
    }
  }
  if (ports.size === 0) {
    for (const port of ["3210", "3211", "3212", "3213"]) ports.add(port)
  }
  return [
    { protocol: "https", hostname: "storage.convex.dev", pathname: "/file" },
    {
      protocol: "https",
      hostname: "**.convex.cloud",
      pathname: "/api/storage/**",
    },
    {
      protocol: "https",
      hostname: "**.convex.site",
      pathname: "/api/storage/**",
    },
    ...[...ports].flatMap((port) =>
      ["localhost", "127.0.0.1"].map((hostname) => ({
        protocol: "http" as const,
        hostname,
        port,
        pathname: "/api/storage/**",
      }))
    ),
  ]
}
