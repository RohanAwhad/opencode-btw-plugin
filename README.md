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

You must add **two** things to your `opencode.jsonc`: the **plugin** (loads the
side-channel logic) **and** a `command` registration for `btw`. OpenCode fires
`command.execute.before` only for **registered** commands — without the `command`
block, `/btw <question>` is sent to the main model as a normal turn (the exact
pollution this plugin exists to prevent). See [`opencode.example.jsonc`](opencode.example.jsonc).

```jsonc
{
  "plugin": [
    "opencode-btw-plugin"
    // or a local path: ["/absolute/path/to/opencode-btw-plugin"]
  ],
  "command": {
    "btw": {
      "description": "Ask a quick side question without polluting the main conversation",
      "template": "$ARGUMENTS",
      "subtask": false
    }
  }
}
```

Restart OpenCode, then use `/btw <your question>`.

Optional plugin config (defaults shown) — the `command` block is still required:

```jsonc
{
  "plugin": [
    ["opencode-btw-plugin", { "btw": { "enabled": true } }]
  ],
  "command": {
    "btw": {
      "description": "Ask a quick side question without polluting the main conversation",
      "template": "$ARGUMENTS",
      "subtask": false
    }
  }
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
| Constrain the agent | a no-tools deny-map + a no-tools system string + a system-reminder wrapper (single-turn since no tool loop can run) |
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

Behavioral caveats to be aware of:

- **Synchronous:** the command turn blocks until the fork's answer returns, so
  `/btw` is not truly "non-interrupting" in wall-clock terms — the main turn is
  held for the duration of the side answer's model round-trip (no timeout guard).
- **Hard-kill leak:** ephemerality (fork deletion) runs in `finally`. A hard
  process kill (SIGKILL) mid-flight skips it, leaving one undeleted fork session.
- **Question-turn suppression is best-effort:** hiding the literal `/btw ...`
  turn relies on the runtime honoring `synthetic`/`ignored` parts; if it does
  not, a placeholder turn may show. The hard invariant (the *answer* never enters
  main history) holds regardless — it depends only on the deleted fork + child.

Also deferred for the MVP: model-override config, context-depth limiting,
display-mode config (`toast`/`session`/`auto`), and usage telemetry.

## Development

```bash
bun install
bun run typecheck   # tsc --noEmit (strict)
bun test            # bun test
```

Logs are written to `logs/btw-plugin.log`; set `LOGGING_LEVEL=debug|info|error`.
