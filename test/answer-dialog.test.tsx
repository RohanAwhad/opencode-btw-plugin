import { describe, expect, test } from "bun:test"
import { RGBA } from "@opentui/core"
import { testRender } from "@opentui/solid"
import { AnswerDialog, answerDialogHeight, answerTitle } from "../src/answer-dialog"

describe("AnswerDialog", () => {
  test("clamps its title and terminal height", () => {
    expect(answerTitle("a".repeat(80))).toBe(`/btw ${"a".repeat(57)}...`)
    expect(answerDialogHeight(24)).toBe(16)
    expect(answerDialogHeight(10)).toBe(6)
  })

  test("keeps the first and final answer lines reachable on an 80x24 terminal", async () => {
    const answer = ["FIRST_SENTINEL", ...Array.from({ length: 40 }, (_, index) => `line ${index}`), "FINAL_SENTINEL"].join(
      "\n",
    )
    const app = await testRender(
      () => (
        <box height={24} paddingTop={6}>
          <box paddingTop={1}>
            <AnswerDialog
              question="long answer"
              answer={answer}
              terminalHeight={24}
              text={RGBA.fromHex("#ffffff")}
              textMuted={RGBA.fromHex("#808080")}
              onClose={() => {}}
            />
          </box>
        </box>
      ),
      { width: 80, height: 24 },
    )

    try {
      await app.flush()
      expect(app.captureCharFrame()).toContain("FIRST_SENTINEL")
      app.mockInput.pressKey("END")
      await app.flush()
      expect(app.captureCharFrame()).toContain("FINAL_SENTINEL")
    } finally {
      app.renderer.destroy()
    }
  })
})
