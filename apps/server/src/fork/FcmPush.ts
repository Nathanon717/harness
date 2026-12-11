// @effect-diagnostics nodeBuiltinImport:off - signs the OAuth assertion with RS256, which Effect's crypto service does not expose.
import * as NodeCrypto from "node:crypto";

import { PushDeviceStoreError } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";

const SERVICE_ACCOUNT_ENV = "T3CODE_FCM_SERVICE_ACCOUNT_FILE";
const DEVICE_STORE_SECRET = "fork-push-devices";
const FCM_SCOPE = "https://www.googleapis.com/auth/firebase.messaging";
const DEFAULT_TOKEN_URI = "https://oauth2.googleapis.com/token";
const ACCESS_TOKEN_LIFETIME_SECONDS = 3600;
// Refresh early so a token never expires between the check and FCM reading it.
const ACCESS_TOKEN_REFRESH_MARGIN_MS = 5 * 60 * 1000;
const REQUEST_TIMEOUT = "15 seconds";
/** The Android channel the app creates for agent alerts. */
const AGENT_ALERTS_CHANNEL_ID = "agent-alerts";

export class FcmPushError extends Schema.TaggedError<FcmPushError>()("FcmPushError", {
  reason: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return `FCM push failed: ${this.reason}`;
  }
}

const ServiceAccount = Schema.Struct({
  project_id: Schema.String,
  client_email: Schema.String,
  private_key: Schema.String,
  token_uri: Schema.optional(Schema.String),
});
type ServiceAccount = typeof ServiceAccount.Type;
const decodeServiceAccount = Schema.decodeUnknownEffect(Schema.fromJsonString(ServiceAccount));

const AccessTokenResponse = Schema.Struct({
  access_token: Schema.String,
  expires_in: Schema.optional(Schema.Number),
});

const FcmErrorResponse = Schema.Struct({
  error: Schema.Struct({
    status: Schema.optional(Schema.String),
    message: Schema.optional(Schema.String),
    details: Schema.optional(
      Schema.Array(Schema.Struct({ errorCode: Schema.optional(Schema.String) })),
    ),
  }),
});

const DeviceStore = Schema.Struct({ tokens: Schema.Array(Schema.String) });
const DeviceStoreJson = Schema.fromJsonString(DeviceStore);
const decodeDeviceStore = Schema.decodeUnknownEffect(DeviceStoreJson);
const encodeDeviceStore = Schema.encodeEffect(DeviceStoreJson);

export interface PushMessage {
  readonly title: string;
  readonly body: string;
  /** FCM data values must be strings. */
  readonly data?: Readonly<Record<string, string>>;
}

export type PushDeliveryResult =
  | { readonly token: string; readonly ok: true }
  | {
      readonly token: string;
      readonly ok: false;
      readonly status: string;
      readonly errorCode?: string;
      readonly message?: string;
    };

export class FcmPush extends Context.Service<
  FcmPush,
  {
    /** False when no service-account file is configured; sends then do nothing. */
    readonly configured: boolean;
    readonly registerDevice: (token: string) => Effect.Effect<void, PushDeviceStoreError>;
    readonly unregisterDevice: (token: string) => Effect.Effect<void, PushDeviceStoreError>;
    readonly listDevices: Effect.Effect<ReadonlyArray<string>, PushDeviceStoreError>;
    /** Sends to every registered device; drops tokens FCM reports as unregistered. */
    readonly sendToAll: (
      message: PushMessage,
    ) => Effect.Effect<ReadonlyArray<PushDeliveryResult>, FcmPushError | PushDeviceStoreError>;
    readonly sendToToken: (
      token: string,
      message: PushMessage,
    ) => Effect.Effect<PushDeliveryResult, FcmPushError>;
  }
>()("t3/fork/FcmPush") {}

const base64Url = (value: string) => Buffer.from(value).toString("base64url");

export const signServiceAccountAssertion = (account: ServiceAccount, nowSeconds: number) => {
  const header = base64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = base64Url(
    JSON.stringify({
      iss: account.client_email,
      scope: FCM_SCOPE,
      aud: account.token_uri ?? DEFAULT_TOKEN_URI,
      iat: nowSeconds,
      exp: nowSeconds + ACCESS_TOKEN_LIFETIME_SECONDS,
    }),
  );
  const unsigned = `${header}.${claims}`;
  const signature = NodeCrypto.createSign("RSA-SHA256")
    .update(unsigned)
    .sign(account.private_key, "base64url");
  return `${unsigned}.${signature}`;
};

const buildFcmMessage = (token: string, message: PushMessage) => ({
  message: {
    token,
    notification: { title: message.title, body: message.body },
    ...(message.data === undefined ? {} : { data: message.data }),
    android: {
      priority: "HIGH",
      notification: { channel_id: AGENT_ALERTS_CHANNEL_ID },
    },
  },
});

