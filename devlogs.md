# devlogs — opencode-btw-plugin

## 2026-08-28 — PR review remediation

The final review proved that OpenCode 1.18.25 always prompts the parent after a
`command.execute.before` hook. Replaced the server-command implementation with a
TUI plugin command that opens a question dialog and displays the answer in a
second dialog. This is the supported plugin path that never enters the parent
command pipeline.

- Moved the entrypoint from `src/server.ts` to `src/tui.ts`; added the required
  `./tui` package export and documented `tui.jsonc` installation.
- Replaced the fixed tool deny-list with `{"*": false}` and reject any returned
  tool part before accepting text.
- Enabled `throwOnError` for SDK calls, reject provider-reported errors, send
  non-fatal diagnostics to the host logger, and isolate toast/dialog failures.
- Allow one request at a time, retain ownership of plugin dialogs, pass the TUI
  lifecycle abort signal into SDK requests, and bound shutdown cleanup.
- Removed persistent answer children. Answers are now ephemeral TUI dialogs, so
  restart reconciliation and hidden child-session cleanup are unnecessary.
- Added TUI/package/error/concurrency/disposal regressions, tracked `bun.lock`,
  pinned the toolchain, and added GitHub Actions CI.
- Removed the false `main` server target, made busy-dialog closure cancel the
  request, and replaced the unbounded alert with a scrollable answer surface.
- Restored exact fork-prompt, prompt-rejection, tool-attempt, no-response, and
  failed-delete retry coverage after the server-to-TUI test rewrite.
- Closed the delayed-fork cancellation race and registered scoped priority
  navigation bindings for a resize-aware answer scrollbox.
- Split this long-form history into a follow-up PR so the executable PR remains
  below the review size cap.

### Verification

- `bun install --frozen-lockfile` → clean.
- `bun run typecheck` → clean.
- `bun test` → 43 pass / 0 fail / 111 expect() calls.
- `git diff --check` → clean.

## 2026-08-28 — RELOOP 1 (deep-QA fixes)

