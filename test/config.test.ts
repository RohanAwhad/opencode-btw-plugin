import { describe, expect, test } from "bun:test"
import type { PluginInput } from "@opencode-ai/plugin"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import plugin from "../src/server"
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
    // non-boolean enabled falls back to the base default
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

describe("enabled:false short-circuits the command hook", () => {
  test("the btw hook returns without forking and never touches the output", async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "btw-config-test-"))
    let forks = 0
    let toasts = 0
    const client = {
      session: {
        fork: async () => {
          forks += 1
          return { data: { id: "fork-1" } }
        },
        prompt: async () => ({ data: { info: {}, parts: [] } }),
        create: async () => ({ data: { id: "child-1" } }),
        delete: async () => ({ data: true }),
      },
      tui: {
        showToast: async () => {
          toasts += 1
          return { data: true }
        },
      },
    }
    const input = { client, directory, worktree: directory } as unknown as PluginInput

    const hooks = await plugin.server(input, { btw: { enabled: false } })
    const command = hooks["command.execute.before"]
    if (!command) throw new Error("btw command hook not registered")

    const output = { parts: [{ type: "text", text: "btw literal" }] }
    await command(
      { command: "btw", sessionID: "s1", arguments: "what is 6 * 7?" },
      output as Parameters<typeof command>[1],
    )

    // disabled: no side channel at all, and the main turn is left untouched
    expect(forks).toBe(0)
    expect(toasts).toBe(0)
    expect(output.parts).toEqual([{ type: "text", text: "btw literal" }])
  })
})