const make = Effect.gen(function* () {
  const secretStore = yield* ServerSecretStore.ServerSecretStore;
  const fileSystem = yield* FileSystem.FileSystem;
  const httpClient = yield* HttpClient.HttpClient;
  const serviceAccountFile = yield* Config.String(SERVICE_ACCOUNT_ENV).pipe(
    Config.option,
    Config.map(Option.filter((path) => path.trim().length > 0)),
  );

  const storeLock = yield* Semaphore.make(1);
  const tokenLock = yield* Semaphore.make(1);
  const cachedAccessToken = yield* Ref.make(
    Option.none<{ readonly token: string; readonly expiresAtMs: number }>(),
  );

  const storeError = (cause: unknown) => new PushDeviceStoreError({ cause });

  const readTokens = secretStore.get(DEVICE_STORE_SECRET).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.succeed<ReadonlyArray<string>>([]),
        onSome: (bytes) =>
          decodeDeviceStore(new TextDecoder().decode(bytes)).pipe(
            Effect.map((store) => store.tokens),
          ),
      }),
    ),
    Effect.mapError(storeError),
  );

  const updateTokens = (update: (tokens: ReadonlyArray<string>) => ReadonlyArray<string>) =>
    storeLock.withPermits(1)(
      Effect.gen(function* () {
        const current = yield* readTokens;
        const next = update(current);
        if (next.length === current.length && next.every((token, i) => token === current[i])) {
          return;
        }
        const json = yield* encodeDeviceStore({ tokens: [...next] }).pipe(
          Effect.mapError(storeError),
        );
        yield* secretStore
          .set(DEVICE_STORE_SECRET, new TextEncoder().encode(json))
          .pipe(Effect.mapError(storeError));
      }),
    );

  const registerDevice = (token: string) =>
    updateTokens((tokens) => (tokens.includes(token) ? tokens : [...tokens, token])).pipe(
      Effect.withSpan("FcmPush.registerDevice"),
    );
  const unregisterDevice = (token: string) =>
    updateTokens((tokens) => tokens.filter((existing) => existing !== token)).pipe(
      Effect.withSpan("FcmPush.unregisterDevice"),
    );

  const readServiceAccount = Effect.gen(function* () {
    if (Option.isNone(serviceAccountFile)) {
      return yield* new FcmPushError({ reason: `${SERVICE_ACCOUNT_ENV} is not set` });
    }
    const text = yield* fileSystem
      .readFileString(serviceAccountFile.value)
      .pipe(
        Effect.mapError(
          (cause) => new FcmPushError({ reason: "could not read the service-account file", cause }),
        ),
      );
    // Never include the decode error: it would quote the file, private key included.
    return yield* decodeServiceAccount(text).pipe(
      Effect.mapError(
        () =>
          new FcmPushError({
            reason: "the service-account file is not a Google service-account key",
          }),
      ),
    );
  });

  const fetchAccessToken = Effect.fn("FcmPush.fetchAccessToken")(function* (
    account: ServiceAccount,
  ) {
    const nowMs = yield* Clock.currentTimeMillis;
    const assertion = yield* Effect.try({
      try: () => signServiceAccountAssertion(account, Math.floor(nowMs / 1000)),
      catch: () => new FcmPushError({ reason: "could not sign with the service-account key" }),
    });
    const response = yield* HttpClientRequest.post(account.token_uri ?? DEFAULT_TOKEN_URI).pipe(
      HttpClientRequest.bodyUrlParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion,
      }),
      httpClient.execute,
      Effect.timeout(REQUEST_TIMEOUT),
      Effect.mapError(
        (cause) => new FcmPushError({ reason: "the OAuth token request failed", cause }),
      ),
    );
    if (response.status < 200 || response.status >= 300) {
      const body = yield* response.text.pipe(Effect.orElseSucceed(() => ""));
      return yield* new FcmPushError({
        reason: `the OAuth token request returned ${response.status}: ${body.slice(0, 500)}`,
      });
    }
    const parsed = yield* HttpClientResponse.schemaBodyJson(AccessTokenResponse)(response).pipe(
      Effect.mapError(
        (cause) => new FcmPushError({ reason: "unexpected OAuth token response", cause }),
      ),
    );
    const lifetimeMs = (parsed.expires_in ?? ACCESS_TOKEN_LIFETIME_SECONDS) * 1000;
    return { token: parsed.access_token, expiresAtMs: nowMs + lifetimeMs };
  });

  const accessToken = (account: ServiceAccount) =>
    tokenLock.withPermits(1)(
      Effect.gen(function* () {
        const nowMs = yield* Clock.currentTimeMillis;
        const cached = yield* Ref.get(cachedAccessToken);
        if (
          Option.isSome(cached) &&
          cached.value.expiresAtMs - ACCESS_TOKEN_REFRESH_MARGIN_MS > nowMs
        ) {
          return cached.value.token;
        }
        const fresh = yield* fetchAccessToken(account);
        yield* Ref.set(cachedAccessToken, Option.some(fresh));
        return fresh.token;
      }),
    );

  const sendOne = Effect.fn("FcmPush.sendOne")(function* (
    account: ServiceAccount,
    bearer: string,
    token: string,
    message: PushMessage,
  ): Effect.fn.Return<PushDeliveryResult, FcmPushError> {
    const response = yield* HttpClientRequest.post(
      `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(account.project_id)}/messages:send`,
    ).pipe(
      HttpClientRequest.bearerToken(bearer),
      HttpClientRequest.bodyJson(buildFcmMessage(token, message)),
      Effect.flatMap(httpClient.execute),
      Effect.timeout(REQUEST_TIMEOUT),
      Effect.mapError((cause) => new FcmPushError({ reason: "the FCM request failed", cause })),
    );
    if (response.status >= 200 && response.status < 300) {
      yield* Effect.ignore(response.text);
      return { token, ok: true } as const;
    }
    const failure = yield* HttpClientResponse.schemaBodyJson(FcmErrorResponse)(response).pipe(
      Effect.option,
    );
    const error = Option.map(failure, (body) => body.error);
    const errorCode = Option.flatMapNullishOr(
      error,
      (value) => value.details?.find((detail) => detail.errorCode !== undefined)?.errorCode,
    );
    const statusText = Option.flatMapNullishOr(error, (value) => value.status);
    const messageText = Option.flatMapNullishOr(error, (value) => value.message);
    return {
      token,
      ok: false,
      status: Option.getOrElse(statusText, () => `HTTP ${response.status}`),
      ...(Option.isSome(errorCode) ? { errorCode: errorCode.value } : {}),
      ...(Option.isSome(messageText) ? { message: messageText.value } : {}),
    } as const;
  });

  // An auth failure is the same for every token, so it fails the send instead of each result.
  const isAuthFailure = (result: PushDeliveryResult) =>
    !result.ok && (result.status === "UNAUTHENTICATED" || result.status === "PERMISSION_DENIED");

  const sendToTokens = Effect.fn("FcmPush.sendToTokens")(function* (
    tokens: ReadonlyArray<string>,
    message: PushMessage,
  ) {
    if (tokens.length === 0) return [];
    const account = yield* readServiceAccount;
    const bearer = yield* accessToken(account);
    const results = yield* Effect.forEach(
      tokens,
      (token) => sendOne(account, bearer, token, message),
      { concurrency: 4 },
    );
    const authFailure = results.find(isAuthFailure);
    if (authFailure !== undefined && !authFailure.ok) {
      yield* Ref.set(cachedAccessToken, Option.none());
      return yield* new FcmPushError({
        reason: `FCM refused the credentials: ${authFailure.status} ${authFailure.message ?? ""}`,
      });
    }
    return results;
  });

  const sendToAll = Effect.fn("FcmPush.sendToAll")(function* (message: PushMessage) {
    const tokens = yield* readTokens;
    const results = yield* sendToTokens(tokens, message);
    const unregistered = new Set(
      results.flatMap((result) =>
        !result.ok && result.errorCode === "UNREGISTERED" ? [result.token] : [],
      ),
    );
    if (unregistered.size > 0) {
      yield* updateTokens((current) => current.filter((token) => !unregistered.has(token)));
    }
    return results;
  });

  const sendToToken = Effect.fn("FcmPush.sendToToken")(function* (
    token: string,
    message: PushMessage,
  ) {
    const [result] = yield* sendToTokens([token], message);
    return result!;
  });

  return FcmPush.of({
    configured: Option.isSome(serviceAccountFile),
    registerDevice,
    unregisterDevice,
    listDevices: readTokens,
    sendToAll,
    sendToToken,
  });
});

// Optional so upstream tests that build the WS layer need no FcmPush mock.
export const optionalHandlers = Effect.serviceOption(FcmPush).pipe(
  Effect.map((service) => {
    const unavailable = Effect.fail(
      new PushDeviceStoreError({ cause: new Error("push devices are unavailable") }),
    );
    return {
      register: (token: string) =>
        Option.isSome(service) ? service.value.registerDevice(token) : unavailable,
      unregister: (token: string) =>
        Option.isSome(service) ? service.value.unregisterDevice(token) : unavailable,
    };
  }),
);

export const layerWithoutHttpClient = Layer.effect(FcmPush, make);
export const layer = layerWithoutHttpClient.pipe(Layer.provide(FetchHttpClient.layer));
