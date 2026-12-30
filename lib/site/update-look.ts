import { spawn, spawnSync, type ChildProcess } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createServer } from "node:net"
import { join } from "node:path"
import { setTimeout } from "node:timers/promises"
import { childError, convexEntry, createConvexRunner, devOrigin, resolveDeployment } from "../../scripts/lib/local-setup"
import { NotSure } from "./release-facts"
import { openUpdate, settleFiles } from "./update-folder"

export type Look = (options: { site: string; folder: string; private: string; print: (line: string) => void; ask: (question: string) => Promise<string> }) => Promise<"yes" | "no" | "again">

/** Rows that would send something from the copy to another system. The email values and the keys are no content, so the copy never has them. */
const SENDS = "webhookEndpoints"
const MINUTE = 60_000
export const isYes = (answer: string) => /^y(es)?$/i.test(answer.trim())
const OURS = "# Made by pnpm site:update. It goes away when the look ends.\n"
const startsWithOurs = (path: string) => existsSync(path) && readFileSync(path, "utf8").startsWith(OURS)

/**
 * Takes away what a look has made: its own folder with the content, and in the copy the two that
 * the programs of the site only find there. The folder goes last: while it stands, the look has not ended.
 */
export function endLook(folder: string, own: string): boolean {
  if (!existsSync(own)) return false
  rmSync(join(folder, ".convex"), { recursive: true, force: true })
  if (startsWithOurs(join(folder, ".env.local"))) rmSync(join(folder, ".env.local"))
  rmSync(own, { recursive: true, force: true })
  return true
}

async function freePort(host: string, port: number): Promise<number> {
  const free = await new Promise<boolean>((resolve) => {
    const server = createServer().once("error", () => resolve(false)).once("listening", () => server.close(() => resolve(true)))
    server.listen(port, host)
  })
  return free ? port : freePort(host, port + 1)
}

