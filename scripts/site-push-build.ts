import { checkedCommand, pageBuildEnvironment, PAGES_BUILT, runCommand, type CommandRunner } from "./lib/site-push/process"
import { assertPushBuildTarget } from "./lib/site-push/target"

/** Invoked only by Convex deploy --cmd; its injected URL names the write target. */
export async function buildPushPages(
  root = process.cwd(), env = process.env, runner: CommandRunner = runCommand
): Promise<void> {
  assertPushBuildTarget(env)
  // Vercel prepares .vercel/output using the starter's webpack build script.
  // This is the only pages build. Convex pushes the backend after it returns.
  // `site:rollback` builds in a temporary checkout; the development values come from the folder of the owner.
  const buildEnv = await pageBuildEnvironment(env.FORMULACMS_ROLLBACK_ROOT || root, env, env.NEXT_PUBLIC_CONVEX_URL!, root)
  await checkedCommand(runner, "Production page build", "vercel", ["build", "--prod", "--yes"], { cwd: root, env: buildEnv })
  if (await checkedCommand(runner, "Git status", "git", ["status", "--porcelain", "--untracked-files=all"], { cwd: root, env })) {
    throw new Error("The build changed files of your site. Commit them, then run pnpm site:prod again.")
  }
}

if (process.argv[1]?.replaceAll("\\", "/").endsWith("/scripts/site-push-build.ts")) {
  buildPushPages().then(() => console.log(PAGES_BUILT)).catch((error: unknown) => {
    console.error(`The build of your pages failed: ${error instanceof Error ? error.message : "The build did not finish."}`)
    process.exitCode = 1
  })
}
