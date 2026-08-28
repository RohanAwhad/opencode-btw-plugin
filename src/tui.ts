import type { TuiPlugin, TuiPluginModule } from "@opencode-ai/plugin/tui"
import { askSideQuestion, notifySafely, safeDelete, type Notify, type ShowAnswer } from "./btw"
import { btwOptions, resolveConfig } from "./config"
import { BtwLogger } from "./log"

const tui: TuiPlugin = async (api, options) => {
  const config = resolveConfig(btwOptions(options))
  if (!config.enabled) return

  const logger = new BtwLogger(api.client)
  const activeForks = new Set<string>()
  let pending: Promise<void> | undefined
  let dialogOwned = false
  let disposed = false
  const replaceDialog = (render: () => ReturnType<typeof api.ui.DialogPrompt>, size: "medium" | "large") => {
    api.ui.dialog.replace(render, () => {
      dialogOwned = false
    })
    dialogOwned = true
    api.ui.dialog.setSize(size)
  }
  const clearDialog = () => {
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
  const showAnswer: ShowAnswer = (question, answer) => {
    if (disposed || !dialogOwned) return
    const DialogAlert = api.ui.DialogAlert
    replaceDialog(
      () =>
        DialogAlert({
          title: `/btw ${question}`,
          message: answer,
          onConfirm: clearDialog,
        }),
      "large",
    )
  }

  const enqueue = (sessionID: string, question: string): Promise<void> => {
    if (disposed) return Promise.resolve()
    if (pending) return pending
    const next = askSideQuestion(
      api.client,
      sessionID,
      question,
      activeForks,
      api.lifecycle.signal,
      logger,
      notify,
      showAnswer,
    )
      .finally(() => {
        if (pending === next) pending = undefined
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
            replaceDialog(
              () =>
                DialogPrompt({
                  title: "Ask /btw",
                  value,
                  busy: true,
                  busyText: "Answering side question...",
                }),
              "medium",
            )
            return enqueue(sessionID, value)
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
      await Promise.race([pending, new Promise<void>((resolve) => setTimeout(resolve, 2500))])
    }
    const remainingForks = [...activeForks]
    await Promise.allSettled(
      remainingForks.map(async (sessionID) => {
        if (await safeDelete(api.client, sessionID, logger, AbortSignal.timeout(1000))) activeForks.delete(sessionID)
      }),
    )
  })
}

const plugin: TuiPluginModule & { id: string } = {
  id: "opencode-btw-plugin",
  tui,
}

export default plugin
