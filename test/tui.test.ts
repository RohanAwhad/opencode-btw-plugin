import { describe, expect, test } from "bun:test"
import type { TuiDialogPromptProps, TuiPluginApi } from "@opencode-ai/plugin/tui"
import type { AnswerDialogProps, AnswerNavigation } from "../src/answer-dialog"
import plugin, { createTui } from "../src/tui"
import { wrapQuestion } from "../src/wrap"

type SdkCall = {
  parameters: Record<string, unknown>
  options?: Record<string, unknown>
}

type RegisteredCommand = {
  name: string
  slashName?: string
  run: () => void
}

type RegisteredLayer = {
  priority?: number
  commands?: RegisteredCommand[]
  bindings?: Array<{ key: string; cmd?: () => void }>
}

type SetupOptions = {
  answerParts?: Array<Record<string, unknown>>
  providerError?: unknown
  forkError?: Error
  forkPromptError?: Error
  answerDialogError?: Error
  toastError?: Error
  logError?: Error
  forkPromptGate?: Promise<void>
  forkGate?: Promise<void>
  deleteFailures?: number
  home?: boolean
}

function setup(options: SetupOptions = {}) {
  const calls = {
    forks: [] as SdkCall[],
    prompts: [] as SdkCall[],
    aborts: [] as SdkCall[],
    deletes: [] as SdkCall[],
    logs: [] as SdkCall[],
    toasts: [] as Array<Record<string, unknown>>,
    sizes: [] as string[],
    clears: 0,
    layers: [] as RegisteredLayer[],
    layerUnregisters: 0,
  }
  let forkSequence = 0
  let command: RegisteredCommand | undefined
  let dialogPrompt: TuiDialogPromptProps | undefined
  let answerDialog: AnswerDialogProps | undefined
  let dispose: (() => void | Promise<void>) | undefined
  let dialogOnClose: (() => void) | undefined
  let deleteFailures = options.deleteFailures ?? 0
  const lifecycle = new AbortController()

  const waitForGate = (gate: Promise<void>, sdkOptions: Record<string, unknown>) => {
    const signal = sdkOptions.signal as AbortSignal | undefined
    if (!signal) return gate
    return Promise.race([
      gate,
      new Promise<void>((_, reject) => {
        signal.addEventListener("abort", () => reject(new Error("request aborted")), { once: true })
      }),
    ])
  }

  const client = {
    app: {
      log: async (parameters: Record<string, unknown>, sdkOptions: Record<string, unknown>) => {
        calls.logs.push({ parameters, options: sdkOptions })
        if (options.logError) throw options.logError
        return { data: true }
      },
    },
    session: {
      fork: async (parameters: Record<string, unknown>, sdkOptions: Record<string, unknown>) => {
        calls.forks.push({ parameters, options: sdkOptions })
        if (options.forkGate) await waitForGate(options.forkGate, sdkOptions)
        if (options.forkError) throw options.forkError
        forkSequence += 1
        return { data: { id: `fork-${forkSequence}` } }
      },
      prompt: async (parameters: Record<string, unknown>, sdkOptions: Record<string, unknown>) => {
        calls.prompts.push({ parameters, options: sdkOptions })
        if ((sdkOptions.signal as AbortSignal | undefined)?.aborted) throw new Error("request aborted")
        const sessionID = String(parameters.sessionID)
        if (sessionID.startsWith("fork-")) {
          if (options.forkPromptGate && sessionID === "fork-1") await waitForGate(options.forkPromptGate, sdkOptions)
          if (options.forkPromptError) throw options.forkPromptError
          return {
            data: {
              info: { error: options.providerError },
              parts: options.answerParts ?? [{ type: "text", text: "42" }],
            },
          }
        }
        throw new Error(`unexpected prompt for ${sessionID}`)
      },
      delete: async (parameters: Record<string, unknown>, sdkOptions: Record<string, unknown>) => {
        calls.deletes.push({ parameters, options: sdkOptions })
        if (deleteFailures > 0) {
          deleteFailures -= 1
          throw new Error("delete failed")
        }
        return { data: true }
      },
      abort: async (parameters: Record<string, unknown>, sdkOptions: Record<string, unknown>) => {
        calls.aborts.push({ parameters, options: sdkOptions })
        return { data: true }
      },
    },
  }

  const api = {
    client,
    renderer: { height: 24 },
    theme: { current: { text: {}, textMuted: {} } },
    route: { current: options.home ? { name: "home" } : { name: "session", params: { sessionID: "parent-1" } } },
    keymap: {
      registerLayer: (layer: RegisteredLayer) => {
        calls.layers.push(layer)
        if (layer.commands?.[0]) command = layer.commands[0]
        return () => {
          calls.layerUnregisters += 1
        }
      },
    },
    ui: {
      toast: (toast: Record<string, unknown>) => {
        calls.toasts.push(toast)
        if (options.toastError) throw options.toastError
      },
      DialogPrompt: (props: TuiDialogPromptProps) => {
        dialogPrompt = props
        return {}
      },
      dialog: {
        setSize: (size: string) => {
          calls.sizes.push(size)
        },
        replace: (render: () => unknown, onClose?: () => void) => {
          dialogOnClose?.()
          dialogOnClose = onClose
          render()
        },
        clear: () => {
          calls.clears += 1
          dialogOnClose?.()
          dialogOnClose = undefined
        },
      },
    },
    lifecycle: {
      signal: lifecycle.signal,
      onDispose: (fn: () => void | Promise<void>) => {
        dispose = fn
        return () => {}
      },
    },
  } as unknown as TuiPluginApi
  const testTui = createTui({
    renderAnswer: (props) => {
      if (options.answerDialogError) throw options.answerDialogError
      answerDialog = props
      const navigation: AnswerNavigation = {
        up: () => {},
        down: () => {},
        pageUp: () => {},
        pageDown: () => {},
        home: () => {},
        end: () => {},
      }
      props.onNavigationReady?.(navigation)
      return {} as never
    },
    wait: async () => {},
  })

  const initialize = async (pluginOptions: Record<string, unknown> = {}) => {
    await testTui(api, pluginOptions, {} as never)
  }
  const run = async (question: string) => {
    command?.run()
    const result = dialogPrompt?.onConfirm?.(question)
    await (result as unknown as Promise<void> | undefined)
  }

  return {
    calls,
    get command() {
      return command
    },
    get dialogPrompt() {
      return dialogPrompt
    },
    get answerDialog() {
      return answerDialog
    },
    initialize,
    run,
    dispose: async () => {
      lifecycle.abort()
      await dispose?.()
    },
    replaceWithExternalDialog: () => {
      dialogOnClose?.()
      dialogOnClose = undefined
    },
  }
}

