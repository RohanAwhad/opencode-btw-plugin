import {
  TextAttributes,
  type BoxRenderable,
  type KeyEvent,
  type RGBA,
  type ScrollBoxRenderable,
  type TextRenderable,
} from "@opentui/core"
import { onResize, useTerminalDimensions } from "@opentui/solid"

export type AnswerNavigation = {
  up: () => void
  down: () => void
  pageUp: () => void
  pageDown: () => void
  home: () => void
  end: () => void
}

export type AnswerDialogProps = {
  question: string
  answer: string
  text: RGBA
  textMuted: RGBA
  onClose: () => void
  onNavigationReady?: (navigation: AnswerNavigation) => void
}

export function answerTitle(question: string, maxLength = 60): string {
  const value = question.replaceAll("\n", " ").trim()
  const limit = Math.max(4, maxLength)
  return `/btw ${value.length > limit ? `${value.slice(0, limit - 3)}...` : value}`
}

export function answerDialogHeight(terminalHeight: number): number {
  return Math.max(4, Math.min(20, terminalHeight - Math.floor(terminalHeight / 4) - 2))
}

export function AnswerDialog(props: AnswerDialogProps) {
  const dimensions = useTerminalDimensions()
  let container: BoxRenderable | undefined
  let scroll: ScrollBoxRenderable | undefined
  let title: TextRenderable | undefined
  const titleForWidth = (width: number) => answerTitle(props.question, Math.min(32, width - 24))
  onResize((width, height) => {
    if (container) container.height = answerDialogHeight(height)
    if (title) title.content = titleForWidth(width)
  })
  const navigation: AnswerNavigation = {
    up: () => scroll?.scrollBy(-1),
    down: () => scroll?.scrollBy(1),
    pageUp: () => scroll?.scrollBy(-(scroll?.height ?? 1)),
    pageDown: () => scroll?.scrollBy(scroll?.height ?? 1),
    home: () => scroll?.scrollTo(0),
    end: () => scroll?.scrollTo(scroll?.scrollHeight ?? 0),
  }
  const onKeyDown = (event: KeyEvent) => {
    const movements: Record<string, () => void> = {
      up: navigation.up,
      down: navigation.down,
      pageup: navigation.pageUp,
      pagedown: navigation.pageDown,
      home: navigation.home,
      end: navigation.end,
    }
    const move = movements[event.name]
    if (!move) return
    event.preventDefault()
    event.stopPropagation()
    move()
  }

  return (
    <box
      ref={(element: BoxRenderable) => (container = element)}
      height={answerDialogHeight(dimensions().height)}
      paddingLeft={2}
      paddingRight={2}
      gap={1}
    >
      <box flexDirection="row" justifyContent="space-between" flexShrink={0}>
        <text ref={(element: TextRenderable) => (title = element)} attributes={TextAttributes.BOLD} fg={props.text}>
          {titleForWidth(dimensions().width)}
        </text>
        <text fg={props.textMuted} onMouseUp={props.onClose}>
          esc
        </text>
      </box>
      <scrollbox
        ref={(element: ScrollBoxRenderable) => {
          scroll = element
          props.onNavigationReady?.(navigation)
        }}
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