/** Starts a program of the copy and waits for `isReady`, which gets everything that it has said. */
async function begin(folder: string, args: string[], env: NodeJS.ProcessEnv, running: ChildProcess[], isReady: (said: string) => boolean | Promise<boolean>) {
  const child = spawn(process.execPath, args, { cwd: folder, env, stdio: ["ignore", "pipe", "pipe"] })
  running.push(child)
  let said = ""
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding("utf8").on("data", (part: string) => { said = (said + part).slice(-100_000) })
  for (const end = Date.now() + 5 * MINUTE; Date.now() < end; await setTimeout(200)) {
    if (await isReady(said)) return
    if (child.exitCode !== null || child.signalCode !== null) break
  }
  const lines = said.replace(/\x1b\[[0-9;]*m/g, "").split("\n").map((line) => line.trim()).filter((line) => line && !/^(at|Emitted) /.test(line))
  throw new NotSure(`The preview did not start: ${lines.findLast((line) => /error|✖|failed/i.test(line)) ?? lines.at(-1) ?? "it gave no answer."} If this names a file that you made or changed, correct that file in ${folder}. Then run the command again. To give the update up, run pnpm site:update drop.`)
}

async function stop(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return
  const ended = new Promise((resolve) => child.once("exit", resolve))
  // Convex takes its backend down with it on this signal.
  if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"])
  else child.kill("SIGINT")
  if (await Promise.race([ended.then(() => true), setTimeout(10_000, false, { ref: false })]) !== true) child.kill("SIGKILL")
}

/**
 * The owner looks at their own pages in the update. The copy gets its own Convex
 * backend on this computer, inside the work folder, with the content of the
 * development backend. That one is only read. Everything goes away afterwards.
 */
export const lookAtUpdate: Look = async ({ site, folder, private: temporary, print, ask }) => {
  const file = (name: string) => (existsSync(join(site, name)) ? readFileSync(join(site, name), "utf8") : null)
  const copy = join(folder, ".env.local")
  if (existsSync(copy) || existsSync(join(folder, ".convex"))) throw new NotSure(`${folder} has a backend that you made there. Take .env.local and .convex out of it, then run the command again.`)
  const running: ChildProcess[] = []
  // Ctrl-C reaches the programs of the copy too. This one stays until everything is cleaned up.
  let stopped = false
  const onStop = () => { stopped = true }
  process.on("SIGINT", onStop)
  mkdirSync(temporary, { recursive: true, mode: 0o700 })
  try {
    const [content, none] = [join(temporary, "content.zip"), join(temporary, "none.jsonl")]
    // A stopped pnpm dev is a wait, not an end. Each try reads .env.local again, and Convex writes over no file, also not over a part of one.
    for (let copied = false; !copied;) {
      print("Loading your pages into the preview…")
      rmSync(content, { force: true })
      const own = resolveDeployment({ processEnv: process.env, envLocalText: file(".env.local"), envText: file(".env") })
      if (!own.ok && own.kind) throw new NotSure("CONVEX_DEPLOYMENT in .env.local of your site names no development backend, and the preview takes your pages only from one. Set it to your development backend, then run the command again.")
      copied = own.ok && (await createConvexRunner(site, process.env, { timeout: 30 * MINUTE })(["export", "--include-file-storage", "--path", content], { stdin: "", convexDeployment: own.value })).code === 0
      if (!copied && (stopped || !isYes(await ask("The preview could not load your pages. Your site must be running for this, and your internet connection must work if your Convex backend is in the cloud.\n\n1. If pnpm dev is not running, start it in another terminal, in the folder of your site, and leave it running.\n2. Come back here and type y to try again, or n to stop.\n\nTry again? [y/N] ")))) throw new NotSure("The preview could not load your pages. Your site must be running for this, and your internet connection must work if your Convex backend is in the cloud. If pnpm dev is not running, start it in the folder of your site and leave it running. Then run the command again.")
    }

    // A browser keeps one login for each host name, whatever the port. So the copy never has the host name of the site.
    const host = devOrigin(process.env, `${file(".env") ?? ""}\n${file(".env.local") ?? ""}`).startsWith("http://127.0.0.1") ? "localhost" : "127.0.0.1"
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== "CI" && !/^(NEXT_PUBLIC_|CONVEX|VERCEL)/.test(name))) as NodeJS.ProcessEnv
    writeFileSync(copy, OURS, { mode: 0o600 })
    // With a file here Convex keeps the backend in this folder. Without one it can take a backend of the same name that another project left in the home folder.
    const place = join(folder, ".convex/local/default/config.json")
    mkdirSync(join(place, ".."), { recursive: true })
    writeFileSync(place, "{}")
    // Convex writes the same file itself, but only later: Git takes nothing from there.
    writeFileSync(join(folder, ".convex/.gitignore"), "/*\n")
    await begin(folder, [convexEntry(folder), "dev", "--typecheck", "disable"], { ...env, CONVEX_AGENT_MODE: "anonymous" }, running, (said) => /functions ready/i.test(said))
    const { deploymentName } = JSON.parse(readFileSync(place, "utf8")) as { deploymentName?: string }
    if (!deploymentName) throw new NotSure(`The preview did not get a backend of its own in ${folder}.`)

    const made = openUpdate(site)
    const generated = made.opened ? made.changed.filter((path) => path.startsWith("convex/_generated/")) : []
    if (generated.length > 0) {
      const settled = settleFiles(site, generated, true)
      if (!settled.opened) throw new NotSure(settled.reason)
      return "again"
    }

    writeFileSync(none, "")
    for (const args of [["--replace-all", "-y", content], ["--table", SENDS, "--replace", "-y", none]]) {
      const answer = await createConvexRunner(folder, env, { timeout: 30 * MINUTE })(["import", ...args], { stdin: "", convexDeployment: `anonymous:${deploymentName}` })
      if (answer.code !== 0) throw new NotSure(`${args.includes(SENDS) ? "The preview did not start, because the webhooks of your site could not be taken out of it. Run the command again. Convex says" : `Your pages do not fit into the update, so it is not installed. If a field of yours is named here, correct its block or content type in ${folder}, then run the command again. If not, run pnpm site:update drop to give the update up. Convex says`}: ${childError(answer)}`)
    }
    print("Starting the preview…")
    let origin = ""
    // Another program can take the port while the site starts. The start names the address when it has found the port free: until then an answer there is not ours.
    for (let port = 3100, left = 10; ; port++) try {
      port = await freePort(host, port)
      origin = `http://${host}:${port}`
      writeFileSync(copy, `${readFileSync(copy, "utf8").replace(/\nNEXT_PUBLIC_SITE_URL=.*/, "")}\nNEXT_PUBLIC_SITE_URL=${origin}\n`)
      await begin(folder, ["--import", "tsx", "scripts/start-next-dev.ts"], env, running, (said) => said.includes(origin) && fetch(origin, { redirect: "manual", signal: AbortSignal.timeout(2 * MINUTE) }).then(() => true, () => false))
      break
    } catch (error) {
      if (--left === 0 || !/already in use/.test(String(error))) throw error
    }
    print(`Open ${origin} and look at your pages. If the sign-in page appears, sign in again. This is a preview: a block that you correct in its Block editor comes into your site with the update. Pages, messages and settings that you change here do not, and no email is sent.`)
    return isYes(await ask("Is everything right? [y/N] ")) ? "yes" : "no"
  } catch (error) {
    if (stopped) return "no"
    throw error
  } finally {
    for (const child of running.reverse()) await stop(child)
    endLook(folder, temporary)
    process.off("SIGINT", onStop)
  }
}
