# opencode-btw-plugin

A TUI plugin for asking a one-off question about the current OpenCode
conversation without adding a turn to the current session.

Selecting `/btw` opens a question dialog. The plugin forks the current session,
prompts the fork with all tools denied, displays the answer in a TUI dialog, and
deletes the fork. It never submits the question through the parent session's
command pipeline.

## Install

The package is not published. Clone this repository and use its absolute path in
`tui.jsonc`:

```jsonc
{
  "$schema": "https://opencode.ai/tui.json",
  "plugin": [
    "/absolute/path/to/opencode-btw-plugin"
  ]
}
```

Optional plugin config:

```jsonc
{
  "$schema": "https://opencode.ai/tui.json",
  "plugin": [
    ["/absolute/path/to/opencode-btw-plugin", { "btw": { "enabled": true } }]
  ]
}
```

See [`tui.example.jsonc`](tui.example.jsonc). Do not add this plugin or a
`command.btw` entry to `opencode.jsonc`. OpenCode 1.18.25 always submits
registered server commands to the parent model after `command.execute.before`,
so that hook cannot implement a history-free side question.

## Usage

1. Enter `/btw` and select the plugin command.
2. Type the question in the dialog and submit it.
3. Read and dismiss the answer dialog.

The TUI command intentionally uses a dialog instead of accepting inline
`/btw <question>` arguments. This bypasses the server command pipeline, so no
parent user or assistant message is created.

## How it works

| Step | Mechanism |
|------|-----------|
| Consume `/btw` | TUI keymap command with `slashName: "btw"` |
| Collect input | TUI prompt dialog |
| Inherit context | `client.session.fork()` |
| Disable capabilities | `tools: { "*": false }`, system rule, and wrapped reminder |
| Reject tool attempts | any returned tool part overrides accompanying text |
| Display | bounded, scrollable TUI answer dialog |
| Clean up | throwaway fork after every request |

All correctness-critical SDK calls use `throwOnError: true`. Provider-reported
assistant errors are rejected before answer extraction. Only one side request
can run per plugin process; overlapping attempts are rejected with a warning.

## Guarantees

- **No parent turn:** the TUI action does not call `session.command()` or prompt
  the parent session.
- **No actionable tools:** wildcard default-deny removes built-in, plugin, MCP,
  and future capabilities from the side request.
- **One requested answer:** no actionable tool loop can run.
- **Transparent failure:** side-channel errors do not reject the TUI command.
  The plugin attempts a warning toast and writes diagnostic events to OpenCode's
  host logger.

## Limitations

- TUI only. The desktop/web app does not load TUI plugins.
- `/btw` opens a modal; inline `/btw <question>` is not supported.
- The side request is not streamed and remains foreground work until complete.
- Closing or replacing the busy dialog cancels the side request.
- OpenCode may inject an inert `_noop` tool for some GitHub Copilot histories.
  It grants no capability but can add an internal tool round.
- A hard process kill can skip fork cleanup.
- Shutdown cleanup is bounded and best effort. A fork response delayed beyond
  the host's disposal window may arrive too late to clean synchronously.
- Toast delivery and cleanup are best effort when their host APIs are unavailable.

## Development

```bash
bun install --frozen-lockfile
bun run typecheck
bun test
```

Dependencies and Bun are pinned through `package.json` and `bun.lock`. Set
`LOGGING_LEVEL=debug|info|error` to control events sent to OpenCode's host log.
