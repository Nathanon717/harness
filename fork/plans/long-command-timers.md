# Automatic long-command timers

> Lines starting with `>` are protocol. Follow them, never edit them.
> This plan is deleted once complete. Nothing outside it (docs, code, comments)
> may name it, its phases or its sections, or otherwise stop making sense
> without it.

**Goal:** Replace the hook-based `t3-emit` step timers with timers T3 Code derives itself: any shell command running 15 s or longer shows a live, labeled timer above the composer, with no project setup and no agent awareness. Claude and Antigravity are covered here; Codex labels are later work.

## Handoff

> Scratch, not record — clear it when you complete a phase, never fold it into one.
> Phase done: `Next: Phase N`, nothing else.
> Plan done: `Plan complete`.
> Need the user: `BLOCKED: <question-for-user>`, stop.
> Mid-phase: load the `handoff-check` skill and follow it.
> Resuming: if a load block is present, run the handoff loader on this file first,
> and read nothing its output already gives you.
> Disagrees with the phase tags? Stop and surface it to the user.
> Update it as your last action before your final message, every session.
> # Handoff Rules
> Always follow these rules. Sometimes the user will say "handoff rules"
> in their message which you should substitute for the rules themselves.
> The first thing you do after reading this file is say "Handoff rules applied".
> Every time you start a new (not initial) subtask you MUST output one line each for the following:
> 1. What is the phase's current step, in the plan's words?
> 2. Is the work you're about to do that step, or is it a new problem it uncovered?
> (May or may not benefit from handoff)
> 3. Would a handoff cost less? Estimate the requests left in the phase (every tool
> call is one) and what the next session would need to load. A handoff pays off
> when requests left × (your context − what it needs) > factor × (what it needs + 20k)
> (factor is the session model's cache write/read price ratio: 25 for Codex GPT-6.1 Sol,
> 40 for Opus 5.5's 1-hour TTL; the 20k is an estimated new session's fresh start).
> (If it pays off then hand off, continuing regardless requires user approval)
> When you have run the handoff check, its verdict answers this instead of your estimate.
> 4. Your rationale for why you are/aren't handing off.
> Being "nearly done" counts only as a number of requests left: estimate it, never assume it.
> Begin your final response by repeating 1-4 for each time you did the check, and if there was
> a time that you failed to check.

Next: Phase 2

## Global context

> Constraints, decisions and user rulings that bind more than one phase. One
> line each, tagged with the phase that produced it. Keep it current: fold a
> reversal into the entry it reverses, and delete entries that no longer bind
> any remaining phase. A user's answer to a BLOCKED question is recorded here
> before work resumes.

- [plan] A timer shows for a command once it has run 15 s, and stays until the command ends. "Running" means a `command_execution` turn item in an active status, or a `kind: "command"` entry in the provider thread's `pendingBackgroundTasks` (Claude's background Bash/Monitor settle their item at once; the roster entry outlives it). Antigravity's async commands stay running items, so the same rule covers them.
- [plan] User rulings: background shells get timers too, with no cap (a background dev server counts up for as long as it runs). A provider-native subagent's commands show only in its own child thread, never in the parent's bar. Labels are shown in full and truncated with an ellipsis by the UI; never shortened in code.
- [plan] Label sources: Claude = the Bash/Monitor tool input's `description` (for background shells the roster entry also carries it); Antigravity = `rawInput.toolSummary` on the ACP `execute` tool call (its ACP `title` is just the command line). Both were checked on real data. Fallback when a command has none: its command text. No Codex-specific work; Codex commands get whatever the generic path gives them.
- [plan] The label lives on the turn item as one new optional fork field on the `command_execution` variant in `packages/contracts/src/orchestrationV2.ts` (precedent: `usedTokens` on `OrchestrationV2Subagent`), bounded to a short length where it is set. Do not reuse the item's `title`: web and mobile work-log rows read it for command labels, so that would change the work log.
- [plan] Least-intrusive rule: new logic lives in fork folders (`apps/server/src/fork`, `packages/contracts/src/fork`, `apps/web/src/fork`, `apps/mobile/src/fork`). Upstream files get only inserted lines: the contract field, one spread line where each adapter builds its command item, and the existing RPC/UI hook lines. Keep the `fork.subscribeCommandSteps` RPC and `CommandSteps` service names so the six existing RPC hook sites (rpc.ts, RpcAuthorization, RpcInstrumentation, ws.ts, client rpc tags, client orchestration atom) stay untouched. List every hook in `fork/patches.md`.
- [plan] Removing a hook restores the upstream text exactly. Check each touched upstream file with `git diff upstream/main -- <file>` (fetch first): only the hooks this plan keeps may remain.
- [plan] The wire carries every running command (id, label, start time) and the client hides those under 15 s, since it already ticks every second; the server needs no timers. Running state is in-memory and rebuilt from events, with no seeding from the projection at startup: a restart ends provider processes, and stored items left `running` by a crash would show bogus timers.
- [plan] Clients: web and `apps/mobile` (React Native). `apps/mobile-nitro` is not covered, as before. Timer labels are agent content, so there is no new copy to translate.

