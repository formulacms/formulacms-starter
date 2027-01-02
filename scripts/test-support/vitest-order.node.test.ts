import { join } from "node:path"
import { expect, test } from "vitest"
import type { TestSpecification, Vitest } from "vitest/node"

import config from "../../vitest.config"

const root = process.cwd()
const Sequencer = config.test!.sequence!.sequencer!

const file = (project: string, path: string) =>
  ({
    moduleId: join(root, path),
    project: {
      name: project,
      config: { isolate: true, sequence: { groupOrder: 0 } },
    },
  }) as unknown as TestSpecification

/** The order of the files for the times and sizes that Vitest kept, by `project:path`. */
async function order(
  files: TestSpecification[],
  seconds: Record<string, number>,
  sizes: Record<string, number>
) {
  const sequencer = new Sequencer({
    config: { root },
    cache: {
      getFileTestResults: (key: string) =>
        key in seconds
          ? { duration: seconds[key] * 1000, failed: false }
          : undefined,
      getFileStats: (key: string) =>
        key in sizes ? { size: sizes[key] } : undefined,
    },
  } as unknown as Vitest)
  return (await sequencer.sort(files)).map(({ moduleId }) =>
    moduleId.slice(root.length + 1)
  )
}

const files = [
  file("dom", "a.test.tsx"),
  file("dom", "b.test.tsx"),
  file("dom", "c.test.tsx"),
  file("node", "d.node.test.ts"),
  file("node", "e.node.test.ts"),
]

// Real case: the full check runs again with the times of the run before it.
test("the two longest files of all projects start first, the others in Vitest's order", async () => {
  const times = {
    "dom:a.test.tsx": 2,
    "dom:b.test.tsx": 30,
    "dom:c.test.tsx": 60,
    "node:d.node.test.ts": 40,
    "node:e.node.test.ts": 370,
  }
  expect(await order(files, times, {})).toEqual([
    "e.node.test.ts",
    "c.test.tsx",
    "b.test.tsx",
    "a.test.tsx",
    "d.node.test.ts",
  ])
})

// Real case: a new clone, or the site of an owner, has no earlier run.
test("without an earlier run the order is Vitest's own: by project, then by size", async () => {
  const sizes = {
    "dom:a.test.tsx": 1,
    "dom:b.test.tsx": 2,
    "dom:c.test.tsx": 3,
    "node:d.node.test.ts": 4,
    "node:e.node.test.ts": 5,
  }
  expect(await order(files, {}, sizes)).toEqual([
    "c.test.tsx",
    "b.test.tsx",
    "a.test.tsx",
    "e.node.test.ts",
    "d.node.test.ts",
  ])
})
