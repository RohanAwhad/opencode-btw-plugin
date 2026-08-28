import type { OpencodeClient, Part } from "@opencode-ai/sdk/v2"
import type { BtwLogger } from "./log"
import { wrapQuestion } from "./wrap"

export type SideQuestionResult =
  | { kind: "answer"; text: string }
  | { kind: "empty_question" }
  | { kind: "no_response" }
  | { kind: "tool_attempt"; toolName: string }
  | { kind: "api_error"; message: string }

type AnswerTextPart = Extract<Part, { type: "text" }>
type AnswerToolPart = Extract<Part, { type: "tool" }>
export type Notify = (message: string, variant: "info" | "warning") => void
export type ShowAnswer = (question: string, answer: string) => void

const USAGE_MESSAGE = "Enter a question for /btw."

export const NO_TOOLS: Record<string, boolean> = { "*": false }

export const NO_TOOLS_SYSTEM =
  "You are a side-question agent. You have NO tools. Do not call any tool. Answer only from conversation context in a single response."

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  if (err && typeof err === "object" && "message" in err && typeof err.message === "string") return err.message
  if (err && typeof err === "object" && "data" in err) {
    const data = err.data
    if (data && typeof data === "object" && "message" in data && typeof data.message === "string") return data.message
  }
  if (typeof err === "string") return err
  return JSON.stringify(err)
}

export function notifySafely(
  notify: Notify,
  logger: BtwLogger,
  message: string,
  variant: "info" | "warning",
): void {
  try {
    notify(message, variant)
  } catch (err) {
    logger.log("error", { event: "notification_failed", message: errorMessage(err) })
  }
}

export async function safeDelete(
  client: OpencodeClient,
  sessionID: string,
  logger: BtwLogger,
  signal?: AbortSignal,
): Promise<boolean> {
  try {
    await client.session.delete(
      { sessionID },
      { throwOnError: true, signal: signal ?? AbortSignal.timeout(3000) },
    )
    return true
  } catch (err) {
    logger.log("debug", { event: "delete_failed", session: sessionID, message: errorMessage(err) })
    return false
  }
}

export function extractAnswer(parts: Part[]): SideQuestionResult {
  const tool = parts.find((part): part is AnswerToolPart => part.type === "tool")
  if (tool) return { kind: "tool_attempt", toolName: tool.tool }

  const text = parts
    .filter((part): part is AnswerTextPart => part.type === "text")
    .map((part) => part.text)
    .join("")
    .trim()
  return text ? { kind: "answer", text } : { kind: "no_response" }
}

export async function runForkedAnswer(
  client: OpencodeClient,
  forkedID: string,
  wrapped: string,
  signal: AbortSignal,
): Promise<SideQuestionResult> {
  const response = await client.session.prompt(
    {
      sessionID: forkedID,
      system: NO_TOOLS_SYSTEM,
      tools: NO_TOOLS,
      parts: [{ type: "text", text: wrapped }],
    },
    { throwOnError: true, signal },
  )
  if (response.data.info.error) throw new Error(errorMessage(response.data.info.error))
  return extractAnswer(response.data.parts)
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
      return `The model tried to call \`${result.toolName}\` instead of answering.`
    case "api_error":
      return `Side question failed: ${result.message}`
  }
}

export async function askSideQuestion(
  client: OpencodeClient,
  parentSessionID: string,
  question: string,
  activeForks: Set<string>,
  signal: AbortSignal,
  logger: BtwLogger,
  notify: Notify,
  showAnswer: ShowAnswer,
): Promise<void> {
  if (!question) {
    logger.log("info", { event: "empty_question", session: parentSessionID })
    notifySafely(notify, logger, USAGE_MESSAGE, "warning")
    return
  }

  let forkedID: string | undefined
  try {
    forkedID = (
      await client.session.fork({ sessionID: parentSessionID }, { throwOnError: true })
    ).data.id
    activeForks.add(forkedID)
    if (signal.aborted) return
    const result = await runForkedAnswer(client, forkedID, wrapQuestion(question), signal)

    if (result.kind === "answer") {
      logger.log("info", {
        event: "answer",
        session: parentSessionID,
        chars: result.text.length,
      })
      try {
        showAnswer(question, result.text)
      } catch (err) {
        logger.log("error", { event: "answer_display_failed", message: errorMessage(err) })
        notifySafely(notify, logger, "The side answer could not be displayed.", "warning")
      }
      return
    }

    logger.log("info", { event: result.kind, session: parentSessionID })
    notifySafely(notify, logger, messageFor(result), "warning")
  } catch (err) {
    if (signal.aborted) {
      logger.log("info", { event: "cancelled", session: parentSessionID })
      return
    }
    const message = errorMessage(err)
    logger.log("error", { event: "api_error", session: parentSessionID, message })
    notifySafely(notify, logger, messageFor({ kind: "api_error", message }), "warning")
  } finally {
    if (forkedID) {
      if (await safeDelete(client, forkedID, logger)) activeForks.delete(forkedID)
    }
  }
}
