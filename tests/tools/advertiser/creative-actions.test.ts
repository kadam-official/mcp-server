import { describe, it, expect } from "vitest";
import { creativeActionsModule } from "../../../src/tools/advertiser/creative-actions.js";
import { createToolClient, getTextFromResult, IMPERSONATION } from "../../helpers/tool-client.js";
import type { MockPartnersClient } from "../../helpers/tool-client.js";
import { ApiError } from "../../../src/api/http-client.js";
import { campaignBlockedSspsSchema } from "../../../src/api/schemas/advertiser.js";
import {
  ADVERTISER_VIEW_NO_TEXTS,
  FORBIDDEN_BODY,
  INTERNAL_ONLY,
  INTERNAL_VIEW,
} from "../../helpers/restrictions-fixtures.js";

describe("creative actions", () => {
  it("copy_creatives reports the copy count and the source-to-copy mapping", async () => {
    const { client, mockApi } = await createToolClient(creativeActionsModule);
    const api = mockApi as MockPartnersClient;
    api.copyCreatives.mockResolvedValue({
      successful: 2,
      failed: 0,
      errors: [],
      ids: { "456": 981 },
    } as never);

    const text = getTextFromResult(
      await client.callTool({
        name: "kadam_adv_copy_creatives",
        arguments: {
          creativeIds: "456,457",
          targets: [{ campaignId: 7, url: "https://example.com/landing" }],
        },
      }),
    );

    expect(api.copyCreatives).toHaveBeenCalledWith(
      [456, 457],
      [{ campaignId: 7, url: "https://example.com/landing" }],
      true,
    );
    expect(text).toContain("2 copies created");
    expect(text).toContain("#456 -> #981");
    expect(text).toContain("moderation");
  });

  it("copy_creatives surfaces the refused pairs instead of reporting a clean success", async () => {
    const { client, mockApi } = await createToolClient(creativeActionsModule);
    const api = mockApi as MockPartnersClient;
    api.copyCreatives.mockResolvedValue({
      successful: 1,
      failed: 1,
      errors: ["Creative 457 has no source files"],
      ids: { "456": 981 },
    } as never);

    const text = getTextFromResult(
      await client.callTool({
        name: "kadam_adv_copy_creatives",
        arguments: {
          creativeIds: "456,457",
          targets: [{ campaignId: 7, url: "https://example.com/landing" }],
          pauseAfterModeration: false,
        },
      }),
    );

    expect(api.copyCreatives).toHaveBeenCalledWith(
      [456, 457],
      [{ campaignId: 7, url: "https://example.com/landing" }],
      false,
    );
    expect(text).toContain("1 refused");
    expect(text).toContain("has no source files");
  });

  it("copy_creatives warns that the mapping covers one target when there are several", async () => {
    const { client, mockApi } = await createToolClient(creativeActionsModule);
    const api = mockApi as MockPartnersClient;
    api.copyCreatives.mockResolvedValue({
      successful: 2,
      failed: 0,
      errors: [],
      ids: { "456": 981 },
    } as never);

    const text = getTextFromResult(
      await client.callTool({
        name: "kadam_adv_copy_creatives",
        arguments: {
          creativeIds: "456",
          targets: [
            { campaignId: 7, url: "https://example.com/a" },
            { campaignId: 8, url: "https://example.com/b" },
          ],
        },
      }),
    );

    expect(text).toContain("2 campaign(s)");
    expect(text).toContain("use it as a sample");
  });

  it("copy_creatives rejects a repeated target campaign before calling the API", async () => {
    const { client, mockApi } = await createToolClient(creativeActionsModule);
    const api = mockApi as MockPartnersClient;

    const text = getTextFromResult(
      await client.callTool({
        name: "kadam_adv_copy_creatives",
        arguments: {
          creativeIds: "456",
          targets: [
            { campaignId: 7, url: "https://example.com/a" },
            { campaignId: 7, url: "https://example.com/b" },
          ],
        },
      }),
    );

    expect(api.copyCreatives).not.toHaveBeenCalled();
    expect(text).toContain("must be unique");
  });

  it("move_creatives states what the move costs the creatives", async () => {
    const { client, mockApi } = await createToolClient(creativeActionsModule);
    const api = mockApi as MockPartnersClient;
    api.moveCreatives.mockResolvedValue({
      materials: [
        { id: 456, success: true },
        { id: 457, success: false },
      ],
      totalMaterials: 2,
      processedMaterials: 1,
    } as never);

    const text = getTextFromResult(
      await client.callTool({
        name: "kadam_adv_move_creatives",
        arguments: { creativeIds: "456,457", campaignId: 9, url: "https://example.com/landing" },
      }),
    );

    expect(api.moveCreatives).toHaveBeenCalledWith([456, 457], 9, "https://example.com/landing");
    expect(text).toContain("1/2 creatives moved to campaign #9");
    expect(text).toContain("#457");
    expect(text).toContain("per-geo bids are gone");
  });

  it("move_creatives rejects duplicate creative ids", async () => {
    const { client, mockApi } = await createToolClient(creativeActionsModule);
    const api = mockApi as MockPartnersClient;

    const text = getTextFromResult(
      await client.callTool({
        name: "kadam_adv_move_creatives",
        arguments: { creativeIds: "456,456", campaignId: 9, url: "https://example.com/landing" },
      }),
    );

    expect(api.moveCreatives).not.toHaveBeenCalled();
    expect(text).toContain("Creative identifiers must be unique");
  });

  it("set_creative_bids states that the list replaces the bids", async () => {
    const { client, mockApi } = await createToolClient(creativeActionsModule);
    const api = mockApi as MockPartnersClient;
    api.setCreativeBids.mockResolvedValue({
      materials: [
        { id: 456, success: true },
        { id: 457, success: true },
      ],
      totalMaterials: 2,
      processedMaterials: 2,
    } as never);

    const text = getTextFromResult(
      await client.callTool({
        name: "kadam_adv_set_creative_bids",
        arguments: {
          creativeIds: "456,457",
          bids: [{ bid: 1.5, countries: [1, 2] }],
        },
      }),
    );

    expect(api.setCreativeBids).toHaveBeenCalledWith([456, 457], [{ bid: 1.5, countries: [1, 2] }]);
    expect(text).toContain("2/2 creatives re-priced");
    expect(text).toContain("fall back to the campaign bid");
  });

  it("set_creative_bids surfaces a creative the backend refused", async () => {
    const { client, mockApi } = await createToolClient(creativeActionsModule);
    const api = mockApi as MockPartnersClient;
    api.setCreativeBids.mockResolvedValue({
      materials: [
        { id: 456, success: true },
        { id: 457, success: false },
      ],
      totalMaterials: 2,
      processedMaterials: 1,
    } as never);

    const text = getTextFromResult(
      await client.callTool({
        name: "kadam_adv_set_creative_bids",
        arguments: { creativeIds: "456,457", bids: [{ bid: 1.5, countries: [1] }] },
      }),
    );

    expect(text).toContain("1/2 creatives re-priced");
    expect(text).toContain("#457");
  });

  it("set_creative_bids rejects duplicate creative ids", async () => {
    const { client, mockApi } = await createToolClient(creativeActionsModule);
    const api = mockApi as MockPartnersClient;

    const text = getTextFromResult(
      await client.callTool({
        name: "kadam_adv_set_creative_bids",
        arguments: { creativeIds: "456,456", bids: [{ bid: 1.5, countries: [1] }] },
      }),
    );

    expect(api.setCreativeBids).not.toHaveBeenCalled();
    expect(text).toContain("Creative identifiers must be unique");
  });

  it("get_creative_blocked_sources is listed for a client session too (KUI-7902)", async () => {
    const { client } = await createToolClient(creativeActionsModule);

    const tools = (await client.listTools()).tools;
    const restrictions = tools.find((t) => t.name === "kadam_adv_get_creative_blocked_sources");

    expect(restrictions).toBeDefined();
    expect(restrictions!.annotations?.title).toBe("Restrictions of a creative");
    expect(restrictions!.description).toContain("Tag-based restrictions");
  });

  it("get_creative_blocked_sources shows an advertiser tags and fixes, never the sources", async () => {
    const { client, mockApi } = await createToolClient(creativeActionsModule);
    const api = mockApi as MockPartnersClient;
    api.getCreativeBlockedSsps.mockResolvedValue(
      campaignBlockedSspsSchema.parse(ADVERTISER_VIEW_NO_TEXTS) as never,
    );

    const text = getTextFromResult(
      await client.callTool({
        name: "kadam_adv_get_creative_blocked_sources",
        arguments: { creativeId: 970711 },
      }),
    );

    expect(api.getCreativeBlockedSsps).toHaveBeenCalledWith(970711);
    expect(text).toContain("Restrictions of the creative.");
    expect(text).toContain(
      '"Adult content" [adult content]: lost traffic up to 5120 impressions/day',
    );
    expect(text).toContain("Reason not specified");
    expect(text).toContain("Recommendations are not available yet");
    for (const secret of INTERNAL_ONLY) expect(text).not.toContain(secret);
    expect(text).not.toMatch(/\bssps?\b|source/i);
  });

  it("get_creative_blocked_sources gives a manager the internal view with the new tag data", async () => {
    const { client, mockApi } = await createToolClient(
      creativeActionsModule,
      undefined,
      IMPERSONATION,
    );
    const api = mockApi as MockPartnersClient;
    api.getCreativeBlockedSsps.mockResolvedValue(
      campaignBlockedSspsSchema.parse(INTERNAL_VIEW) as never,
    );

    const text = getTextFromResult(
      await client.callTool({
        name: "kadam_adv_get_creative_blocked_sources",
        arguments: { creativeId: 970711 },
      }),
    );

    expect(text).toContain("kui7902-secret-ssp-one (id 970721)");
    expect(text).toContain('advertiser sees it as "Screen Locking"');
    expect(text).toContain("hidden from the advertiser");
  });

  it("get_creative_blocked_sources explains a 403 by the missing Tag-based restrictions", async () => {
    const { client, mockApi } = await createToolClient(creativeActionsModule);
    const api = mockApi as MockPartnersClient;
    api.getCreativeBlockedSsps.mockRejectedValue(
      new ApiError("API key is invalid or expired.", 403, FORBIDDEN_BODY),
    );

    const result = await client.callTool({
      name: "kadam_adv_get_creative_blocked_sources",
      arguments: { creativeId: 970711 },
    });

    expect(result.isError).toBe(true);
    expect(getTextFromResult(result)).toMatch(
      /^Tag-based restrictions are not enabled for this account\. .*Ask your Kadam manager/,
    );
  });

  it("get_creative_blocked_sources splits the blocks by cause", async () => {
    const { client, mockApi } = await createToolClient(
      creativeActionsModule,
      undefined,
      IMPERSONATION,
    );
    const api = mockApi as MockPartnersClient;
    api.getCreativeBlockedSsps.mockResolvedValue({
      category: "Dating",
      payModel: "cpc",
      totalClicks: 1000,
      totalViews: 5000,
      byCategory: [{ id: 4, name: "Kadam SSP", visits: 10, clicks: 5, views: 50 }],
      byTags: [
        {
          id: 17,
          name: "Shock content",
          description: "Blood or injuries",
          ssps: [{ id: 5, name: "Other SSP", visits: 20, clicks: 8, views: 80 }],
        },
      ],
    } as never);

    const text = getTextFromResult(
      await client.callTool({
        name: "kadam_adv_get_creative_blocked_sources",
        arguments: { creativeId: 456 },
      }),
    );

    expect(api.getCreativeBlockedSsps).toHaveBeenCalledWith(456);
    expect(text).toContain("Category of the creative: Dating");
    expect(text).toContain("1000 clicks/day");
    expect(text).toContain("Kadam SSP");
    expect(text).toContain('Blocked by moderation tag "Shock content"');
    expect(text).toContain("Removing the tag");
  });

  it("get_creative_blocked_sources says plainly that nothing blocks the creative", async () => {
    const { client, mockApi } = await createToolClient(
      creativeActionsModule,
      undefined,
      IMPERSONATION,
    );
    const api = mockApi as MockPartnersClient;
    api.getCreativeBlockedSsps.mockResolvedValue({
      category: "Dating",
      payModel: "cpc",
      totalClicks: 0,
      totalViews: 0,
      byCategory: [],
      byTags: [],
    } as never);

    const text = getTextFromResult(
      await client.callTool({
        name: "kadam_adv_get_creative_blocked_sources",
        arguments: { creativeId: 456 },
      }),
    );

    expect(text).toContain("No traffic source blocks this creative");
  });
});

