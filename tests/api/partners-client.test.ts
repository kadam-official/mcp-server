import type { HttpClient } from "../../src/api/http-client.js";
import { PartnersClient } from "../../src/api/partners-client.js";
import { ADVERTISER_VIEW, INTERNAL_VIEW } from "../helpers/restrictions-fixtures.js";

describe("PartnersClient", () => {
  it("moves campaigns through the v1 bulk endpoint and parses the response", async () => {
    const response = {
      campaigns: [
        { id: 1, success: true },
        { id: 2, success: true },
      ],
      totalCampaigns: 2,
      processedCampaigns: 2,
    };
    const http = {
      post: vi.fn().mockResolvedValue(response),
    } as unknown as HttpClient;
    const client = new PartnersClient(http);

    const result = await client.moveCampaigns([1, 2], 7);

    expect(http.post).toHaveBeenCalledWith("/campaigns/move", {
      campaignIds: [1, 2],
      folderId: 7,
    });
    expect(result).toEqual(response);
  });

  it("rejects a legacy bare success response for a bulk move", async () => {
    const http = {
      post: vi.fn().mockResolvedValue(true),
    } as unknown as HttpClient;
    const client = new PartnersClient(http);

    await expect(client.moveCampaigns([1], 7)).rejects.toThrow();
  });

  it("reads both views of a creative's restrictions", async () => {
    const http = {
      get: vi.fn().mockResolvedValueOnce(ADVERTISER_VIEW).mockResolvedValueOnce(INTERNAL_VIEW),
    } as unknown as HttpClient;
    const client = new PartnersClient(http);

    const advertiser = await client.getCreativeBlockedSsps(970711);
    const internal = await client.getCampaignBlockedSsps(12);

    expect(http.get).toHaveBeenNthCalledWith(1, "/materials/970711/blocked-ssps");
    expect(http.get).toHaveBeenNthCalledWith(2, "/campaigns/12/blocked-ssps");
    expect(advertiser.view).toBe("advertiser");
    expect(internal.view).toBe("internal");
  });

  it("posts the extended stats params as the request body unchanged", async () => {
    const http = {
      post: vi.fn().mockResolvedValue({ rows: [], totalRows: 0 }),
    } as unknown as HttpClient;
    const client = new PartnersClient(http);
    const params = {
      campaignIds: [100],
      filters: { dateFrom: "2026-12-01", dateTo: "2026-12-10", conversionDateBase: "auction" },
      page: 1,
      perPage: 25,
      sort: { views: "desc" },
    };

    await client.getExtendedStats(params);

    expect(http.post).toHaveBeenCalledWith("/stats/extended", params);
  });
});
