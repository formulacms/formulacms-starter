/** The paste, the block name and the look. */
export type Paste = [code: string, name: string, look: "as-pasted" | "site-styles"]

export function validate(input: unknown): asserts input is Paste {
  if (!Array.isArray(input) || input.length !== 3 ||
    typeof input[0] !== "string" || typeof input[1] !== "string" ||
    !["as-pasted", "site-styles"].includes(input[2]))
    throw new Error("Invalid block preview input.")
}
