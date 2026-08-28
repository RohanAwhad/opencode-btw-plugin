import type { Part } from "@opencode-ai/sdk"
import type { PluginInput } from "@opencode-ai/plugin"
import type { BtwConfig } from "./config"
import type { BtwLogger } from "./log"
import { wrapQuestion } from "./wrap"

export type OpencodeClient = PluginInput["client"]

// Discriminated result of a single side question. api_error is produced at the
// call site when an SDK call throws; the other kinds come from extractAnswer.
export type SideQuestionResult =
  | { kind: "answer"; text: string }
  | { kind: "empty_question" }
  | { kind: "no_response" }
  | { kind: "tool_attempt"; toolName: string }
  | { kind: "api_error"; message: string }

type AnswerTextPart = Extract<Part, { type: "text" }>
type AnswerToolPart = Extract<Part, { type: "tool" }>

const BTW_CHILD_TITLE = "/btw answer"
const SUCCESS_MESSAGE = `Side answer posted to "${BTW_CHILD_TITLE}" — open it via /session.`
const USAGE_MESSAGE = "Usage: /btw <your question>"

// Defense-in-depth #1: explicitly deny every known built-in tool id. An empty
// override map (`tools: {}`) keeps defaults enabled, so the ids must be listed.
export const NO_TOOLS: Record<string, boolean> = {
  bash: false,
  edit: false,
  write: false,
  read: false,
  grep: false,
  glob: false,
  list: false,
  webfetch: false,
  task: false,
  todowrite: false,
  todoread: false,
  patch: false,
}

// Defense-in-depth #2: an explicit-rule system string. Backstops the deny-map in
// case the built-in tool id list is incomplete for a given OpenCode build.
export const NO_TOOLS_SYSTEM =
  "You are a side-question agent. You have NO tools. Do not call any tool. Answer only from conversation context in a single response."

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

// Best-effort session deletion — never throws. Used for the ephemeral fork and
// for tracked display children (cleanup must not cascade into the main session).
// A failed delete is logged at debug level rather than swallowed silently.
export async function safeDelete(
  client: OpencodeClient,
  sessionID: string,
  logger: BtwLogger,
): Promise<void> {
  try {
    await client.session.delete({ path: { id: sessionID } })
  } catch (err) {
    // Cleanup is best-effort; a failed delete must never break the command turn.
    logger.log("debug", { event: "delete_failed", session: sessionID, message: errorMessage(err) })
  }
}

// Replace the command's outgoing parts so the main conversation does not run a
// literal "/btw ..." turn. The answer never flows through here — it only ever
// reaches the ephemeral fork and the deletable child session — so this is
// best-effort suppression of the *question* turn, not the ephemerality guarantee.
// Marked synthetic+ignored (Spike a); a minimal placeholder text keeps the part
// non-empty in case an empty part is rejected by the runtime.
export function suppressMainTurn(parts: unknown[]): void {
  parts.splice(0, parts.length, {
    type: "text",
    text: "<btw>side question handled out of band</btw>",
    synthetic: true,
    ignored: true,
  })
}

// Concatenate all text parts (ignoring reasoning). If there is no text but a tool
// part exists, the model tried to act despite the constraints. Otherwise nothing
// usable came back.
export function extractAnswer(parts: Part[]): SideQuestionResult {
  const text = parts
    .filter((p): p is AnswerTextPart => p.type === "text")
    .map((p) => p.text)
    .join("")
    .trim()
  if (text) return { kind: "answer", text }

  const tool = parts.find((p): p is AnswerToolPart => p.type === "tool")
  if (tool) return { kind: "tool_attempt", toolName: tool.tool }

  return { kind: "no_response" }
}

// Prompt an already-created fork under the no-tools + single-response constraints
// and extract the answer. The fork inherits the parent's history, so no manual
// re-seeding is needed. NOTE: we intentionally do NOT set `noReply` here — we need
// the assistant's answer parts back to extract the answer, and `noReply` can return
// a response without assistant parts (Spike b), silently degrading the happy path
// to `no_response`. Ephemerality is guaranteed by deleting the fork in `finally`
// (the fork is always thrown away), not by `noReply`, so persistence is irrelevant.
export async function runForkedAnswer(
  client: OpencodeClient,
  forkedID: string,
  wrapped: string,
  _cfg: BtwConfig,
): Promise<SideQuestionResult> {
  const res = (
    await client.session.prompt({
      path: { id: forkedID },
      body: {
        system: NO_TOOLS_SYSTEM,
        tools: NO_TOOLS,
        parts: [{ type: "text", text: wrapped }],
      },
    })
  ).data
  return res ? extractAnswer(res.parts) : { kind: "no_response" }
}

