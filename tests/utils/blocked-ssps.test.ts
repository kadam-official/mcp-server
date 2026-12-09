import { ApiError } from "../../src/api/http-client.js";
import { campaignBlockedSspsSchema } from "../../src/api/schemas/advertiser.js";
import {
  formatBlockedSsps,
  loadRestrictions,
  NO_REASON,
  NO_RECOMMENDATIONS,
} from "../../src/utils/blocked-ssps.js";
import {
  ADVERTISER_VIEW,
  ADVERTISER_VIEW_EMPTY,
  ADVERTISER_VIEW_NO_TEXTS,
  FORBIDDEN_BODY,
  INTERNAL_ONLY,
  INTERNAL_VIEW,
  LEGACY_INTERNAL_VIEW,
} from "../helpers/restrictions-fixtures.js";

const format = (body: unknown, subject: "campaign" | "creative" = "creative") =>
  formatBlockedSsps(campaignBlockedSspsSchema.parse(body), subject);

function expectNothingInternal(text: string): void {
  for (const secret of INTERNAL_ONLY) expect(text).not.toContain(secret);
  expect(text).not.toMatch(/\bssps?\b|source|\(id /i);
}

describe("formatBlockedSsps — advertiser view", () => {
  it("shows category, lost traffic, tag, why and how to fix in the pay-model metric", () => {
    const text = format(ADVERTISER_VIEW);

    expect(text).toContain("Category: Test Category.");
    expect(text).toContain("Lost traffic because of the category: up to 0 clicks/day");
    expect(text).toContain('- "Screen Locking": lost traffic up to 140 clicks/day');
    expect(text).toContain("Why this tag was applied: EN why A");
    expect(text).toContain("How to remove this restriction: EN fix A");
    expect(text).toContain("request re-moderation through your manager");
    expect(text).toContain("up to 140 clicks/day.");
    expect(text).not.toContain("[adult content]");
  });

  it("names no traffic source, id, internal tag name or internal note", () => {
    expectNothingInternal(format(ADVERTISER_VIEW, "campaign"));
    expectNothingInternal(format(ADVERTISER_VIEW_NO_TEXTS));
    expectNothingInternal(format(ADVERTISER_VIEW_EMPTY));
  });

  it("drops anything source-level the backend might add before formatting", () => {
    const leaky = {
      ...ADVERTISER_VIEW,
      byCategory: [{ id: 970721, name: "kui7902-secret-ssp-one" }],
      byTags: [{ ...ADVERTISER_VIEW.byTags[0], id: 970701, ssps: [{ id: 970722 }] }],
    };

    const parsed = campaignBlockedSspsSchema.parse(leaky);

    expect(JSON.stringify(parsed)).not.toContain("970721");
    expect(JSON.stringify(parsed)).not.toContain("970701");
    expectNothingInternal(formatBlockedSsps(parsed, "creative"));
  });

  it("uses impressions for CPM, marks adult tags and falls back to the cabinet texts", () => {
    const text = format(ADVERTISER_VIEW_NO_TEXTS);

    expect(text).toContain("up to 18420 impressions/day");
    expect(text).toContain(
      '- "Adult content" [adult content]: lost traffic up to 5120 impressions/day',
    );
    expect(text).toContain(`Why this tag was applied: ${NO_REASON}`);
    expect(text).toContain(`How to remove this restriction: ${NO_RECOMMENDATIONS}`);
    expect(text).toContain("up to 7310 impressions/day.");
  });

  it("treats blank texts like missing ones", () => {
    const text = format({
      ...ADVERTISER_VIEW,
      byTags: [{ ...ADVERTISER_VIEW.byTags[0], description: "  ", recommendations: "" }],
    });

    expect(text).toContain(NO_REASON);
    expect(text).toContain(NO_RECOMMENDATIONS);
  });

  it("says there are no tag-based restrictions when no tag cuts traffic", () => {
    const text = format(ADVERTISER_VIEW_EMPTY);

    expect(text).toContain("Category: Test Category.");
    expect(text).toContain("No tag-based restrictions.");
    expect(text).not.toContain("Potentially");
  });
});

describe("formatBlockedSsps — internal view", () => {
  it("keeps the breakdown by source and adds the advertiser-facing tag data", () => {
    const text = format(INTERNAL_VIEW, "campaign");

    expect(text).toContain("Category of the campaign's creative: Test Category.");
    expect(text).toContain("140 clicks/day");
    expect(text).toContain(
      'Blocked by moderation tag "kui7902_lock_a" (id 970701) — advertiser sees it as "Screen Locking":',
    );
    expect(text).toContain("- kui7902-secret-ssp-one (id 970721): 100 clicks, 0 views");
    expect(text).toContain("How to remove this restriction: EN fix A");
    expect(text).toContain('(id 970702) — advertiser sees it as "Screen Locking"; adult:');
    expect(text).toContain(`Why this tag was applied: ${NO_REASON}`);
    expect(text).toContain(`How to remove this restriction: ${NO_RECOMMENDATIONS}`);
    expect(text).toContain('"kui7902_hidden" (id 970703) — hidden from the advertiser:');
    expect(text).toContain("Removing the tag from the creative unblocks these sources.");
  });

  it("prints a pre-KUI-7902 body (no view, no advertiser fields) exactly as before", () => {
    const text = format(LEGACY_INTERNAL_VIEW);

    expect(text).toBe(
      [
        "Category of the creative: Dating.",
        "Traffic locked behind the blocks below: 1000 clicks/day.",
        "",
        "Blocked by category (cannot be lifted without changing the category):",
        "- Kadam SSP (id 4): 5 clicks, 50 views",
        "",
        'Blocked by moderation tag "Shock content" (id 17):',
        "  Blood or injuries",
        "- Other SSP (id 5): 8 clicks, 80 views",
        "  Removing the tag from the creative unblocks these sources.",
      ].join("\n"),
    );
  });
});

describe("loadRestrictions", () => {
  it("turns the API's 403 into the reason and what to do about it", async () => {
    const denied = new ApiError(
      "API key is invalid or expired. Check your KADAM_ADV_API_KEY or KADAM_PUB_API_KEY.",
      403,
      FORBIDDEN_BODY,
    );

    const error = await loadRestrictions(() => Promise.reject(denied)).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(403);
    expect((error as ApiError).message).toMatch(
      /^Tag-based restrictions are not enabled for this account\. .*Ask your Kadam manager to enable them\.$/,
    );
    expect((error as ApiError).message).not.toContain("API key is invalid");
    expect((error as ApiError).responseBody).toBe(FORBIDDEN_BODY);
  });

  it("keeps the generic auth message when the 403 body is not the restrictions one", async () => {
    const generic =
      "API key is invalid or expired. Check your KADAM_ADV_API_KEY or KADAM_PUB_API_KEY.";
    for (const body of [
      undefined,
      {
        name: "Forbidden",
        message: "You are not allowed to perform this action.",
        code: 0,
        status: 403,
      },
      { name: "Forbidden", message: "", code: 0, status: 403 },
    ]) {
      const denied = new ApiError(generic, 403, body);

      const error = await loadRestrictions(() => Promise.reject(denied)).catch((e: unknown) => e);

      expect(error).toBe(denied);
      expect((error as ApiError).message).toBe(generic);
      expect((error as ApiError).message).not.toContain("Ask your Kadam manager");
      expect((error as ApiError).responseBody).toBe(body);
    }
  });

  it("leaves other errors alone", async () => {
    const invalid = new ApiError("Validation error", 422);

    await expect(loadRestrictions(() => Promise.reject(invalid))).rejects.toBe(invalid);
  });
});
