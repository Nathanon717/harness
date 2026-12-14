# Command step timers

> Lines starting with `>` are protocol. Follow them, never edit them.
> This plan is deleted once complete. Nothing outside it (docs, code, comments)
> may name it, its phases or its sections, or otherwise stop making sense
> without it.

**Goal:** Build and test suites announce their own steps (`t3-emit start build` / `t3-emit end build`), and T3 Code shows a live timer for the running step above the composer, on web and on the user's phone.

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

- [plan] The signal comes from the suite itself. A project adds `t3-emit` calls to its own scripts or test setup/teardown once; agents never type them and never need instructions about them. Nothing keys on the command string.
- [plan] v1 is `t3-emit start <id>` and `t3-emit end <id> [--fail]` only. The user rejected a `run <id> -- cmd` wrapper form, metrics, per-test timing, first-party test reporters, ETAs, a history UI and slowdown tracking. Don't add them.
- [plan] `id` is `[a-z0-9._-]`, 1–64 chars. Anything invalid is dropped silently.
- [plan] `t3-emit` must never affect the command it runs inside: missing env vars, an unreachable server or any error means it exits 0 with no output. Each call is capped at ~300 ms.
- [plan] Event timestamps come from the emitter, not the server, so late delivery doesn't skew durations.
- [1] Claude Code and Codex emit step events. Other providers are outside v1. The route derives a step-only bearer from the MCP session credential, with the same thread attribution, expiration and revocation.
- [plan] A step attaches to the thread's most recently started `command_execution` item that is still running. The user accepted that this can be wrong when one thread runs several shells at once.
- [plan] When that command finishes, any step still open becomes `interrupted`. An `end` with no open `start` is ignored. A `start` for an id already open restarts it. Nested steps are shown flat, in start order.
- [plan] Each finished step is also stored as `{project, id, startedAt, durationMs, status}` for future ETA and slowdown features. v1 has no UI for this history.
- [plan] UI is deliberately minimal: a timer above the composer, beside the existing fork `ctx 123k` indicator (`ContextWindowIndicator`, hooked in as listed in `fork/patches.md`). It shows each running step in the thread as `build 0:23`, and is hidden when no step is running. Finished steps, outcomes and per-command display are out of scope for v1. The timer ticks on the client from the start timestamp, about once a second, with no continuously repainting animation.
- [plan] Clients: web, desktop (same web UI) and `apps/mobile`, which the user drives remotely from their Android phone. `apps/mobile-nitro` is not supported in v1.
- [plan] Fork rules (fork/AGENTS.md): fork code goes in each app's `src/fork/`. Upstream files get only minimal inserted hook lines, and each one is listed in `fork/patches.md`. Work on `main`.

## Phases

> Tag a phase `[in progress]` when you start it, `[done]` when its Verify
> passes. Untagged means untouched.
> Work until the current phase is done, then stop; do not start the next one.
> REMEMBER!! If most of your context is no longer relevant to the rest of the
> phase and much of the phase remains, load the `handoff-check` skill and follow it.
> Verify passes: load the `phase-done` skill.
> A future phase that turns out wrong is edited only with the user's approval.

### 1. `t3-emit` events reach the server from a real agent shell [done]

- `apps/server/src/fork/commandStepHttp.ts` logs validated events with the thread from the session registry. Codex puts the URL and bearer in per-thread shell config because its app-server is shared.
- An isolated Windows dev server logged both events for Claude Haiku 5.5 and Codex Luna under their respective threads. Plain cmd, PowerShell and Git Bash were silent and exited 0.
- Targeted checks passed. The adapter test run excluded the two known Windows Claude failures listed in `fork/baseline.md`. The real-provider proof needed the dev server outside the sandbox for provider connectivity.

### 2. Running steps are thread state that clients receive

**Outcome:** Step events become each thread's set of running steps, following the Global context rules. A step remembers which `command_execution` item it attached to (the most recent running one), so it closes as `interrupted` when that command finishes. A repeated `start` restarts the step, and an `end` with no `start` is ignored. Clients receive the running set for a thread, it is correct after a reconnect, and each finished step is written to a history store.

**Steps:**
1. Choose where the running-step state lives and how clients get it: a field on existing thread state that already syncs, or a fork-side store with its own small subscription. Pick whichever needs fewer upstream edits and still gives a correct state after a reconnect. Read `docs/internals/01_architecture.md` and `16_performance-regressions.md` first: steps change rarely, and no per-tick data goes on the wire.
2. Implement the attach and close rules as an Effect service in `apps/server/src/fork/`. Hook it into the event route from Phase 1 and into wherever a command item settles.
3. Add the history store (`{project, id, startedAt, durationMs, status}`) following how other small fork or server tables are persisted.
4. Expose the step state in `packages/client-runtime` so web and mobile can read it.

**Verify:** Server tests cover attach, interrupted-on-exit, restart, orphan end and the history write, and pass with `vp test run <files>`. In a real thread, `t3-emit start a; sleep 1; t3-emit end a; t3-emit start b; exit 1` makes a client subscription see `a` running then gone, then `b` running then gone (interrupted), and the history store holds `a` ok and `b` interrupted. `vp run check <paths>` is clean.

**Implementer notes:** Follow `docs/internals/15_testing.md`: no sleeps or polling in tests. List every upstream hook line in `fork/patches.md`.

### 3. The timer shows above the composer on web, desktop and phone

**Outcome:** Above the composer, next to `ctx 123k`, each running step shows as `build 0:23`, ticking live, and disappears when the step ends. This works on web (and so desktop) and in `apps/mobile`, and it's verified on the user's Android phone through the T3 Code Dev app. A short user doc explains how a project adds `t3-emit` calls.

**Steps:**
1. Render the timer from the existing `ContextWindowIndicator` components (`apps/web/src/fork/` and `apps/mobile/src/fork/`), or from a sibling fork component placed beside them, so the existing hook lines in `fork/patches.md` cover it if possible. Read `docs/internals/10_web-ui.md` and `11_mobile-layout.md` first.
2. Drive the ticking from one shared ~1 s interval that runs only while a step is running.
3. Check it at ~400 px width on web.
4. Ship to the phone following `fork/phone-dev.md` (JS-only changes need no new APK). Ask the user to open a thread on their phone where a command emits steps, and confirm it looks right, including correct elapsed time after backgrounding and reopening the app mid-step.
5. Write short `docs/user/` guidance: what the feature does, the two commands, an example in a `package.json` script and in a test suite's setup/teardown, and the fact that `t3-emit` does nothing outside T3 Code.
6. Update `fork/patches.md` with any new hook lines.

**Verify:** A real thread in the `test-t3-app` flow shows the timer appear, tick and disappear on web. The user confirms the same on their phone, including after reopening the app. `vp run check <paths>` is clean.
