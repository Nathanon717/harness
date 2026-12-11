// @effect-diagnostics nodeBuiltinImport:off - generates a throwaway RSA key to check the signed assertion.
import * as NodeCrypto from "node:crypto";

import * as NodeCryptoLayer from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { HttpClient, HttpClientResponse } from "effect/http";

import * as ServerConfig from "../config.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as FcmPush from "./FcmPush.ts";

const { privateKey, publicKey } = NodeCrypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const serviceAccount = {
  project_id: "demo-project",
  client_email: "push@demo-project.iam.gserviceaccount.com",
  private_key: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  token_uri: "https://oauth2.example.test/token",
};

interface SeenRequest {
  readonly url: string;
  readonly authorization: string | undefined;
  readonly body: string;
}

const layerFcmPush = (
  respond: (url: string, body: string) => { status: number; body: unknown },
  seen: Array<SeenRequest>,
) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-fcm-push-test-" });
      const keyFile = path.join(dir, "service-account.json");
      yield* fileSystem.writeFileString(keyFile, JSON.stringify(serviceAccount));
      const httpClient = HttpClient.make((request) =>
        Effect.sync(() => {
          const body =
            request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "";
          seen.push({ url: request.url, authorization: request.headers.authorization, body });
          const reply = respond(request.url, body);
          return HttpClientResponse.fromWeb(
            request,
            new Response(JSON.stringify(reply.body), {
              status: reply.status,
              headers: { "content-type": "application/json" },
            }),
          );
        }),
      );
      return FcmPush.layerWithoutHttpClient.pipe(
        Layer.provide(Layer.succeed(HttpClient.HttpClient, httpClient)),
        Layer.provide(ServerSecretStore.layer),
        Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "t3-fcm-push-state-" })),
        Layer.provide(
          ConfigProvider.layer(
            ConfigProvider.fromEnv({ env: { T3CODE_FCM_SERVICE_ACCOUNT_FILE: keyFile } }),
          ),
        ),
      );
    }),
  );

const fcmReply = (url: string, body: string) => {
  if (url === serviceAccount.token_uri) {
    return { status: 200, body: { access_token: "access-1", expires_in: 3600 } };
  }
  const token = JSON.parse(body).message.token as string;
  if (token === "gone") {
    return {
      status: 404,
      body: {
        error: {
          status: "NOT_FOUND",
          details: [
            {
              "@type": "type.googleapis.com/google.firebase.fcm.v1.FcmError",
              errorCode: "UNREGISTERED",
            },
          ],
        },
      },
    };
  }
  return { status: 200, body: { name: "projects/demo-project/messages/1" } };
};

it.layer(Layer.mergeAll(NodeServices.layer, NodeCryptoLayer.layer))("FcmPush", (it) => {
  it.effect("signs an RS256 assertion the service account's public key verifies", () =>
    Effect.sync(() => {
      const jwt = FcmPush.signServiceAccountAssertion(serviceAccount, 1_000);
      const [header, claims, signature] = jwt.split(".");
      const valid = NodeCrypto.createVerify("RSA-SHA256")
        .update(`${header}.${claims}`)
        .verify(publicKey, signature!, "base64url");
      assert.isTrue(valid);
      assert.deepStrictEqual(JSON.parse(Buffer.from(claims!, "base64url").toString()), {
        iss: serviceAccount.client_email,
        scope: "https://www.googleapis.com/auth/firebase.messaging",
        aud: serviceAccount.token_uri,
        iat: 1_000,
        exp: 4_600,
      });
    }),
  );

  it.effect(
    "sends to registered devices, reuses the access token, and drops unregistered ones",
    () => {
      const seen: Array<SeenRequest> = [];
      return Effect.gen(function* () {
        const push = yield* FcmPush.FcmPush;
        assert.isTrue(push.configured);
        yield* push.registerDevice("phone");
        yield* push.registerDevice("gone");
        yield* push.registerDevice("phone");
        assert.deepStrictEqual(yield* push.listDevices, ["phone", "gone"]);

        const results = yield* push.sendToAll({ title: "Done", body: "Thread finished" });
        assert.deepStrictEqual(
          results.map((result) => [result.token, result.ok]),
          [
            ["phone", true],
            ["gone", false],
          ],
        );
        assert.deepStrictEqual(yield* push.listDevices, ["phone"]);

        yield* push.sendToAll({ title: "Again", body: "Second alert" });
        const tokenRequests = seen.filter((request) => request.url === serviceAccount.token_uri);
        assert.strictEqual(tokenRequests.length, 1);
        const sends = seen.filter((request) => request.url.endsWith("/messages:send"));
        assert.strictEqual(
          sends[0]!.url,
          "https://fcm.googleapis.com/v1/projects/demo-project/messages:send",
        );
        assert.strictEqual(sends[0]!.authorization, "Bearer access-1");
        assert.deepStrictEqual(JSON.parse(sends[0]!.body).message.notification, {
          title: "Done",
          body: "Thread finished",
        });

        yield* push.unregisterDevice("phone");
        assert.deepStrictEqual(yield* push.listDevices, []);
      }).pipe(Effect.provide(layerFcmPush(fcmReply, seen)));
    },
  );

  it.effect("fails the whole send when FCM refuses the credentials", () =>
    Effect.gen(function* () {
      const push = yield* FcmPush.FcmPush;
      yield* push.registerDevice("phone");
      const error = yield* push.sendToAll({ title: "t", body: "b" }).pipe(Effect.flip);
      assert.strictEqual(error._tag, "FcmPushError");
    }).pipe(
      Effect.provide(
        layerFcmPush(
          (url, body) =>
            url === serviceAccount.token_uri
              ? fcmReply(url, body)
              : { status: 401, body: { error: { status: "UNAUTHENTICATED" } } },
          [],
        ),
      ),
    ),
  );
});
