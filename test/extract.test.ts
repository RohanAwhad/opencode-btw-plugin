import { describe, expect, test } from "bun:test"
import type { Part } from "@opencode-ai/sdk"
import { extractAnswer } from "../src/btw"

// Parts require id/sessionID/messageID at the type level; the extractor only
// reads `type`, `text`, and `tool`, so partial fixtures are cast to Part.
function parts(...items: Array<Record<string, unknown>>): Part[] {
  return items as unknown as Part[]
}

describe("extractAnswer", () => {
  test("concatenates all text parts and ignores reasoning parts", () => {
    const result = extractAnswer(
      parts(
        { type: "reasoning", text: "let me think" },
        { type: "text", text: "Hello " },
        { type: "text", text: "world" },
      ),
    )
    expect(result).toEqual({ kind: "answer", text: "Hello world" })
  })

  test("reports a tool attempt when there is no text but a tool part exists", () => {
    const result = extractAnswer(parts({ type: "tool", tool: "bash", callID: "c1", state: {} }))
    expect(result).toEqual({ kind: "tool_attempt", toolName: "bash" })
  })

  test("prefers a real text answer over a co-occurring tool part", () => {
    const result = extractAnswer(
      parts({ type: "text", text: "the answer" }, { type: "tool", tool: "read", callID: "c1", state: {} }),
    )
    expect(result).toEqual({ kind: "answer", text: "the answer" })
  })

  test("returns no_response for empty or whitespace-only / textless parts", () => {
    expect(extractAnswer(parts())).toEqual({ kind: "no_response" })
    expect(extractAnswer(parts({ type: "text", text: "   " }))).toEqual({ kind: "no_response" })
    expect(extractAnswer(parts({ type: "reasoning", text: "hmm" }))).toEqual({ kind: "no_response" })
  })
})
