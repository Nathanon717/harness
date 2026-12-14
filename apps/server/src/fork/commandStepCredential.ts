// oxlint-disable-next-line effecttsgo/node-builtin-import -- Synchronous cryptography for the MCP registry's in-memory credentials.
import * as NodeCrypto from "node:crypto";

export const commandStepRoute = "/api/fork/command-step";

export function commandStepBearer(sessionToken: string, sessionTokenHash: string): string {
  // The token hash selects a registry entry. The MAC can only be made with the original bearer.
  const mac = NodeCrypto.createHmac("sha256", sessionToken)
    .update(commandStepRoute)
    .digest("base64url");
  return `${sessionTokenHash}.${mac}`;
}

export function hashCommandStepBearer(bearer: string): string {
  return NodeCrypto.createHash("sha256").update(bearer).digest("hex");
}
