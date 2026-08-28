import { describe, expect, test } from "bun:test"
import plugin from "../src/tui"
import { btwOptions, resolveConfig, defaultConfig } from "../src/config"

describe("resolveConfig", () => {
  test("defaults to enabled when given nothing usable", () => {
    expect(resolveConfig(undefined)).toEqual({ enabled: true })
    expect(resolveConfig(null)).toEqual({ enabled: true })
    expect(resolveConfig("nonsense")).toEqual({ enabled: true })
    expect(resolveConfig({})).toEqual({ enabled: true })
    expect(defaultConfig).toEqual({ enabled: true })
  })

  test("honors an explicit enabled flag and ignores non-boolean values", () => {
    expect(resolveConfig({ enabled: false })).toEqual({ enabled: false })
    expect(resolveConfig({ enabled: true })).toEqual({ enabled: true })
    expect(resolveConfig({ enabled: "no" })).toEqual({ enabled: true })
  })
})

describe("btwOptions", () => {
  test("unwraps a nested { btw: {...} } options object", () => {
    expect(btwOptions({ btw: { enabled: false } })).toEqual({ enabled: false })
  })

  test("passes through a bare options object", () => {
    expect(btwOptions({ enabled: false })).toEqual({ enabled: false })
  })

  test("returns undefined for non-object input", () => {
    expect(btwOptions(undefined)).toBeUndefined()
    expect(btwOptions(null)).toBeUndefined()
    expect(btwOptions("x")).toBeUndefined()
  })

  test("nesting composes with resolveConfig both ways", () => {
    expect(resolveConfig(btwOptions({ btw: { enabled: false } }))).toEqual({ enabled: false })
    expect(resolveConfig(btwOptions({ enabled: false }))).toEqual({ enabled: false })
  })
})

describe("enabled:false", () => {
  test("does not register the TUI command", async () => {
    let registrations = 0
    const api = {
      keymap: {
        registerLayer: () => {
          registrations += 1
          return () => {}
        },
      },
    }

    await plugin.tui(api as never, { btw: { enabled: false } }, {} as never)
    expect(registrations).toBe(0)
  })
})
