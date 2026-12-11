import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as References from "effect/References";
import { Argument, Command, Flag, GlobalFlag } from "effect/cli";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import { authLocationFlags, resolveCliAuthConfig } from "../cli/config.ts";
import * as FcmPush from "./FcmPush.ts";

const tokenSuffix = (token: string) => `…${token.slice(-8)}`;

const sendCommand = Command.make("send", {
  ...authLocationFlags,
  body: Argument.String("message").pipe(Argument.withDescription("The alert's text.")),
  title: Flag.String("title").pipe(
    Flag.withDescription("The alert's title."),
    Flag.withDefault("T3 Code"),
  ),
}).pipe(
  Command.withDescription(
    "Send a push alert to every phone registered with this server, through the Firebase project in T3CODE_FCM_SERVICE_ACCOUNT_FILE.",
  ),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const logLevel = yield* GlobalFlag.LogLevel;
      const config = yield* resolveCliAuthConfig(flags, logLevel, { quietLogs: true });
      yield* Effect.gen(function* () {
        const push = yield* FcmPush.FcmPush;
        if (!push.configured) {
          return yield* new FcmPush.FcmPushError({
            reason: "T3CODE_FCM_SERVICE_ACCOUNT_FILE is not set",
          });
        }
        const results = yield* push.sendToAll({ title: flags.title, body: flags.body });
        if (results.length === 0) yield* Console.log("No devices are registered.");
        for (const result of results) {
          yield* Console.log(
            result.ok
              ? `${tokenSuffix(result.token)} sent`
              : `${tokenSuffix(result.token)} ${result.status}${result.errorCode === undefined ? "" : ` ${result.errorCode}`}${result.message === undefined ? "" : `: ${result.message}`}`,
          );
        }
        // Callers fall back to another channel when no phone got the alert.
        if (!results.some((result) => result.ok)) {
          yield* Effect.sync(() => {
            process.exitCode = 1;
          });
        }
      }).pipe(
        Effect.provide(
          FcmPush.layer.pipe(
            Layer.provide(ServerSecretStore.layer),
            Layer.provide(ServerConfig.layer(config)),
            Layer.provide(Layer.succeed(References.MinimumLogLevel, "Error")),
          ),
        ),
      );
    }),
  ),
);

export const pushCommand = Command.make("push").pipe(
  Command.withDescription("Phone push alerts sent straight through Firebase, without T3 Connect."),
  Command.withSubcommands([sendCommand]),
);
