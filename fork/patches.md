# Fork hooks in upstream files

Every line the fork adds to an upstream file, so a merge conflict there is easy to place.

## Context window indicator

Shows `ctx 123k` above the composer. Code: `apps/web/src/fork/ContextWindowIndicator.tsx`.

- `apps/web/src/components/ChatView.tsx`: one import line, and `<ContextWindowIndicator snapshot={activeContextWindow} />` right after `<ChildThreadApprovals …/>`, above the composer surface.
- `apps/mobile/src/features/threads/ThreadComposer.tsx`: one import line, and `<ContextWindowIndicator />` right before `<ComposerSurface`. Code: `apps/mobile/src/fork/ContextWindowIndicator.tsx`.
- `apps/mobile/src/features/threads/ThreadDetailScreen.tsx`: one import line, and `<ContextWindowIndicator />` right before `<ProviderSubagentBar`, since provider-native subagent threads render that bar instead of `ThreadComposer`.
- `apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts`: one import line, and an `if (message.type === "assistant" && frameParentToolUseId !== null …)` block in `handleSdkMessageFrame`, right after the pending-subagent-frame buffering `return` and before `isClaudeBackgroundTasksChangedMessage`. Claude subagent threads have no provider turn, so it upserts one on the child thread with each subagent reply's usage. Code: `apps/server/src/fork/claudeSubagentContextUsage.ts`.
- `apps/server/src/orchestration-v2/testkit/fixtures/subagent/claude_output.ts`: the child projection's `providerTurns` assertion expects that one context turn instead of none.

## Live dev web UI

`vp run dev:live` serves the dev web UI (live reload) through the installed app's server on 3773, so it shows the same sessions and database as the Windows app. It starts no dev backend, so server changes take effect only after `fork/update-app.ps1`. With no dev backend nothing prints a pairing URL, so `fork/dev-live.mjs` mints one from the live server with `pair` and points it at the Vite origin.

- `package.json`: one `"dev:live"` script line (`node fork/dev-live.mjs`), after `"dev:web"`.
