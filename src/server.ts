import type { Hooks, Plugin, PluginModule } from "@opencode-ai/plugin"
import { resolveConfig, btwOptions } from "./config"
import { BtwLogger } from "./log"
import { askSideQuestion, safeDelete, suppressMainTurn } from "./btw"

const server: Plugin = async (input, options) => {
  const config = resolveConfig(btwOptions(options))
  const logger = new BtwLogger(input.directory)
  // parentSessionID -> last display childID, so a repeat /btw can clean up the
  // prior child and `dispose` can delete any that are still tracked.
  const lastChild = new Map<string, string>()
  logger.log("info", { event: "init", enabled: config.enabled })

  const hooks: Hooks = {
    dispose: async () => {
      for (const childID of lastChild.values()) await safeDelete(input.client, childID, logger)
      lastChild.clear()
    },
    "command.execute.before": async ({ command, sessionID, arguments: argumentsText }, output) => {
      if (command !== "btw" || !config.enabled) return
      // Suppress the literal "/btw ..." turn in the main conversation, then handle
      // the side question entirely out-of-band.
      suppressMainTurn(output.parts)
      await askSideQuestion(input.client, sessionID, argumentsText.trim(), config, lastChild, logger)
    },
  }

  return hooks
}

const plugin: PluginModule = {
  id: "opencode-btw-plugin",
  server,
}

export default plugin
