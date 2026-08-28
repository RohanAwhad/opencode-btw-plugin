import type { TuiPlugin, TuiPluginModule } from "@opencode-ai/plugin/tui"
import { AnswerDialog, type AnswerDialogProps, type AnswerNavigation } from "./answer-dialog"
import { askSideQuestion, notifySafely, safeDelete, type Notify, type ShowAnswer } from "./btw"
import { btwOptions, resolveConfig } from "./config"
import { BtwLogger } from "./log"

type TuiDependencies = {
  renderAnswer?: (props: AnswerDialogProps) => ReturnType<typeof AnswerDialog>
  wait?: (milliseconds: number) => Promise<void>
}

export function createTui(dependencies: TuiDependencies = {}): TuiPlugin {
  const renderAnswer = dependencies.renderAnswer ?? AnswerDialog
  const wait =
    dependencies.wait ?? ((milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds)))

  return async (api, options) => {
  const config = resolveConfig(btwOptions(options))
  if (!config.enabled) return

  const logger = new BtwLogger(api.client)
  const activeForks = new Set<string>()
  let pending: Promise<void> | undefined
  let requestAbort: AbortController | undefined
  let unregisterAnswerKeys: (() => void) | undefined
  let dialogOwned = false
  let dialogToken: symbol | undefined
  let disposed = false
  const cancelRequest = () => {
    if (!requestAbort || requestAbort.signal.aborted) return
    requestAbort.abort()
    logger.log("info", { event: "cancelled" })
    for (const sessionID of activeForks) {
      void api.client.session
        .abort({ sessionID }, { throwOnError: true, signal: AbortSignal.timeout(1000) })
        .catch(() => {})
    }
  }
  const replaceDialog = (
    render: () => ReturnType<typeof api.ui.DialogPrompt>,
    size: "medium" | "large",
    onExternalClose?: () => void,
  ) => {
    unregisterAnswerKeys?.()
    unregisterAnswerKeys = undefined
    const token = Symbol()
    dialogToken = token
    api.ui.dialog.replace(render, () => {
      if (dialogToken !== token) return
      dialogToken = undefined
      dialogOwned = false
      onExternalClose?.()
    })
    dialogOwned = true
    api.ui.dialog.setSize(size)
  }
  const clearDialog = () => {
    unregisterAnswerKeys?.()
    unregisterAnswerKeys = undefined
    dialogToken = undefined
    dialogOwned = false
    api.ui.dialog.clear()
  }
  const toast: Notify = (message, variant) => {
    api.ui.toast({ title: "/btw", message, variant, duration: 8000 })
  }
  const notify: Notify = (message, variant) => {
    if (disposed) return
    if (variant === "warning" && dialogOwned) clearDialog()
    toast(message, variant)
  }
  const registerAnswerNavigation = (navigation: AnswerNavigation) => {
    unregisterAnswerKeys?.()
    unregisterAnswerKeys = api.keymap.registerLayer({
      priority: 2000,
      bindings: [
        { key: "up", cmd: navigation.up },
        { key: "down", cmd: navigation.down },
        { key: "pageup", cmd: navigation.pageUp },
        { key: "pagedown", cmd: navigation.pageDown },
        { key: "home", cmd: navigation.home },
        { key: "end", cmd: navigation.end },
      ],
    })
  }
  const showAnswer: ShowAnswer = (question, answer) => {
    if (disposed || !dialogOwned) return
    replaceDialog(
      () =>
        renderAnswer({
          question,
          answer,
          text: api.theme.current.text,
          textMuted: api.theme.current.textMuted,
          onClose: clearDialog,
          onNavigationReady: registerAnswerNavigation,
        }),
      "large",
      () => {
        unregisterAnswerKeys?.()
        unregisterAnswerKeys = undefined
      },
    )
  }

  const enqueue = (sessionID: string, question: string): Promise<void> => {
    if (disposed) return Promise.resolve()
    if (pending) return pending
    const controller = new AbortController()
    requestAbort = controller
    const next = askSideQuestion(
      api.client,
      sessionID,
      question,
      activeForks,
      AbortSignal.any([api.lifecycle.signal, controller.signal]),
      logger,
      notify,
      showAnswer,
    )
      .finally(() => {
        if (pending === next) {
          pending = undefined
          requestAbort = undefined
        }
      })
    pending = next
    return next
  }

  const openQuestionDialog = () => {
    if (disposed) return
    if (pending) {
      notifySafely(toast, logger, "A /btw question is already in progress.", "warning")
      return
    }
    const route = api.route.current
    const sessionID = "params" in route ? route.params?.sessionID : undefined
    if (route.name !== "session" || typeof sessionID !== "string") {
      notifySafely(toast, logger, "Open a session before using /btw.", "warning")
      return
    }

    const DialogPrompt = api.ui.DialogPrompt
    replaceDialog(
      () =>
        DialogPrompt({
          title: "Ask /btw",
          placeholder: "Question about the current conversation",
          onConfirm: (question: string) => {
            if (disposed) return
            const value = question.trim()
            if (!value) {
              clearDialog()
              notifySafely(toast, logger, "Enter a question for /btw.", "warning")
              return
            }
            const request = enqueue(sessionID, value)
            replaceDialog(
              () =>
                DialogPrompt({
                  title: "Ask /btw",
                  value,
                  busy: true,
                  busyText: "Answering side question...",
                }),
              "medium",
              cancelRequest,
            )
            return request
          },
          onCancel: clearDialog,
        }),
      "medium",
    )
  }

  const unregister = api.keymap.registerLayer({
    commands: [
      {
        namespace: "palette",
        name: "btw.ask",
        title: "Ask a side question",
        desc: "Ask about the current conversation without adding a parent turn",
        category: "Plugin",
        slashName: "btw",
        run: openQuestionDialog,
      },
    ],
  })

  logger.log("info", { event: "init", enabled: true })
  api.lifecycle.onDispose(async () => {
    disposed = true
    unregister()
    if (dialogOwned) clearDialog()

    const runningForks = [...activeForks]
    await Promise.allSettled(
      runningForks.map((sessionID) =>
        api.client.session.abort(
          { sessionID },
          { throwOnError: true, signal: AbortSignal.timeout(1000) },
        ),
      ),
    )
    if (pending) {
      await Promise.race([pending, wait(2500)])
    }
    const remainingForks = [...activeForks]
    await Promise.allSettled(
      remainingForks.map(async (sessionID) => {
        if (await safeDelete(api.client, sessionID, logger, AbortSignal.timeout(1000))) activeForks.delete(sessionID)
      }),
    )
  })
  }
}

const tui = createTui()

const plugin: TuiPluginModule & { id: string } = {
  id: "opencode-btw-plugin",
  tui,
}

export default plugin
