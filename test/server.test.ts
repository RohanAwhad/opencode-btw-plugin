import { describe, expect, test } from "bun:test"
import type { PluginInput } from "@opencode-ai/plugin"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import plugin from "../src/server"

type Call = { path?: { id: string }; body?: Record<string, unknown> }

const FORK_ID = "fork-1"
const CHILD_ID = "child-1"

function setup(forkAnswerParts: Array<Record<string, unknown>>) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "btw-server-test-"))
  const calls = {
    forks: [] as Call[],
    prompts: [] as Call[],
    creates: [] as Call[],
    deletes: [] as Call[],
    toasts: [] as Call[],
  }
  let childSeq = 0
  const client = {
    session: {
      fork: async (call: Call) => {
        calls.forks.push(call)
        return { data: { id: FORK_ID } }
      },
      prompt: async (call: Call) => {
        calls.prompts.push(call)
        // Only the fork prompt returns an assistant answer; the child display
        // prompt (noReply) returns nothing meaningful.
        if (call.path?.id === FORK_ID) return { data: { info: {}, parts: forkAnswerParts } }
        return { data: { info: {}, parts: [] } }
      },
      create: async (call: Call) => {
        calls.creates.push(call)
        childSeq += 1
        return { data: { id: childSeq === 1 ? CHILD_ID : `${CHILD_ID}-${childSeq}` } }
      },
      delete: async (call: Call) => {
        calls.deletes.push(call)
        return { data: true }
      },
    },
    tui: {
      showToast: async (call: Call) => {
        calls.toasts.push(call)
        return { data: true }
      },
    },
  }
  const input = { client, directory, worktree: directory } as unknown as PluginInput
  return { input, calls, directory }
}

function commandOutput(text = "btw literal") {
  return { parts: [{ type: "text", text }] } as { parts: Array<{ type: string; text: string }> }
}

async function runBtw(input: PluginInput, sessionID: string, argumentsText: string, output: unknown) {
  const hooks = await plugin.server(input, {})
  const command = hooks["command.execute.before"]
  if (!command) throw new Error("btw command hook not registered")
  await command({ command: "btw", sessionID, arguments: argumentsText }, output as Parameters<typeof command>[1])
  return hooks
}

describe("btw plugin — happy path", () => {
  test("forks, prompts tool-free, posts the answer to a child session, toasts, and deletes the fork", async () => {
    const { input, calls } = setup([{ type: "text", text: "42" }])
    const output = commandOutput()
    await runBtw(input, "s1", "what is 6 * 7?", output)

    // fork created from the current session
    expect(calls.forks).toHaveLength(1)
    expect(calls.forks[0]?.path).toEqual({ id: "s1" })

    // the fork prompt carries every invariant
    const forkPrompt = calls.prompts.find((p) => p.path?.id === FORK_ID)
    expect(forkPrompt).toBeDefined()
    const body = forkPrompt?.body as Record<string, unknown>
    // the fork prompt must NOT set noReply — we need the assistant's answer parts
    // back to extract the answer (noReply can return a response without them).
    expect(body.noReply).not.toBe(true)
    expect(body.system).toContain("NO tools")
    const tools = body.tools as Record<string, boolean>
    expect(tools.bash).toBe(false)
    expect(tools.read).toBe(false)
    expect(tools.webfetch).toBe(false)
    const forkParts = body.parts as Array<{ text: string }>
    expect(forkParts[0]?.text).toContain("<system-reminder>")
    expect(forkParts[0]?.text).toContain("what is 6 * 7?")

    // a child display session is created with the parent + title
    expect(calls.creates).toHaveLength(1)
    expect(calls.creates[0]?.body).toMatchObject({ parentID: "s1", title: "/btw answer" })

    // the answer is posted to the child (not the main session)
    const childPrompt = calls.prompts.find((p) => p.path?.id === CHILD_ID)
    expect(childPrompt).toBeDefined()
    const childParts = childPrompt?.body?.parts as Array<{ text: string }>
    expect(childParts[0]?.text).toContain("42")
    expect(childPrompt?.body?.noReply).toBe(true)

    // a pointer toast fires
    expect(calls.toasts).toHaveLength(1)
    expect((calls.toasts[0]?.body as Record<string, unknown>).variant).toBe("info")

    // the fork is always deleted
    expect(calls.deletes.some((d) => d.path?.id === FORK_ID)).toBe(true)

    // the answer NEVER leaks into the main conversation output
    expect(JSON.stringify(output.parts)).not.toContain("42")
    expect(JSON.stringify(output.parts)).not.toContain("<system-reminder>")
  })

  test("a repeat /btw on the same parent deletes the prior display child", async () => {
    const { input, calls } = setup([{ type: "text", text: "first" }])
    const hooks = await plugin.server(input, {})
    const command = hooks["command.execute.before"]
    if (!command) throw new Error("btw command hook not registered")

    await command({ command: "btw", sessionID: "s1", arguments: "q1" }, commandOutput() as Parameters<typeof command>[1])
    await command({ command: "btw", sessionID: "s1", arguments: "q2" }, commandOutput() as Parameters<typeof command>[1])

    // two children created, and the first child was deleted on the second run
    expect(calls.creates).toHaveLength(2)
    expect(calls.deletes.some((d) => d.path?.id === CHILD_ID)).toBe(true)

    // dispose deletes the still-tracked (second) child
    await hooks.dispose?.()
    expect(calls.deletes.some((d) => d.path?.id === `${CHILD_ID}-2`)).toBe(true)
  })
})

