import type { OpencodeClient } from "@opencode-ai/sdk/v2"

type LogLevel = "debug" | "info" | "error"

const ranks: Record<LogLevel, number> = { debug: 0, info: 1, error: 2 }

export class BtwLogger {
  private readonly threshold: number

  constructor(private readonly client: OpencodeClient) {
    const configured = process.env.LOGGING_LEVEL?.toLowerCase() as LogLevel | undefined
    this.threshold = ranks[configured && configured in ranks ? configured : "info"]
  }

  log(level: LogLevel, fields: Record<string, unknown>): void {
    if (ranks[level] < this.threshold) return
    void this.client.app
      .log(
        {
          service: "opencode-btw-plugin",
          level,
          message: typeof fields.event === "string" ? fields.event : "event",
          extra: fields,
        },
        { throwOnError: true },
      )
      .catch(() => {})
  }
}
