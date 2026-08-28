# devlogs — opencode-btw-plugin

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
