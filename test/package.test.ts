import { describe, expect, test } from "bun:test"
import fs from "node:fs"
import path from "node:path"

describe("TUI package entrypoint", () => {
  test("declares only a TUI plugin target", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(import.meta.dir, "..", "package.json"), "utf8"))
    expect(manifest.main).toBeUndefined()
    expect(manifest.exports["./tui"]).toBe("./src/tui.ts")
    expect(manifest.exports["./server"]).toBeUndefined()
  })

  test("resolves the exported TUI module", async () => {
    const loaded = await import("opencode-btw-plugin/tui")
    expect(loaded.default.id).toBe("opencode-btw-plugin")
    expect(typeof loaded.default.tui).toBe("function")
    expect("server" in loaded.default).toBe(false)
  })

  test("documents the TUI config file and schema", () => {
    const example = fs.readFileSync(path.join(import.meta.dir, "..", "tui.example.jsonc"), "utf8")
    expect(example).toContain('"$schema": "https://opencode.ai/tui.json"')
    expect(example).toContain("/absolute/path/to/opencode-btw-plugin")
    expect(example).not.toContain('"command"')
  })
})