describe("get_creative_test_conversion", () => {
  it("hands over the test-click link and warns against fetching it", async () => {
    const { client, mockApi } = await createToolClient(creativeActionsModule);
    const api = mockApi as MockPartnersClient;
    api.getCreativeTestConversion.mockResolvedValue({
      materialId: 70,
      goUrl: "https://partners.kadam.net/api/materials/test-conversion?teaserId=70&s=abc",
      previewUrl: null,
      landingUrl: "https://example.com/landing",
    } as never);

    const text = getTextFromResult(
      await client.callTool({
        name: "kadam_adv_get_creative_test_conversion",
        arguments: { creativeId: 70 },
      }),
    );

    expect(api.getCreativeTestConversion).toHaveBeenCalledWith(70);
    expect(text).toContain("teaserId=70");
    expect(text).toContain("do not fetch it");
    expect(text).toContain("https://example.com/landing");
    expect(text).not.toContain("Preview");
  });

  /**
   * Пустая ссылка у html-тега — не ошибка, а свойство формата; без объяснения модель
   * начнёт чинить исправный креатив.
   */
  it("explains the missing link on an html-tag creative", async () => {
    const { client, mockApi } = await createToolClient(creativeActionsModule);
    const api = mockApi as MockPartnersClient;
    api.getCreativeTestConversion.mockResolvedValue({
      materialId: 72,
      goUrl: null,
      previewUrl: "https://partners.kadam.net/api/materials/preview?teaserId=72&s=abc",
      landingUrl: "https://example.com/landing",
    } as never);

    const text = getTextFromResult(
      await client.callTool({
        name: "kadam_adv_get_creative_test_conversion",
        arguments: { creativeId: 72 },
      }),
    );

    expect(text).toContain("No test-click link");
    expect(text).toContain("Preview (frame source)");
  });
});