Deep-QA (adversarial FAIL) found one blocking defect + high-value fixes. Applied
a focused set on the same branch (PR #1); minimal diffs, no unrelated rewrites.

- **BLOCKING (QA 5b): `/btw` never registered.** README §Install told users to
  add only the plugin; OpenCode fires `command.execute.before` only for
  *registered* commands, so `/btw` hit the main model — the exact pollution the
  plugin prevents. Fix: README §Install now requires BOTH the plugin AND a
  `"command": { "btw": {…} }` block (mirrors goal-plugin); added
  `opencode.example.jsonc` at repo root. Verified via `opencode debug config`
  with the documented config → `command keys: ['btw', 'goal']` (was `['goal']`).
- **C1: dropped `noReply` from the FORK prompt** (`runForkedAnswer`). `noReply`
  can return a response without assistant parts → silent `no_response`. We need
  the answer parts back; ephemerality still comes from deleting the fork in
  `finally`. Kept `noReply` on the CHILD display prompt. Updated the fork-prompt
  test to assert `noReply !== true` (kept all no-tools + wrapped-question asserts).
- **E1: orphan child on child-prompt throw.** `displayInChildSession` now records
  the new child in `lastChild` immediately after `session.create` (before the
  throwable prompt), so a failed prompt is still cleaned up on repeat/dispose.
- **S1: `safeDelete` now logs** `event=delete_failed` at debug instead of a silent
  swallow (added a `logger` param; updated the 3 call sites).
- **T1: api_error test** — forces `session.prompt` to throw; asserts no
  propagation, a warning toast with the message, and fork still deleted.
- **T2: `test/config.test.ts`** — `resolveConfig` defaults/overrides, `btwOptions`
  nesting (`{btw:{…}}` vs bare), and `enabled:false` short-circuit (no fork/toast).
- **README limitations** — added synchronous-block, hard-kill-leak, and
  best-effort question-suppression caveats.

### Verification (reloop)

- `bun install && bun run typecheck` → exit 0 (strict, clean).
- `bun test` → **21 pass / 0 fail / 75 expect() calls** across 4 files (was 13/52/3).
- `opencode debug config` (documented example) → `command keys: ['btw', 'goal']`.

## 2026-08-28 — MVP (all three phases, one PR)

Implemented the `/btw` side-question plugin per the approved spec
(`.factory/strategy/current.md`). Built as a single cohesive change covering
Phases 1–3.

### Files

- `package.json` — `type:module`, `main -> ./src/server.ts`, dep
  `@opencode-ai/plugin`, devDeps `typescript` + `bun-types`, scripts
  `test`/`typecheck`. No `zod` (config is a single boolean).
- `tsconfig.json` — copied from goal-plugin (ESNext, `moduleResolution:bundler`,
  `strict`, `noEmit`, `types:[bun-types]`); dropped the solid/jsx lines.
- `src/wrap.ts` — `wrapQuestion()` (pure): the system-reminder with the four
  explicit constraints (separate agent / no tools / one-off / context-only).
- `src/config.ts` — `resolveConfig()` + `btwOptions()`, `{ enabled }` only.
- `src/log.ts` — `BtwLogger`, file sink `logs/btw-plugin.log`, `LOGGING_LEVEL`.
- `src/btw.ts` — `extractAnswer`, `runForkedAnswer`, `displayInChildSession`,
  `showPointerToast`, `askSideQuestion`, `suppressMainTurn`, `safeDelete`,
  `NO_TOOLS`, `NO_TOOLS_SYSTEM`.
- `src/server.ts` — plugin entrypoint; `command.execute.before` + `dispose`;
  in-closure `lastChild` map.
- `test/wrap.test.ts`, `test/extract.test.ts`, `test/server.test.ts`.
- `README.md`.

### Design notes / deviations

- **Fork lifecycle.** The spec sketched `runForkedAnswer(client,
  parentSessionID, ...)` returning `{ forkedID, result }` with the caller
  deleting in `finally`. To guarantee the fork is deleted *even if the prompt
  throws*, the `session.fork()` call was hoisted into `askSideQuestion`, so
  `forkedID` is captured before the throwable prompt. `runForkedAnswer` now takes
  the already-created `forkedID` and does prompt + extract. Same invariants (fork
  always deleted; single error-isolation boundary), no leak window.
- **Single error boundary.** `askSideQuestion` has exactly one
  `try/catch/finally`: catch → warning toast (main history untouched), finally →
  delete the fork. `safeDelete` swallows delete failures (best-effort cleanup for
  the fork and tracked children); these are the sanctioned error-isolation points.

### Spike findings

- **(a) Main-turn suppression.** Could not verify empirically (no live OpenCode
  instance in the build env). `TextPartInput` does expose `synthetic?` and
  `ignored?` (verified in `types.gen.d.ts:1235-1236`). Chose the safest single
  option: replace `output.parts` with one
  `{ type:"text", text:"<btw>side question handled out of band</btw>",
  synthetic:true, ignored:true }` — `ignored` should suppress the turn if honored,
  and the non-empty placeholder avoids an empty-part rejection if it isn't. The
  hard invariant (the *answer* never enters main history) holds independently of
  this: the answer only ever reaches the fork (deleted) and the child session.
  `server.test.ts` asserts `output.parts` never contains the answer or the
  wrapped question.
- **(b) `fork` + `prompt({noReply:true})`.** Types verified: `SessionForkData ->
  Session` (`types.gen.d.ts:2040`); `SessionPromptData.body.noReply?:boolean`,
  response `{ info:AssistantMessage; parts:Part[] }` (`types.gen.d.ts:2244-2290`).
  Whether `noReply` on the fork still returns assistant parts is a live-runtime
  question; if it returns none we get `no_response` → warning toast (graceful).
  Ephemerality does not depend on `noReply` — it depends on deleting the fork,
  which always happens in `finally`. Fallback (drop `noReply` on the fork prompt)
  is documented and trivial if needed.
- **(c) No-tools enforcement.** No live instance to enumerate the exact built-in
  tool ids, so `NO_TOOLS` lists the common OpenCode built-ins
  (bash/edit/write/read/grep/glob/list/webfetch/task/todowrite/todoread/patch)
  set to `false`. Backstopped by `NO_TOOLS_SYSTEM` (explicit rule) and the
  `wrapQuestion` reminder, plus extraction-time `tool_attempt` detection — four
  independent guards, so an incomplete id list still degrades safely to a
  friendly warning rather than a real tool call.
- **(d) Child cleanup timing.** The plugin cannot force TUI navigation or detect
  when the user finishes reading, so the display child must persist after posting.
  Bounded to <= 1 live child per parent via the `lastChild` map: prior child
  deleted on the next `/btw`, all tracked children deleted on `dispose`. The fork
  (separate from the display child) is deleted immediately.

### Verification

- `bun install && bun run typecheck` → exit 0 (strict, clean).
- `bun test` → 13 pass / 0 fail / 52 expect() calls across 3 files.

### Deferred (unchanged from spec)

Model-override config, context-depth config, display-mode config, telemetry,
prompt-cache reuse, streaming / custom keybindings / inline modal (need an
OpenCode fork).
