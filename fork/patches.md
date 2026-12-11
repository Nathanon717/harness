# Fork hooks in upstream files

Every line the fork adds to an upstream file, so a merge conflict there is easy to place.

## Context window indicator

Shows `ctx 123k` above the composer. Code: `apps/web/src/fork/ContextWindowIndicator.tsx`.

- `apps/web/src/components/ChatView.tsx`: one import line, and `<ContextWindowIndicator snapshot={activeContextWindow} />` right after `<ChildThreadApprovals …/>`, above the composer surface.
- `apps/mobile/src/features/threads/ThreadComposer.tsx`: one import line, and `<ContextWindowIndicator />` right before `<ComposerSurface`. Code: `apps/mobile/src/fork/ContextWindowIndicator.tsx`.
- `apps/mobile/src/features/threads/ThreadDetailScreen.tsx`: one import line, and `<ContextWindowIndicator />` right before `<ProviderSubagentBar`, since provider-native subagent threads render that bar instead of `ThreadComposer`.
- `apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts`: one import line, and an `if (message.type === "assistant" && frameParentToolUseId !== null …)` block in `handleSdkMessageFrame`, right after the pending-subagent-frame buffering `return` and before `isClaudeBackgroundTasksChangedMessage`. Claude subagent threads have no provider turn, so it upserts one on the child thread with each subagent reply's usage. Code: `apps/server/src/fork/claudeSubagentContextUsage.ts`.
- `apps/server/src/orchestration-v2/testkit/fixtures/subagent/claude_output.ts`: the child projection's `providerTurns` assertion expects that one context turn instead of none.

## Phone push without T3 Connect

The server sends FCM pushes itself when `T3CODE_FCM_SERVICE_ACCOUNT_FILE` names a Firebase service-account key. Code: `apps/server/src/fork/FcmPush.ts`, `apps/server/src/fork/pushCommand.ts` (`t3 push send`), `packages/contracts/src/fork/pushDevices.ts`.

- `packages/contracts/src/index.ts`: `export * from "./fork/pushDevices.ts";` at the end.
- `packages/contracts/src/rpc.ts`: one import line; `serverRegisterPushDevice` / `serverUnregisterPushDevice` in `WS_METHODS` after `serverRefreshUsageRates`; their two `Rpc.make` definitions before `WsServerSignalProcessRpc`; both in the RPC group after `WsServerRefreshUsageRatesRpc`.
- `packages/contracts/src/clientRpcPermissions.ts`: both methods after `serverCheckOtlpEndpoint`.
- `apps/server/src/auth/RpcAuthorization.ts`: both methods after `serverRefreshUsageRates`.
- `apps/server/src/observability/RpcInstrumentation.ts`: both methods after `serverRefreshUsageRates`.
- `apps/server/src/ws.ts`: one import line, `const fcmPush = yield* FcmPush.optionalHandlers;` before `otlpEndpointCheck`, and both handlers after `serverRefreshUsageRates`.
- `apps/server/src/server.ts`: one import line, and `Layer.provideMerge(SecretCheck.layer)` became `Layer.provideMerge(Layer.merge(SecretCheck.layer, FcmPush.layer))` (the pipe is at its 20-argument limit).
- `apps/server/src/binCli.ts`: one import line, and `pushCommand` after `themeCommand`.