function renderAnswer(question: string, answerText: string): string {
  return `> /btw ${question}\n\n${answerText}`
}

// Post the answer to an ephemeral child session (parentID = current session) so
// it renders as full, scrollable markdown without touching the main history.
// noReply prevents the child from running its own model turn on the posted text.
// The child id is recorded in `lastChild` IMMEDIATELY after create succeeds (before
// the throwable prompt) so a thrown child prompt can still be cleaned up on repeat
// /btw or dispose rather than orphaning the created session (E1).
export async function displayInChildSession(
  client: OpencodeClient,
  parentSessionID: string,
  question: string,
  answerText: string,
  lastChild: Map<string, string>,
): Promise<string> {
  const child = (
    await client.session.create({ body: { title: BTW_CHILD_TITLE, parentID: parentSessionID } })
  ).data
  if (!child) throw new Error("failed to create /btw child session")
  lastChild.set(parentSessionID, child.id)
  await client.session.prompt({
    path: { id: child.id },
    body: { noReply: true, parts: [{ type: "text", text: renderAnswer(question, answerText) }] },
  })
  return child.id
}

export async function showPointerToast(
  client: OpencodeClient,
  message: string,
  variant: "info" | "warning" = "info",
): Promise<void> {
  await client.tui.showToast({ body: { title: "/btw", message, variant, duration: 8000 } })
}

function messageFor(result: SideQuestionResult): string {
  switch (result.kind) {
    case "answer":
      return result.text
    case "empty_question":
      return USAGE_MESSAGE
    case "no_response":
      return "No response received."
    case "tool_attempt":
      return `The model tried to call \`${result.toolName}\` instead of answering — rephrase or ask in the main conversation.`
    case "api_error":
      return `Side question failed: ${result.message}`
  }
}

// Orchestrator invoked by the command hook. This is the single error-isolation
// boundary for the background side channel: any failure surfaces as a warning
// toast and never mutates the main conversation history. The fork is always
// deleted in `finally`, and the prior display child (if any) is cleaned up before
// a new one is created (bounds live display sessions to <= 1 per parent).
export async function askSideQuestion(
  client: OpencodeClient,
  parentSessionID: string,
  question: string,
  cfg: BtwConfig,
  lastChild: Map<string, string>,
  logger: BtwLogger,
): Promise<void> {
  if (!question) {
    logger.log("info", { event: "empty_question", session: parentSessionID })
    await showPointerToast(client, USAGE_MESSAGE, "warning")
    return
  }

  const wrapped = wrapQuestion(question)
  let forkedID: string | null = null
  try {
    forkedID = (await client.session.fork({ path: { id: parentSessionID } })).data?.id ?? null
    const result: SideQuestionResult = forkedID
      ? await runForkedAnswer(client, forkedID, wrapped, cfg)
      : { kind: "no_response" }

    if (result.kind === "answer") {
      const prior = lastChild.get(parentSessionID)
      if (prior) {
        await safeDelete(client, prior, logger)
        lastChild.delete(parentSessionID)
      }
      // displayInChildSession records the new child in `lastChild` right after
      // create (before the throwable prompt), so no orphan on a prompt failure.
      const childID = await displayInChildSession(client, parentSessionID, question, result.text, lastChild)
      logger.log("info", {
        event: "answer",
        session: parentSessionID,
        child: childID,
        chars: result.text.length,
      })
      await showPointerToast(client, SUCCESS_MESSAGE, "info")
      return
    }

    logger.log("info", { event: result.kind, session: parentSessionID })
    await showPointerToast(client, messageFor(result), "warning")
  } catch (err) {
    // Any SDK/API failure in the side channel: warn and move on. Main history
    // is untouched because nothing was ever posted there.
    const message = errorMessage(err)
    logger.log("error", { event: "api_error", session: parentSessionID, message })
    await showPointerToast(client, messageFor({ kind: "api_error", message }), "warning")
  } finally {
    if (forkedID) await safeDelete(client, forkedID, logger)
  }
}
