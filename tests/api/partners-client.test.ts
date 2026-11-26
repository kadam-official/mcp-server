import { HttpClient } from "../../src/api/http-client.js";
import { PartnersClient } from "../../src/api/partners-client.js";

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
});

describe("PartnersClient.listCreativeBlockImages (INV-M1, KUI-7838)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function clientAnswering(body: unknown, baseUrl = "https://partners.example.net/api/v1/") {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ "content-type": "application/json" }),
      json: () => Promise.resolve(body),
      text: () => Promise.resolve(JSON.stringify(body)),
    } as unknown as Response);
    vi.stubGlobal("fetch", fetchMock);
    const http = new HttpClient({ baseUrl, apiKey: "test-key", maxRetries: 0 });
    return { client: new PartnersClient(http), fetchMock };
  }

  it("INV-M1: reads GET /materials/ID/blocked-images and builds absolute URLs on the configured API base", async () => {
    const { client, fetchMock } = clientAnswering({
      success: true,
      code: 200,
      data: {
        images: [
          { id: 1523, label: "/api/v1/block-images/1523" },
          // A label is server text; the URL host must still come from the configured base.
          { id: 1524, label: "//evil.example/steal" },
        ],
      },
    });

    const images = await client.listCreativeBlockImages(456);

    expect(fetchMock.mock.calls[0][0]).toBe(
      "https://partners.example.net/api/v1/materials/456/blocked-images",
    );
    expect(fetchMock.mock.calls[0][1].method).toBe("GET");
    expect(images).toEqual([
      { id: 1523, url: "https://partners.example.net/api/v1/block-images/1523" },
      { id: 1524, url: "https://partners.example.net/api/v1/block-images/1524" },
    ]);
  });

  it("INV-M1: returns an empty list when the creative has no screenshots", async () => {
    const { client } = clientAnswering({ success: true, code: 200, data: { images: [] } });

    await expect(client.listCreativeBlockImages(456)).resolves.toEqual([]);
  });
});
