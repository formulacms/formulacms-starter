import { createSampleBlock } from "@/lib/blocks/sample"
import { type SampleField, type SampleValues } from "./sim-sample-state"

export const SAMPLE_PRESETS = [{ key: "default", label: "Sample" }] as const
export type SamplePreset = "default"

/** One definition-owned sample per block and content language, formatting intact. */
export function buildSamplePresets(type: string, fields: SampleField[], locale = "en"): Record<SamplePreset, SampleValues> {
  const sample = createSampleBlock(type as Parameters<typeof createSampleBlock>[0], { locale })
  return { default: Object.fromEntries(fields.flatMap((field) => {
    let value: unknown = sample
    for (const key of field.path.split(".")) value = (value as Record<string, unknown> | undefined)?.[key]
    return typeof value === "string" ? [[field.path, value]] : []
  })) }
}
