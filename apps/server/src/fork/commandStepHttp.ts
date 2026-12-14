import * as ByteSize from "effect/ByteSize";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import {
  HttpIncomingMessage,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";
import { CommandStepId, CommandStepTimestamp } from "@t3tools/contracts";

import { parseBearerToken } from "../auth/EnvironmentAuth.ts";
import { McpSessionRegistry } from "../mcp/McpSessionRegistry.ts";
import { commandStepRoute } from "./commandStepCredential.ts";
import * as CommandStepShims from "./commandStepShims.ts";
import { CommandSteps } from "./CommandSteps.ts";

const fields = {
  id: CommandStepId,
  ts: CommandStepTimestamp,
};

const event = Schema.Union([
  Schema.Struct({ ...fields, type: Schema.Literal("start") }),
  Schema.Struct({
    ...fields,
    type: Schema.Literal("end"),
    status: Schema.optional(Schema.Literals(["ok", "failed"])),
  }),
]);

const route = (steps: CommandSteps["Service"]) =>
  HttpRouter.add(
    "POST",
    commandStepRoute,
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      if (request.headers.origin !== undefined) return HttpServerResponse.empty({ status: 403 });
      const registry = yield* McpSessionRegistry;
      const scope = yield* registry.resolve(parseBearerToken(request) ?? "", "command-step");
      if (scope === undefined) return HttpServerResponse.empty({ status: 401 });

      const step = yield* HttpServerRequest.schemaBodyJson(event).pipe(
        Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(512)),
        Effect.orElseSucceed(() => undefined),
      );
      if (step !== undefined) {
        yield* steps.emit(scope.thread.threadId, step);
      }
      return HttpServerResponse.empty({ status: 204 });
    }),
  );

export const layer = Layer.mergeAll(
  Layer.unwrap(Effect.map(CommandSteps, route)),
  CommandStepShims.layer,
);