describe("btw plugin — error paths never touch main history", () => {
  test("empty question shows a usage toast and never forks", async () => {
    const { input, calls } = setup([{ type: "text", text: "unused" }])
    const output = commandOutput()
    await runBtw(input, "s1", "   ", output)

    expect(calls.forks).toHaveLength(0)
    expect(calls.creates).toHaveLength(0)
    expect(calls.toasts).toHaveLength(1)
    const toast = calls.toasts[0]?.body as Record<string, unknown>
    expect(toast.variant).toBe("warning")
    expect(String(toast.message)).toContain("Usage")
  })

  test("an SDK error is contained: no throw, warning toast with the message, fork still deleted", async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "btw-server-test-"))
    const deletes: Call[] = []
    const toasts: Call[] = []
    const client = {
      session: {
        fork: async () => ({ data: { id: FORK_ID } }),
        prompt: async () => {
          throw new Error("prompt boom (SDK 500)")
        },
        create: async () => ({ data: { id: CHILD_ID } }),
        delete: async (call: Call) => {
          deletes.push(call)
          return { data: true }
        },
      },
      tui: {
        showToast: async (call: Call) => {
          toasts.push(call)
          return { data: true }
        },
      },
    }
    const input = { client, directory, worktree: directory } as unknown as PluginInput
    const output = commandOutput()

    // (a) the hook must not propagate the SDK error
    await runBtw(input, "s1", "what is 6 * 7?", output)

    // (b) a warning toast carries the error message
    expect(toasts).toHaveLength(1)
    const toast = toasts[0]?.body as Record<string, unknown>
    expect(toast.variant).toBe("warning")
    expect(String(toast.message)).toContain("prompt boom (SDK 500)")

    // (c) the fork is still deleted in `finally` despite the throw
    expect(deletes.some((d) => d.path?.id === FORK_ID)).toBe(true)

    // nothing from the side channel reached the main output
    expect(JSON.stringify(output.parts)).not.toContain("prompt boom")
  })

  test("a tool attempt warns, creates no child, and still deletes the fork", async () => {
    const { input, calls } = setup([{ type: "tool", tool: "bash", callID: "c1", state: {} }])
    const output = commandOutput()
    await runBtw(input, "s1", "run ls for me", output)

    expect(calls.forks).toHaveLength(1)
    expect(calls.creates).toHaveLength(0)
    expect(calls.deletes.some((d) => d.path?.id === FORK_ID)).toBe(true)

    expect(calls.toasts).toHaveLength(1)
    const toast = calls.toasts[0]?.body as Record<string, unknown>
    expect(toast.variant).toBe("warning")
    expect(String(toast.message)).toContain("bash")

    // nothing from the side channel reached the main output
    expect(JSON.stringify(output.parts)).not.toContain("bash")
  })
})