describe("INV-M1: get_creative_block_screenshots (KUI-7838)", () => {
  it("INV-M1: lists numbered absolute URLs and says they need the same API token", async () => {
    const { client, mockApi } = await createToolClient(creativeActionsModule);
    const api = mockApi as MockPartnersClient;
    api.listCreativeBlockImages.mockResolvedValue([
      { id: 1523, url: "https://partners.kadam.net/api/v1/block-images/1523" },
      { id: 1524, url: "https://partners.kadam.net/api/v1/block-images/1524" },
    ] as never);

    const text = getTextFromResult(
      await client.callTool({
        name: "kadam_adv_get_creative_block_screenshots",
        arguments: { creativeId: 456 },
      }),
    );

    expect(api.listCreativeBlockImages).toHaveBeenCalledWith(456);
    expect(text).toContain("creative #456");
    expect(text).toMatch(/^1\. https:\/\/partners\.kadam\.net\/api\/v1\/block-images\/1523$/m);
    expect(text).toMatch(/^2\. https:\/\/partners\.kadam\.net\/api\/v1\/block-images\/1524$/m);
    expect(text).toContain("same API token");
  });

  it("INV-M1: reports a creative without screenshots instead of an empty list", async () => {
    const { client, mockApi } = await createToolClient(creativeActionsModule);
    const api = mockApi as MockPartnersClient;
    api.listCreativeBlockImages.mockResolvedValue([] as never);

    const result = await client.callTool({
      name: "kadam_adv_get_creative_block_screenshots",
      arguments: { creativeId: 456 },
    });
    const text = getTextFromResult(result);

    expect((result as { isError?: boolean }).isError).toBeFalsy();
    expect(text).toContain("Creative #456 has no block screenshots");
    expect(text).not.toMatch(/^1\. /m);
  });

  it("INV-M1: is registered as a read-only tool", async () => {
    const { client } = await createToolClient(creativeActionsModule);
    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === "kadam_adv_get_creative_block_screenshots");

    expect(tool?.annotations?.readOnlyHint).toBe(true);
  });
});
