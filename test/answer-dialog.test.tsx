import { describe, expect, test } from "bun:test"
import { RGBA } from "@opentui/core"
import { testRender } from "@opentui/solid"
import { AnswerDialog, answerDialogHeight, answerTitle } from "../src/answer-dialog"

const text = RGBA.fromHex("#ffffff")
const textMuted = RGBA.fromHex("#808080")

function HostDialog(props: { answer: string }) {
  return (
    <box height={24} paddingTop={6}>
      <box paddingTop={1}>
        <AnswerDialog
          question={"q".repeat(100)}
          answer={props.answer}
          text={text}
          textMuted={textMuted}
          onClose={() => {}}
        />
      </box>
    </box>
  )
}

describe("AnswerDialog", () => {
  test("clamps its title and terminal height", () => {
    expect(answerTitle("a".repeat(80))).toBe(`/btw ${"a".repeat(57)}...`)
    expect(answerTitle("a".repeat(30), 12)).toBe(`/btw ${"a".repeat(9)}...`)
    expect(answerDialogHeight(24)).toBe(16)
    expect(answerDialogHeight(10)).toBe(6)
  })

  test("keeps the first and final answer lines reachable on an 80x24 terminal", async () => {
    const answer = ["FIRST_SENTINEL", ...Array.from({ length: 40 }, (_, index) => `line ${index}`), "FINAL_SENTINEL"].join(
      "\n",
    )
    const app = await testRender(
      () => <HostDialog answer={answer} />,
      { width: 80, height: 24 },
    )

    try {
      await app.flush()
      expect(app.captureCharFrame()).toContain("FIRST_SENTINEL")
      app.resize(80, 50)
      await app.flush()
      app.resize(40, 24)
      await app.flush()
      app.mockInput.pressKey("END")
      await app.flush()
      expect(app.captureCharFrame()).toContain("FINAL_SENTINEL")
    } finally {
      app.renderer.destroy()
    }
  })
})
