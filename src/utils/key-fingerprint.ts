import { createHash } from "node:crypto";

/**
 * Non-reversible log handle for an API key: the first 12 hex chars of its SHA-256.
 * Lets an operator tie log lines to one key without ever writing the key itself.
 */
export function keyFingerprint(key: string | undefined): string | undefined {
  if (!key) return undefined;
  return createHash("sha256").update(key).digest("hex").slice(0, 12);
}
