// oxlint-disable-next-line effecttsgo/node-builtin-import -- PATH values use the local process's path syntax.
import * as NodePath from "node:path";
import type { McpProviderSessionConfig } from "@t3tools/provider-core/server/mcpSession";
import { commandStepRoute } from "./commandStepCredential.ts";

export function withCommandStepPath(environment: NodeJS.ProcessEnv, stateDir: string) {
  const key =
    NodePath.delimiter === ";"
      ? (Object.keys(environment).find((key) => key.toUpperCase() === "PATH") ?? "Path")
      : "PATH";
  return {
    ...environment,
    [key]: [commandStepBinDirectory(stateDir), environment[key]]
      .filter(Boolean)
      .join(NodePath.delimiter),
  };
}

export function commandStepBinDirectory(stateDir: string) {
  return NodePath.join(stateDir, "command-step-bin");
}

export function commandStepEnvironment(session: McpProviderSessionConfig | undefined) {
  return session?.commandStepAuthorizationHeader === undefined
    ? {}
    : {
        T3_STEP_URL: new URL(commandStepRoute, session.endpoint).href,
        T3_STEP_AUTH: session.commandStepAuthorizationHeader,
      };
}

export function codexCommandStepShellConfig(session: McpProviderSessionConfig | undefined) {
  return Object.fromEntries(
    Object.entries(commandStepEnvironment(session)).map(([key, value]) => [
      `shell_environment_policy.set.${key}`,
      value,
    ]),
  );
}
