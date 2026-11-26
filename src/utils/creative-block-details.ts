import type { CreativeRow } from "../api/schemas/advertiser.js";

/**
 * Block reasons are moderator text, redirect chains and flagged URLs are controlled by whoever
 * runs the redirect, and the reader is an LLM agent. Each value is printed as one JSON-quoted
 * string, so quotes and newlines stay escaped, and is cut to a bounded length.
 */
export const UNTRUSTED_TEXT_MAX_LENGTH = 300;

export function quoteUntrusted(text: string, maxLength = UNTRUSTED_TEXT_MAX_LENGTH): string {
  const chars = Array.from(text);
  const bounded = chars.length > maxLength ? chars.slice(0, maxLength - 1).join("") + "…" : text;
  return JSON.stringify(bounded);
}

/** Row fragments for a blocked creative; empty when the row carries no block details. */
export function formatCreativeBlockDetails(ad: CreativeRow["ad"]): string[] {
  const parts: string[] = [];
  const reason = ad?.reason?.trim();
  const scan = ad?.scanResults;

  if (reason) parts.push(`Block reason: ${quoteUntrusted(reason)}`);
  if (scan?.redirectChain.trim()) {
    parts.push(`Redirect chain: ${quoteUntrusted(scan.redirectChain.trim())}`);
  }
  if (scan?.flaggedDomain.trim()) {
    parts.push(`Flagged domain: ${quoteUntrusted(scan.flaggedDomain.trim())}`);
  }

  return parts;
}
