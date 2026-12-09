import { ApiError } from "../api/http-client.js";
import {
  isAdvertiserRestrictions,
  type AdvertiserRestrictions,
  type CampaignBlockedSsps,
  type InternalBlockedSsps,
} from "../api/schemas/advertiser.js";

type Subject = "campaign" | "creative";

/** Same fallbacks as the cabinet's "Tag details" overlay (KUI-7902, AC-17). */
export const NO_REASON = "Reason not specified";
export const NO_RECOMMENDATIONS = "Recommendations are not available yet";

/** What the Advertisers API says when the account has no Tag-based restrictions. */
const DENIED_REASON = "Tag-based restrictions are not enabled for this account";

/** The 403 above, rebuilt with who can see restrictions and how to get them. */
const RESTRICTIONS_DENIED_MESSAGE =
  `${DENIED_REASON}. Restrictions are available to a Kadam manager working in the account, ` +
  "and to the advertiser once the manager enables Tag-based restrictions for the account. " +
  "Ask your Kadam manager to enable them.";

/**
 * The campaign and the creative endpoints answer with the same body: the campaign one
 * counts it over the campaign's clickunder creative, the creative one over that creative.
 * Only the wording differs, so the formatter is shared. The body comes in two views:
 * a manager acting for the client gets the breakdown by traffic source, the advertiser
 * gets public tags, how to fix them and the lost traffic — never a source.
 */
export function formatBlockedSsps(result: CampaignBlockedSsps, subject: Subject): string {
  return isAdvertiserRestrictions(result)
    ? formatAdvertiserRestrictions(result, subject)
    : formatInternalBlockedSsps(result, subject);
}

/**
 * Calls one of the two restrictions endpoints. The HTTP client reports every 403 as a bad
 * key; when the body says the account lacks the Tag-based restrictions flag, the error is
 * rebuilt with that reason and what to do about it. Any other 403 (a really bad or revoked
 * key, a foreign campaign) is rethrown as is, with the client's generic auth message.
 */
export async function loadRestrictions(
  load: () => Promise<CampaignBlockedSsps>,
): Promise<CampaignBlockedSsps> {
  try {
    return await load();
  } catch (error) {
    if (error instanceof ApiError && error.status === 403 && isDeniedByFlag(error.responseBody)) {
      throw new ApiError(RESTRICTIONS_DENIED_MESSAGE, 403, error.responseBody);
    }
    throw error;
  }
}

function isDeniedByFlag(body: unknown): boolean {
  const message =
    body && typeof body === "object" ? (body as Record<string, unknown>).message : undefined;

  return typeof message === "string" && message.trim().replace(/\.$/, "") === DENIED_REASON;
}

function formatAdvertiserRestrictions(result: AdvertiserRestrictions, subject: Subject): string {
  const unit = `${result.metric}/day`;
  const owner = subject === "campaign" ? "the campaign's creative" : "the creative";
  const lines: string[] = [
    `Restrictions of ${owner}.`,
    `Category: ${result.category ?? "unknown"}.`,
    `Lost traffic because of the category: up to ${result.categoryLostTraffic} ${unit}.`,
  ];

  if (result.byTags.length === 0) {
    lines.push("", "No tag-based restrictions.");
    return lines.join("\n");
  }

  lines.push("", "Tag-based restrictions:");
  for (const tag of result.byTags) {
    const adult = tag.isAdult ? " [adult content]" : "";
    lines.push(`- "${tag.name}"${adult}: lost traffic up to ${tag.lostTraffic} ${unit}`);
    lines.push(`  Why this tag was applied: ${textOr(tag.description, NO_REASON)}`);
    lines.push(
      `  How to remove this restriction: ${textOr(tag.recommendations, NO_RECOMMENDATIONS)}`,
    );
  }

  lines.push(
    "",
    "If you remove these elements, request re-moderation through your manager. " +
      `Potentially ${owner} can get up to ${result.potentialTotal} ${unit}.`,
  );

  return lines.join("\n");
}

function formatInternalBlockedSsps(result: InternalBlockedSsps, subject: Subject): string {
  const lines: string[] = [];
  const unit = result.payModel === "cpm" ? "views" : "clicks";
  const total = result.payModel === "cpm" ? result.totalViews : result.totalClicks;
  const categoryOwner = subject === "campaign" ? "the campaign's creative" : "the creative";

  lines.push(`Category of ${categoryOwner}: ${result.category ?? "unknown"}.`);
  lines.push(`Traffic locked behind the blocks below: ${total ?? 0} ${unit}/day.`);

  if (result.byCategory.length === 0 && result.byTags.length === 0) {
    return `No traffic source blocks this ${subject} over its category or moderation tags.`;
  }

  if (result.byCategory.length > 0) {
    lines.push("", "Blocked by category (cannot be lifted without changing the category):");
    for (const ssp of result.byCategory) {
      lines.push(`- ${ssp.name} (id ${ssp.id}): ${ssp.clicks} clicks, ${ssp.views} views`);
    }
  }

  for (const tag of result.byTags) {
    lines.push("", `Blocked by moderation tag "${tag.name}" (id ${tag.id})${tagMarkers(tag)}:`);
    // A backend older than the advertiser view sends no recommendations: keep its plain output.
    if (tag.recommendations !== undefined) {
      lines.push(`  Why this tag was applied: ${textOr(tag.description, NO_REASON)}`);
      lines.push(
        `  How to remove this restriction: ${textOr(tag.recommendations, NO_RECOMMENDATIONS)}`,
      );
    } else if (tag.description) {
      lines.push(`  ${tag.description}`);
    }
    for (const ssp of tag.ssps) {
      lines.push(`- ${ssp.name} (id ${ssp.id}): ${ssp.clicks} clicks, ${ssp.views} views`);
    }
    lines.push("  Removing the tag from the creative unblocks these sources.");
  }

  return lines.join("\n");
}

function tagMarkers(tag: InternalBlockedSsps["byTags"][number]): string {
  const markers: string[] = [];
  const advertiserName = tag.advertiserName?.trim();
  if (advertiserName) markers.push(`advertiser sees it as "${advertiserName}"`);
  if (tag.isAdult) markers.push("adult");
  if (tag.isPublic === false) markers.push("hidden from the advertiser");

  return markers.length > 0 ? ` — ${markers.join("; ")}` : "";
}

function textOr(value: string | null | undefined, fallback: string): string {
  const text = value?.trim();
  return text ? text : fallback;
}
