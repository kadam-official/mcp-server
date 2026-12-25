import type { CreativeScanResults } from "../api/schemas/advertiser.js";

/**
 * Block reasons are moderator text, redirect chains and flagged URLs are controlled by whoever
 * runs the redirect, and the reader is an LLM agent. Each value is printed as one JSON-quoted
 * string, so quotes and newlines stay escaped, and is cut to a bounded length. JSON.stringify
 * leaves the Unicode line terminators NEL, LS and PS raw, so they are escaped on top of it.
 */
export const UNTRUSTED_TEXT_MAX_LENGTH = 300;

const UNICODE_LINE_TERMINATORS = /[\u0085\u2028\u2029]/g;

export function quoteUntrusted(text: string, maxLength = UNTRUSTED_TEXT_MAX_LENGTH): string {
  const chars = Array.from(text);
  const bounded = chars.length > maxLength ? chars.slice(0, maxLength - 1).join("") + "…" : text;
  return JSON.stringify(bounded).replace(
    UNICODE_LINE_TERMINATORS,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

/** The block fields a creative (`ad`) and a clickunder campaign row share. */
export interface BlockDetailsSource {
  reason?: string | null;
  scanResults?: CreativeScanResults | null;
}

/** Row fragments for a blocked creative or campaign; empty when the row carries no block details. */
export function formatCreativeBlockDetails(entity: BlockDetailsSource | undefined): string[] {
  const parts: string[] = [];
  const reason = entity?.reason?.trim();
  const scan = entity?.scanResults;

  if (reason) parts.push(`Block reason: ${quoteUntrusted(reason)}`);
  if (scan?.redirectChain.trim()) {
    parts.push(`Redirect chain: ${quoteUntrusted(scan.redirectChain.trim())}`);
  }
  if (scan?.flaggedDomain.trim()) {
    parts.push(`Flagged domain: ${quoteUntrusted(scan.flaggedDomain.trim())}`);
  }

  return parts;
}
