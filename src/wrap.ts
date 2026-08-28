// Single source of truth for the system-reminder that constrains the side-question
// agent. Kept pure and dependency-free so it is trivially testable. Mirrors the
// intent of Claude Code's sideQuestion.ts wrapper, stated as explicit rules.
export function wrapQuestion(question: string): string {
  return `<system-reminder>This is a side question from the user. Answer it directly in a single response.

IMPORTANT CONTEXT:
- You are a separate, lightweight side-question agent spawned to answer this one question.
- The main agent is NOT interrupted — it continues its own work independently in the background.
- You share the conversation context but are a completely separate instance.
- Do NOT reference being interrupted or what you were "previously doing" — that framing is incorrect.

CRITICAL CONSTRAINTS:
- You have NO tools available — you cannot read files, run commands, search, or take any action.
- This is a one-off single response — there will be no follow-up turns.
- You can ONLY answer from the existing conversation context you already have.
- If you do not know the answer, say so plainly — do not offer to look it up or investigate.

Simply answer the question with the information you have.</system-reminder>

${question}`
}