- [Phase 1] Orchestrator ruling: the upstream-hook check diffs against `git merge-base HEAD upstream/main`, not `upstream/main` itself (upstream has moved on). `check:changed` may be verified split: lint and types on Windows, tests in WSL (WSL's type checker gets OOM-killed). Don't push semantic-emerald; its branch carries unrelated unpushed commits, the user pushes it.

## Phases

> Tag a phase `[in progress]` when you start it, `[done]` when its Verify
> passes. Untagged means untouched.
> Work until the current phase is done, then stop; do not start the next one.
> REMEMBER!! If most of your context is no longer relevant to the rest of the
> phase and much of the phase remains, load the `handoff-check` skill and follow it.
> Verify passes: load the `phase-done` skill.
> A future phase that turns out wrong is edited only with the user's approval.

### 1. The hook-based t3-emit timers are gone, in the repo and outside it [done]

Removed the CLI, HTTP and provider hooks, the Windows shims, and the user doc. `CommandSteps` drops the old history table at startup, streams an empty step list, and still serves subagent token counts.
Verified 13 changed-file tests, Windows lint and types, 597 WSL tests, cleanup searches, the merge-base hook diff, and semantic-emerald `make`.
Semantic-emerald cleanup is in local commit `bc160bf0a`. The user will push that branch. Delete the laptop shims after its next update.

### 2. Claude threads show automatic timers

**Outcome:** In a Claude thread, a foreground or background shell command that has run 15 s shows `<description> m:ss` above the composer on web and mobile, and the timer disappears when the command ends. The build is installed as the user's daily app for them to test.

**Steps:**
1. In `apps/server/src/fork/CommandSteps.ts`, track running commands per thread from the events the service already follows (`turn-item.updated`, `provider-thread.updated`), following the "Running" rule in Global context, and stream them through `subscribe`.
2. Change `RunningCommandSteps` in `packages/contracts/src/fork/commandSteps.ts` to carry a stable id (the turn item id), the label and the start time.
3. Add the optional label field to the `command_execution` turn item, and set it in the Claude adapter's command-item construction (around the `itemType === "command_execution"` branch, where `input.toolInput` is in scope) with one spread line that calls a fork helper.
4. Update `apps/web/src/fork/ContextWindowIndicator.tsx` and `apps/mobile/src/fork/ContextWindowIndicator.tsx`: show only commands at 15 s or more, as label plus elapsed, truncated to fit without wrapping the bar onto extra lines; on web, show the full label on hover.
5. Write a user doc in `docs/user/` for the new behavior (Claude only for now), and add the new hooks to `fork/patches.md`.
6. Run the integrated pass, commit, then run `fork/update-app.ps1` as the session's last action.

**Verify:** `vp test run` on the changed test files passes; `vp run check:changed <main sha>` passes; `git diff upstream/main` on each touched upstream file shows only the hooks listed in `fork/patches.md`. In a dev server (`test-t3-app`) with a cheap Claude model: a foreground `sleep 40` shows no timer before 15 s, then shows its description counting up, then disappears when it ends; a background `sleep 60` does the same; a subagent's long command shows in the child thread and not in the parent.

**Implementer notes:**
- The previous version of `CommandSteps.ts` (before the last phase's commit) has a `backgroundCommandItems` query that shows how the background roster is read: `git log -p -- apps/server/src/fork/CommandSteps.ts`.
- Stage by path; never `git add -A`.
- Test keep bar ([15_testing.md](../../docs/internals/15_testing.md)): one service test covering foreground, background-roster and settle transitions is enough.

### 3. Antigravity threads show automatic timers

**Outcome:** In an Antigravity thread, a command that has run 15 s shows its `toolSummary` label and elapsed time, including async commands that outlive their prompt.

**Steps:**
1. In `packages/provider-acp/src/server/adapter.ts`, case `"execute"` of the command-item builder (around the `type: "command_execution"` return), set the label from `rawInput.toolSummary` with one spread line calling a fork helper. Check whether the `default` branch's `projectAsCommandExecution` path needs it too. Don't change the `"Ran command"` title handling.
2. Extend the user doc to cover Antigravity, and add the hook to `fork/patches.md`.
3. Commit, then run `fork/update-app.ps1` as the session's last action.

**Verify:** `apps/server/src/orchestration-v2/Adapters/AntigravityAdapterV2.test.ts` passes, with a case proving the label comes from `toolSummary`; `vp run check:changed <main sha>` passes; in a dev server with Antigravity, a `sleep 40`-style command shows its summary after 15 s and clears at the end.

**Implementer notes:** Antigravity adds `toolSummary` to every tool's `rawInput`; `AntigravityProtocol.ts` strips it only from T3's own MCP calls, so it reaches the execute case intact. ACP `tool_call_update`s that omit `rawInput` must not erase a label that was already set. Stage by path; never `git add -A`.
