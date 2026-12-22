export type NameHistoryReader = (type: string) => Promise<unknown>

export class BlockNameReservedError extends Error {
  readonly key = "nameReserved"
  constructor(readonly type: string) {
    super(`The name “${type}” was used by a block on your pages. Choose another name.`)
  }
}

export class BlockNameUnverifiedError extends Error {
  readonly key = "nameUnverified"
  constructor(readonly type: string) {
    super(`Could not check whether “${type}” was used before. Check your connection and sign-in, then try again.`)
  }
}

export function isBlockNameError(error: unknown) {
  return error instanceof BlockNameReservedError || error instanceof BlockNameUnverifiedError
}

export async function assertNameUnused(type: string, read?: NameHistoryReader) {
  let value: unknown
  try {
    value = await read?.(type)
  } catch {
    throw new BlockNameUnverifiedError(type)
  }
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new BlockNameUnverifiedError(type)
  const { complete, archived, hasHistory, usageCount } = value as Record<string, unknown>
  // An unfinished scan can return a positive sentinel, never proof of use.
  if (complete !== true || typeof archived !== "boolean" ||
      typeof hasHistory !== "boolean" || typeof usageCount !== "number" ||
      !Number.isSafeInteger(usageCount) || usageCount < 0)
    throw new BlockNameUnverifiedError(type)
  if (archived || hasHistory || usageCount !== 0)
    throw new BlockNameReservedError(type)
}
