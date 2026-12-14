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

import { parseBearerToken } from "../auth/EnvironmentAuth.ts";
import { McpSessionRegistry } from "../mcp/McpSessionRegistry.ts";
import { commandStepRoute } from "./commandStepCredential.ts";
import * as CommandStepShims from "./commandStepShims.ts";

const fields = {
  id: Schema.String.check(Schema.isPattern(/^[a-z0-9._-]{1,64}$/)),
  ts: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
};

const event = Schema.Union([
  Schema.Struct({ ...fields, type: Schema.Literal("start") }),
  Schema.Struct({
    ...fields,
    type: Schema.Literal("end"),
    status: Schema.optional(Schema.Literals(["ok", "failed"])),
  }),
]);

const route = HttpRouter.add(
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
      yield* Effect.logInfo("command step", { threadId: scope.thread.threadId, ...step });
    }
    return HttpServerResponse.empty({ status: 204 });
  }),
);

export const layer = Layer.mergeAll(route, CommandStepShims.layer);