describe("btw TUI plugin", () => {
  test("registers a TUI slash command and never exposes a server hook", async () => {
    const harness = setup()
    await harness.initialize()

    expect("server" in plugin).toBe(false)
    expect(harness.command?.name).toBe("btw.ask")
    expect(harness.command?.slashName).toBe("btw")
  })

  test("forks tool-free, displays an answer dialog, and never prompts the parent", async () => {
    const harness = setup()
    await harness.initialize()
    await harness.run("what is 6 * 7?")

    expect(harness.calls.forks).toHaveLength(1)
    expect(harness.calls.forks[0]).toMatchObject({
      parameters: { sessionID: "parent-1" },
      options: { throwOnError: true },
    })

    const forkPrompt = harness.calls.prompts.find((call) => call.parameters.sessionID === "fork-1")
    expect(forkPrompt?.parameters.tools).toEqual({ "*": false })
    expect(forkPrompt?.parameters.noReply).not.toBe(true)
    expect(forkPrompt?.parameters.system).toEqual(expect.stringContaining("NO tools"))
    expect(forkPrompt?.parameters.parts).toEqual([
      { type: "text", text: wrapQuestion("what is 6 * 7?") },
    ])
    expect(forkPrompt?.options).toMatchObject({ throwOnError: true })

    expect(harness.calls.prompts.some((call) => call.parameters.sessionID === "parent-1")).toBe(false)
    expect(harness.answerDialog?.question).toBe("what is 6 * 7?")
    expect(harness.answerDialog?.answer).toBe("42")
    expect(harness.calls.sizes.at(-1)).toBe("large")
    const navigationLayer = harness.calls.layers.find((layer) => layer.priority === 2000)
    expect(navigationLayer?.bindings?.map((binding) => binding.key)).toEqual([
      "up",
      "down",
      "pageup",
      "pagedown",
      "home",
      "end",
    ])
    expect(harness.calls.deletes.some((call) => call.parameters.sessionID === "fork-1")).toBe(true)
  })

  test("reopening /btw removes the previous answer navigation layer", async () => {
    const harness = setup()
    await harness.initialize()
    await harness.run("first")
    expect(harness.calls.layers.some((layer) => layer.priority === 2000)).toBe(true)

    harness.command?.run()
    expect(harness.calls.layerUnregisters).toBe(1)
  })

  test("rejects overlapping requests without replacing the pending answer", async () => {
    let releaseFirst!: () => void
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })
    const harness = setup({ forkPromptGate: gate })
    await harness.initialize()

    const first = harness.run("first")
    await Promise.resolve()
    const second = harness.run("second")
    await Promise.resolve()
    expect(harness.calls.forks).toHaveLength(1)

    releaseFirst()
    await Promise.all([first, second])
    expect(harness.calls.forks).toHaveLength(1)
    expect(harness.answerDialog?.answer).toBe("42")
    expect(harness.calls.toasts.at(-1)?.message).toContain("already in progress")
  })

  test("an open prompt cannot start work after plugin disposal", async () => {
    const harness = setup()
    await harness.initialize()
    harness.command?.run()
    const confirm = harness.dialogPrompt?.onConfirm
    await harness.dispose()
    const sizes = harness.calls.sizes.length
    const result = confirm?.("too late")
    await (result as unknown as Promise<void> | undefined)

    expect(harness.calls.forks).toHaveLength(0)
    expect(harness.calls.sizes).toHaveLength(sizes)
  })

  test("a retained command callback cannot open a dialog after disposal", async () => {
    const harness = setup()
    await harness.initialize()
    await harness.dispose()
    harness.command?.run()

    expect(harness.dialogPrompt).toBeUndefined()
  })

  test("disposal aborts and deletes an in-flight fork without waiting for its prompt", async () => {
    let releasePrompt!: () => void
    const gate = new Promise<void>((resolve) => {
      releasePrompt = resolve
    })
    const harness = setup({ forkPromptGate: gate })
    await harness.initialize()
    const request = harness.run("question")
    await Promise.resolve()
    await harness.dispose()

    expect(harness.calls.aborts[0]?.parameters).toEqual({ sessionID: "fork-1" })
    expect(harness.calls.deletes.some((call) => call.parameters.sessionID === "fork-1")).toBe(true)
    releasePrompt()
    await request
  })

  test("a fork response arriving after disposal is still deleted", async () => {
    let releaseFork!: () => void
    const gate = new Promise<void>((resolve) => {
      releaseFork = resolve
    })
    const harness = setup({ forkGate: gate })
    await harness.initialize()
    const request = harness.run("question")
    await Promise.resolve()
    await harness.dispose()
    releaseFork()
    await request

    expect(harness.calls.forks).toHaveLength(1)
    expect(harness.calls.deletes.some((call) => call.parameters.sessionID === "fork-1")).toBe(true)
  })

  test("an answer does not replace a dialog opened while the side request runs", async () => {
    let releasePrompt!: () => void
    const gate = new Promise<void>((resolve) => {
      releasePrompt = resolve
    })
    const harness = setup({ forkPromptGate: gate })
    await harness.initialize()
    const request = harness.run("question")
    await Promise.resolve()
    harness.replaceWithExternalDialog()
    releasePrompt()
    await request

    expect(harness.answerDialog).toBeUndefined()
    expect(harness.calls.aborts.some((call) => call.parameters.sessionID === "fork-1")).toBe(true)
    expect(harness.calls.logs.some((call) => call.parameters.message === "cancelled")).toBe(true)
  })

  test("closing the busy dialog before fork creation returns prevents prompting", async () => {
    let releaseFork!: () => void
    const gate = new Promise<void>((resolve) => {
      releaseFork = resolve
    })
    const harness = setup({ forkGate: gate })
    await harness.initialize()
    const request = harness.run("question")
    await Promise.resolve()
    harness.replaceWithExternalDialog()
    releaseFork()
    await request

    expect(harness.calls.prompts).toHaveLength(0)
    expect(harness.calls.logs.some((call) => call.parameters.message === "answer")).toBe(false)
    expect(harness.calls.deletes.some((call) => call.parameters.sessionID === "fork-1")).toBe(true)
  })

  test("disposal does not clear a dialog the plugin does not own", async () => {
    const harness = setup()
    await harness.initialize()
    await harness.dispose()
    expect(harness.calls.clears).toBe(0)
  })
})

