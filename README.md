# opencode-btw-plugin

An [OpenCode](https://opencode.ai) plugin that replicates Claude Code's `/btw`
command: ask a **quick side question without interrupting or polluting the main
conversation**.

`/btw <question>` forks the current session (so the side agent inherits the
conversation context), answers the question with **no tools** in a **single
turn**, posts the answer to an **ephemeral child session** titled `/btw answer`,
and shows a toast pointing you there. The main conversation history is never
touched by the question or the answer.

## Install

Add the plugin to your `opencode.jsonc`:

```jsonc
{
  "plugin": [
    "opencode-btw-plugin"
    // or a local path: ["/absolute/path/to/opencode-btw-plugin"]
  ]
}
```

Optional config (defaults shown):

```jsonc
{
  "plugin": [
    ["opencode-btw-plugin", { "btw": { "enabled": true } }]
  ]
}
```

## Usage

```
/btw <your question>
```

Examples:

```
/btw what did we decide about the retry strategy earlier?
/btw summarize the tradeoffs we just discussed
```

After you run it:

1. A toast appears: `Side answer posted to "/btw answer" — open it via /session.`
2. Open the `/btw answer` child session (via `/session`) to read the full,
   scrollable, markdown-rendered answer.

An empty question (`/btw` with no text) shows a usage toast and does nothing else.

## How it works

| Step | Mechanism |
|------|-----------|
| Intercept the command | `command.execute.before` hook filters `command === "btw"` |
| Suppress the main turn | `output.parts` replaced with an `ignored`/`synthetic` placeholder |
| Inherit context | `client.session.fork()` copies the parent's history into a throwaway fork |
| Constrain the agent | `noReply` + a no-tools deny-map + a no-tools system string + a system-reminder wrapper |
| Extract the answer | concatenate the `text` parts, ignore `reasoning`, detect tool-attempts |
| Display | post the answer to a child session created with `parentID` = current session |
| Point the user | `client.tui.showToast()` |
| Clean up | the fork is deleted immediately; the display child is deleted on the next `/btw` or on shutdown |

## Invariants (never violated)

- **Ephemeral:** the side question and its answer never enter the main
  conversation history. The answer lives only in the deletable fork (deleted
  immediately) and the deletable child session.
- **No tools:** the side agent cannot read files, run commands, or search
  (deny-map + system string + wrapper, three independent guards).
- **Single turn:** with tools disabled there is no tool loop to run, so the
  answer is a single response.
- **Transparent failure:** any error in the side channel surfaces as a warning
  toast and never breaks or mutates the main session.

## Child-session UX

The answer is shown in a child session (rather than a toast) so it renders as
full markdown and is scrollable — the plugin API has no inline-ephemeral display
primitive. At most **one** `/btw answer` child per parent session is kept alive:
the prior one is deleted when you run `/btw` again, and all tracked children are
deleted when the plugin is disposed (OpenCode shutdown).

## Limitations

Pure plugins cannot control the OpenCode TUI, so compared to Claude Code's native
`/btw` these are **out of scope** (would require forking OpenCode):

- No inline ephemeral modal — the answer opens in a child session you navigate to.
- No streaming — the answer arrives all at once.
- No custom scroll/dismiss keybindings — you use OpenCode's normal session UI.
- The display child may linger in `/session` until the next `/btw` or shutdown.

Also deferred for the MVP: model-override config, context-depth limiting,
display-mode config (`toast`/`session`/`auto`), and usage telemetry.

## Development

```bash
bun install
bun run typecheck   # tsc --noEmit (strict)
bun test            # bun test
```

Logs are written to `logs/btw-plugin.log`; set `LOGGING_LEVEL=debug|info|error`.
