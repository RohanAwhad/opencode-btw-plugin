export type BtwConfig = {
  enabled: boolean
}

export const defaultConfig: BtwConfig = {
  enabled: true,
}

// Merge a raw options object (from opencode.jsonc plugin config) over the defaults.
// MVP has a single flag; model/context/display overrides are deferred.
export function resolveConfig(raw: unknown, base: BtwConfig = defaultConfig): BtwConfig {
  const merged: BtwConfig = { ...base }
  if (raw && typeof raw === "object") {
    const input = raw as Record<string, unknown>
    if (typeof input.enabled === "boolean") merged.enabled = input.enabled
  }
  return merged
}

// Plugin options may be passed as `{ btw: {...} }` or as the bare options object.
export function btwOptions(raw: unknown): unknown {
  if (!raw || typeof raw !== "object") return undefined
  const record = raw as Record<string, unknown>
  return record.btw ?? record
}
