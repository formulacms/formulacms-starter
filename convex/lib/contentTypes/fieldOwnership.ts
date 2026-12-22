/**
 * Descriptor shared fields that keep dedicated editor and mutation handling.
 *
 * Both the admin field fan and the Convex write seam consume this set so a
 * field cannot be rendered generically while the server still requires a
 * dedicated mutation argument. Empty since 2026-12-02: the post byline
 * (`authorIds`) and page tags (`tags`) left with the post type, so a factory
 * type may declare either name as an ordinary field.
 */
export const SYSTEM_OWNED_SHARED_FIELDS: ReadonlySet<string> = new Set<string>()
