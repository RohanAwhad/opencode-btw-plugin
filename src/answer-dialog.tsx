import { TextAttributes, type KeyEvent, type RGBA, type ScrollBoxRenderable } from "@opentui/core"

export type AnswerDialogProps = {
  question: string
  answer: string
  terminalHeight: number
  text: RGBA
  textMuted: RGBA
  onClose: () => void
}

export function answerTitle(question: string): string {
  const value = question.replaceAll("\n", " ").trim()
  return `/btw ${value.length > 60 ? `${value.slice(0, 57)}...` : value}`
}

export function answerDialogHeight(terminalHeight: number): number {
  return Math.max(4, Math.min(20, terminalHeight - Math.floor(terminalHeight / 4) - 2))
}

export function AnswerDialog(props: AnswerDialogProps) {
  let scroll: ScrollBoxRenderable | undefined
  const onKeyDown = (event: KeyEvent) => {
    const movements: Record<string, () => void> = {
      up: () => scroll?.scrollBy(-1),
      down: () => scroll?.scrollBy(1),
      pageup: () => scroll?.scrollBy(-(scroll?.height ?? 1)),
      pagedown: () => scroll?.scrollBy(scroll?.height ?? 1),
      home: () => scroll?.scrollTo(0),
      end: () => scroll?.scrollTo(scroll?.scrollHeight ?? 0),
    }
    const move = movements[event.name]
    if (!move) return
    event.preventDefault()
    event.stopPropagation()
    move()
  }

  return (
    <box height={answerDialogHeight(props.terminalHeight)} paddingLeft={2} paddingRight={2} gap={1}>
      <box flexDirection="row" justifyContent="space-between" flexShrink={0}>
        <text attributes={TextAttributes.BOLD} fg={props.text}>
          {answerTitle(props.question)}
        </text>
        <text fg={props.textMuted} onMouseUp={props.onClose}>
          esc
        </text>
      </box>
      <scrollbox
        ref={(element: ScrollBoxRenderable) => (scroll = element)}
        flexGrow={1}
        focused
        onKeyDown={onKeyDown}
      >
        <text fg={props.text}>{props.answer}</text>
      </scrollbox>
      <text fg={props.textMuted}>up/down/page/home/end scroll - esc close</text>
    </box>
  )
}
