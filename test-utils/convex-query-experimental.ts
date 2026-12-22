import { getFunctionName } from "convex/server"

type ConvexReactMock = { useQuery: (...args: never[]) => unknown }

/**
 * Adds Convex's object-form `useQuery_experimental` to a `convex/react` mock,
 * derived from the file's own `useQuery` mock. As in the real client, a thrown
 * query (or an Error answer) becomes `status: "error"`, `undefined` and `"skip"` are pending, and an
 * unchanged answer keeps its identity. A mock's own `useQuery_experimental`
 * wins. Use: `vi.mock("convex/react", async () =>
 * (await import("@/test-utils/convex-query-experimental")).withQueryExperimental({ ... }))`.
 */
export function withQueryExperimental<Mock extends ConvexReactMock>(mock: Mock) {
  const answers = new Map<string, { json: string; data: unknown }>()
  return {
    useQuery_experimental({ query, args }: { query: unknown; args: unknown }) {
      let data: unknown
      try {
        data = (mock.useQuery as (query: unknown, args: unknown) => unknown)(
          query,
          args
        )
      } catch (error) {
        return { status: "error", error }
      }
      // A `useQueries` style mock answers a failed read with its Error.
      if (data instanceof Error) return { status: "error", error: data }
      if (args === "skip" || data === undefined) return { status: "pending" }
      const key = `${getFunctionName(query as never)}:${JSON.stringify(args)}`
      const json = JSON.stringify(data)
      const known = answers.get(key)
      if (known?.json === json) return { status: "success", data: known.data }
      answers.set(key, { json, data })
      return { status: "success", data }
    },
    ...mock,
  }
}
