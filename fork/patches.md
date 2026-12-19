# Fork hooks in upstream files

Every line the fork adds to an upstream file, so a merge conflict there is easy to place.

## Context window indicator

Shows `ctx 123k` above the composer. Code: `apps/web/src/fork/ContextWindowIndicator.tsx`.

- `apps/web/src/components/ChatView.tsx`: one import line, and `<ContextWindowIndicator>` right after `<ChildThreadApprovals …/>`, above the composer surface. It receives the context snapshot and the server thread reference for running step timers.
- `apps/mobile/src/features/threads/ThreadComposer.tsx`: one import line, and `<ContextWindowIndicator />` right before `<ComposerSurface`. Code: `apps/mobile/src/fork/ContextWindowIndicator.tsx`.
- `apps/mobile/src/features/threads/ThreadDetailScreen.tsx`: one import line, and `<ContextWindowIndicator />` right before `<ProviderSubagentBar`, since provider-native subagent threads render that bar instead of `ThreadComposer`.
- `apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts`: one import line, and an `if (message.type === "assistant" && frameParentToolUseId !== null …)` block in `handleSdkMessageFrame`, right after the pending-subagent-frame buffering `return` and before `isClaudeBackgroundTasksChangedMessage`. Claude subagent threads have no provider turn, so it upserts one on the child thread with each subagent reply's usage. Code: `apps/server/src/fork/claudeSubagentContextUsage.ts`.
- `apps/server/src/orchestration-v2/testkit/fixtures/subagent/claude_output.ts`: the child projection's `providerTurns` assertion expects that one context turn instead of none.

## Live dev web UI

`vp run dev:live` serves the dev web UI (live reload) through the installed app's server on 3773, so it shows the same sessions and database as the Windows app. It starts no dev backend, so server changes take effect only after `fork/update-app.ps1`. With no dev backend nothing prints a pairing URL, so `fork/dev-live.mjs` mints one from the live server with `pair` and points it at the Vite origin.

- `package.json`: one `"dev:live"` script line (`node fork/dev-live.mjs`), after `"dev:web"`.

## Automatic command timers

The step subscription streams running foreground and background commands. The web and mobile context window indicators show their labels and elapsed time after 15 seconds.

- `packages/contracts/src/orchestrationV2.ts`: one optional `commandTimerLabel` field on command execution turn items and their JSON form.
- `apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts`: one import and one spread in the command execution item builder to capture the Claude tool description.
- `apps/server/src/server.ts` provides the shared command step service to the WebSocket routes.
- `packages/contracts/src/rpc.ts`: imports and exports the fork schemas, declares `fork.subscribeCommandSteps` and registers its streaming RPC.
- `apps/server/src/auth/RpcAuthorization.ts`: requires orchestration read access for the step subscription.
- `apps/server/src/observability/RpcInstrumentation.ts`: registers the step subscription in the orchestration RPC aggregate.
- `apps/server/src/ws.ts`: passes the shared service into the socket handler and routes the subscription to it. `apps/server/src/ws.test.ts` and `apps/server/integration/wireTransferBenchmark.integration.test.ts` supply a service mock to their HTTP route fixtures.
- `packages/client-runtime/src/rpc/client.ts`: includes the step subscription in the streaming RPC tags.
- `packages/client-runtime/src/state/orchestration.ts`: exposes the step subscription as a thread-scoped atom family.

## Subagent token counts

The mobile agents sheet shows each subagent's token count in place of the status label, in the label's color, falling back to the label before the first count. The thread list is unchanged. The `fork.subscribeThreadTokens` stream starts from the thread's newest stored usage and follows `provider-turn.updated` and `provider-thread.updated`: provider turns carry it for Claude and Codex, while ACP providers (Antigravity among them) report it only as the provider thread's `contextUsage`; it rides on the `CommandSteps` service. Code: `apps/server/src/fork/threadTokens.ts`, `packages/contracts/src/fork/threadTokens.ts`, `apps/mobile/src/fork/SubagentTokens.tsx`.

- `packages/contracts/src/rpc.ts`, `apps/server/src/auth/RpcAuthorization.ts`, `apps/server/src/observability/RpcInstrumentation.ts`, `apps/server/src/ws.ts`, `packages/client-runtime/src/rpc/client.ts`, `packages/client-runtime/src/state/orchestration.ts`: one line or block each beside the `subscribeCommandSteps` hooks above.
- `apps/mobile/src/features/threads/ThreadAgentsSheet.tsx`: one import line, and `<SubagentTokens … fallback={presentation.statusLabel} />` inside the agent row's status label `<Text>`.
- `apps/mobile/src/features/threads/thread-subagent-group.tsx`: one import line. The in-chat agent row drops its status label and has `<SubagentTokensLabel …/>` before `<AgentElapsed>`.
- `apps/web/src/components/chat/V2LifecycleRow.tsx`: one import line, and `<SubagentTokens …/>` before `<AgentElapsed>` in the in-chat subagent row's trailing part, so its activity text truncates earlier. Code: `apps/web/src/fork/SubagentTokens.tsx`.
- `apps/web/src/components/chat/ThreadRelationshipsControl.tsx`: one import line, and `<SubagentTokens … inline />` before the lineage row's compact `<AgentElapsed>`.

Antigravity's native children have child threads but no provider turns, so their count comes from the newest `PLANNER_RESPONSE` usage in each child's transcript (`apps/server/src/fork/antigravityChildTokens.ts`), carried on the subagent record as `usedTokens`. The token stream falls back to that record, and its `subagent.updated` events on the parent thread, for an Antigravity child.

- `packages/contracts/src/orchestrationV2.ts`: the optional `usedTokens` field on `OrchestrationV2Subagent`, after `executedModel`.
- `apps/server/src/provider/acp/AntigravityChildWork.ts`: one import, and `readAntigravitySubagentTranscript` returns `usedTokens` beside `model` (summed across a batch's children).
- `packages/provider-acp/src/server/adapter.ts`: `readSubagentTranscript`'s result type gains `usedTokens`, and `drainSubagentTranscript` emits `subagent.updated` when it or the model changes.

## Plan formatting

Plan files carry protocol lines that sync rewrites verbatim, so the formatter must leave them alone.

- `vite.config.ts`: `"fork/plans/**"` in `fmt.ignorePatterns`, after `".macroscope/ignore.md"`.

## Device hub error details

A failed device screenshot shows the hub's own error (such as an adb deadline) in place of "The device hub could not complete the request", so an agent can tell an overloaded emulator from a closed one.

- `packages/contracts/src/device.ts`: an optional `detail` field on `DeviceOperationError`, and one `if` at the top of its `message` that uses it for `hub_rejected`.
- `apps/server/src/device/DeviceHubOperations.ts`: `hubErrorDetail` and `isDeviceOperationError` beside the top-level constants, and `screenshot` reads the hub's error body instead of `filterStatusOk`.
- `apps/server/src/mcp/McpHttpServer.ts`: the `device_screenshot` `hub_rejected` advice adds a cold boot for repeated command deadlines.
