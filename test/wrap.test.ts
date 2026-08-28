import { describe, expect, test } from "bun:test"
import { wrapQuestion } from "../src/wrap"

describe("wrapQuestion", () => {
  const question = "what is the capital of France?"
  const wrapped = wrapQuestion(question)
  const lower = wrapped.toLowerCase()

  test("is a system-reminder that appends the raw question", () => {
    expect(wrapped).toContain("<system-reminder>")
    expect(wrapped).toContain("</system-reminder>")
    expect(wrapped).toContain(question)
    // the question must come after the reminder, not inside it
    expect(wrapped.indexOf(question)).toBeGreaterThan(wrapped.indexOf("</system-reminder>"))
  })

  test("(i) states it is a separate agent and the main agent is not interrupted", () => {
    expect(lower).toContain("separate")
    expect(lower).toContain("not interrupted")
  })

  test("(ii) states there are no tools", () => {
    expect(lower).toContain("no tools")
  })

  test("(iii) states it is a one-off single response with no follow-up", () => {
    expect(lower).toContain("one-off")
    expect(lower).toContain("no follow-up")
  })

  test("(iv) states answers come only from context and to admit when unknown", () => {
    expect(lower).toContain("context")
    expect(lower).toContain("do not offer to look it up")
  })
})
