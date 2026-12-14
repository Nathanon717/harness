// oxlint-disable effecttsgo/node-builtin-import -- The probe runs the standalone Node entrypoint against a loopback fixture.
import * as NodeChildProcess from "node:child_process";
import * as NodeHttp from "node:http";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

const execFile = NodeUtil.promisify(NodeChildProcess.execFile);
const entrypoint = NodeURL.fileURLToPath(new URL("../bin.ts", import.meta.url));

it.live("exits quietly when reporting is disabled, refused, or stalls", () =>
  Effect.gen(function* () {
    let requests = 0;
    const server = yield* Effect.acquireRelease(
      Effect.sync(() =>
        NodeHttp.createServer((request) => {
          requests++;
          request.resume();
        }),
      ),
      (server) =>
        Effect.promise(async () => {
          server.closeAllConnections();
          await server[Symbol.asyncDispose]();
        }),
    );
    yield* Effect.promise(
      () =>
        new Promise<void>((resolve, reject) => {
          server.once("error", reject);
          server.listen(0, "127.0.0.1", () => {
            server.off("error", reject);
            resolve();
          });
        }),
    );
    const address = server.address();
    if (address === null || typeof address === "string") {
      return yield* Effect.die("Expected a loopback TCP address");
    }
    const stalledUrl = `http://127.0.0.1:${address.port}/api/fork/command-step`;
    const authorization = "Bearer test-step-token";

    for (const [url, auth, expectedRequests] of [
      [undefined, undefined, 0],
      [stalledUrl, undefined, 0],
      [undefined, authorization, 0],
      ["http://127.0.0.1:0/api/fork/command-step", authorization, 0],
      [stalledUrl, authorization, 1],
    ] as const) {
      const { stdout, stderr } = yield* Effect.promise((signal) =>
        execFile(process.execPath, [entrypoint, "__t3-emit", "start", "build"], {
          env: { ...process.env, T3_STEP_URL: url, T3_STEP_AUTH: auth },
          // Allow process startup and scheduling overhead around the emitter's network deadline.
          timeout: 1_000,
          signal,
        }),
      );
      assert.strictEqual(stdout, "");
      assert.strictEqual(stderr, "");
      assert.strictEqual(requests, expectedRequests);
    }
  }),
);
