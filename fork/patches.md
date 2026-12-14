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

## Command step events

The server installs `t3-emit` shims in its state directory and accepts thread-scoped events. Implementation is in `apps/server/src/fork/commandStep*.ts`.

- `apps/server/src/bin.ts`: dispatches the hidden `__t3-emit` command before loading the full CLI.
- `apps/server/src/server.ts`: imports and registers the fork HTTP route and shim installer.
- `apps/server/src/mcp/McpSessionRegistry.ts`: derives a step-only bearer at MCP credential issuance and resolves it against the same thread, liveness window and revocation. `McpSessionRegistry.test.ts` checks the credential boundary and revocation.
- `packages/provider-core/src/server/mcpSession.ts`: adds the optional step bearer to the in-process session config.
- `apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts`: prepends the shim directory to the adapter's PATH and adds the per-session URL and bearer to query launches.
- `apps/server/src/orchestration-v2/Adapters/CodexAdapterV2.ts`: prepends the shim directory to the app-server PATH and adds the per-session URL and bearer to per-thread shell config.
