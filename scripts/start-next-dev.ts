import { spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { createConnection } from "node:net"
import { resolve } from "node:path"
import nextEnv from "@next/env"
import {
  devServerArguments,
  devServerNodeOptions,
  occupiedDevPortMessage,
  resolveDevBundler,
  resolveDevServerOrigin,
  type DevServerOrigin,
} from "./lib/dev-server-origin"
import { runLocalSetup } from "./lib/local-setup"
import { deleteRemovedWords } from "./lib/site-push/own-computer"
import { watchSiteModels } from "../lib/site/watch-site-models"

async function assertPortAvailable(config: DevServerOrigin): Promise<void> {
  await new Promise<void>((resolveAvailable, reject) => {
    const socket = createConnection({
      host: config.hostname,
      port: config.port,
    })
    socket.unref()
    socket.setTimeout(1_000)
    socket.once("connect", () => {
      socket.destroy()
      reject(new Error(occupiedDevPortMessage(config)))
    })
    socket.once("error", (error: NodeJS.ErrnoException) => {
      socket.destroy()
      if (error.code === "ECONNREFUSED") {
        resolveAvailable()
        return
      }
      reject(error)
    })
    socket.once("timeout", () => {
      socket.destroy()
      reject(
        new Error(
          `Could not verify whether ${config.origin} is available. Try again.`
        )
      )
    })
  })
}

/** The type check of the drawings runs in its own process: it needs much memory for a few seconds. */
function checkDrawings(root: string) {
  const waiting = new Set<string>()
  let timer: NodeJS.Timeout | undefined
  const run = (types: string[]) =>
    spawn(process.execPath, ["--import", "tsx", "scripts/check-block-drawings.ts", ...types], { cwd: root, stdio: "inherit" }).on("error", () => {})
  if (existsSync(resolve(root, "site/blocks"))) run([])
  return {
    changed(type: string) {
      waiting.add(type)
      clearTimeout(timer)
      timer = setTimeout(() => { run([...waiting]); waiting.clear() }, 1_000).unref()
    },
  }
}

async function main(): Promise<void> {
  const projectRoot = process.cwd()
  // Before loadEnvConfig: the step writes the secrets it fills into
  // process.env itself, so Next.js starts with them.
  const setup = await runLocalSetup({ projectRoot, processEnv: process.env })
  for (const line of setup.lines) console.log(line)
  if (setup.status === "failed") {
    process.exitCode = 1
    return
  }
  nextEnv.loadEnvConfig(projectRoot, true)
  const config = resolveDevServerOrigin(process.env)
  const bundler = resolveDevBundler(process.env)
  await assertPortAvailable(config)

  const deployment =
    process.env.CONVEX_DEPLOYMENT?.trim() ||
    process.env.NEXT_PUBLIC_CONVEX_URL?.trim() ||
    "not configured"
  console.log(`[formulacms] Frontend: ${config.origin}`) // pnpm site:update waits for this line.
  console.log(`[formulacms] Convex: ${deployment}`)
  console.log(`[formulacms] Bundler: ${bundler}`)
  // Last, so the owner setup code does not scroll away in the Convex log.
  if (setup.box) console.log(setup.box)

  void deleteRemovedWords({ root: projectRoot, env: process.env })
  const drawings = checkDrawings(projectRoot)
  watchSiteModels(projectRoot, drawings.changed)

  const nextBinary = resolve(projectRoot, "node_modules/next/dist/bin/next")
  const child = spawn(
    process.execPath,
    [nextBinary, ...devServerArguments(config, bundler)],
    {
      env: { ...process.env, NODE_OPTIONS: devServerNodeOptions(config, process.env.NODE_OPTIONS) },
      stdio: "inherit",
    }
  )

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => child.kill(signal))
  }

  const exitCode = await new Promise<number>((resolveExit, reject) => {
    child.once("error", reject)
    child.once("exit", (code) => resolveExit(code ?? 1))
  })
  process.exitCode = exitCode
}

main().catch((error) => {
  console.error(
    `[formulacms] ${error instanceof Error ? error.message : String(error)}`
  )
  process.exitCode = 1
})