describe("btw failure isolation", () => {
  test("an empty question warns without creating a fork", async () => {
    const harness = setup()
    await harness.initialize()
    await harness.run("   ")

    expect(harness.calls.forks).toHaveLength(0)
    expect(harness.calls.toasts.at(-1)?.variant).toBe("warning")
    expect(harness.dialogPrompt?.busy).not.toBe(true)
  })

  test("SDK failures become warnings and do not reject the command", async () => {
    const harness = setup({ forkError: new Error("fork HTTP 500") })
    await harness.initialize()
    await harness.run("question")

    expect(harness.calls.forks[0]?.options).toMatchObject({ throwOnError: true })
    expect(harness.calls.toasts.at(-1)?.message).toContain("fork HTTP 500")
  })

  test("provider errors reject the answer and still delete the fork", async () => {
    const harness = setup({ providerError: { name: "APIError", data: { message: "provider rejected request" } } })
    await harness.initialize()
    await harness.run("question")

    expect(harness.calls.toasts.at(-1)?.message).toContain("provider rejected request")
    expect(harness.calls.deletes.some((call) => call.parameters.sessionID === "fork-1")).toBe(true)
  })

  test("a rejected fork prompt warns and still deletes the fork", async () => {
    const harness = setup({ forkPromptError: new Error("prompt HTTP 500") })
    await harness.initialize()
    await harness.run("question")

    expect(harness.answerDialog).toBeUndefined()
    expect(harness.calls.toasts.at(-1)?.message).toContain("prompt HTTP 500")
    expect(harness.calls.deletes.some((call) => call.parameters.sessionID === "fork-1")).toBe(true)
  })

  test("a tool attempt warns without displaying an answer and deletes the fork", async () => {
    const harness = setup({ answerParts: [{ type: "tool", tool: "bash", callID: "call-1", state: {} }] })
    await harness.initialize()
    await harness.run("run a command")

    expect(harness.answerDialog).toBeUndefined()
    expect(harness.calls.toasts.at(-1)?.message).toContain("bash")
    expect(harness.calls.deletes.some((call) => call.parameters.sessionID === "fork-1")).toBe(true)
  })

  test("an empty model response warns and deletes the fork", async () => {
    const harness = setup({ answerParts: [] })
    await harness.initialize()
    await harness.run("question")

    expect(harness.answerDialog).toBeUndefined()
    expect(harness.calls.toasts.at(-1)?.message).toContain("No response")
    expect(harness.calls.deletes.some((call) => call.parameters.sessionID === "fork-1")).toBe(true)
  })

  test("a failed fork deletion is retained and retried during disposal", async () => {
    const harness = setup({ deleteFailures: 1 })
    await harness.initialize()
    await harness.run("question")
    await harness.dispose()

    expect(harness.calls.deletes.filter((call) => call.parameters.sessionID === "fork-1")).toHaveLength(2)
  })

  test("repeated bounded deletion failures do not reject disposal", async () => {
    const harness = setup({ deleteFailures: 2 })
    await harness.initialize()
    await harness.run("question")
    await expect(harness.dispose()).resolves.toBeUndefined()

    const deletes = harness.calls.deletes.filter((call) => call.parameters.sessionID === "fork-1")
    expect(deletes).toHaveLength(2)
    expect(deletes.at(-1)?.options?.signal).toBeInstanceOf(AbortSignal)
  })

  test("a failed answer dialog becomes a warning without rejecting", async () => {
    const harness = setup({ answerDialogError: new Error("dialog failed") })
    await harness.initialize()
    await harness.run("question")

    expect(harness.calls.toasts.at(-1)?.message).toContain("could not be displayed")
    expect(harness.calls.deletes.some((call) => call.parameters.sessionID === "fork-1")).toBe(true)
  })

  test("logging and toast failures never reject command handling", async () => {
    const harness = setup({ logError: new Error("log unavailable"), toastError: new Error("toast unavailable") })
    await harness.initialize()
    await expect(harness.run("question")).resolves.toBeUndefined()
    expect(harness.calls.deletes.some((call) => call.parameters.sessionID === "fork-1")).toBe(true)
  })

  test("a failing no-session toast does not reject command dispatch", async () => {
    const harness = setup({ home: true, toastError: new Error("toast unavailable") })
    await harness.initialize()
    expect(() => harness.command?.run()).not.toThrow()
    expect(harness.calls.forks).toHaveLength(0)
  })
})
