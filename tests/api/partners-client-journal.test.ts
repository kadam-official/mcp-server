import type { HttpClient } from "../../src/api/http-client.js";
import { PartnersClient } from "../../src/api/partners-client.js";

vi.mock("../../src/logger.js", () => ({
  logger: { child: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }) },
}));

const API_ROW = {
  id: "c19f2562-640a-4e2a-a2de-1d6ebadd979e",
  seq: 1,
  date: "2026-10-21 12:00:00",
  entity: "campaign",
  entityId: 42,
  fieldName: "campaignName",
  channel: "ui",
  editor: "you",
};

function clientWith(response: unknown) {
  const get = vi.fn().mockResolvedValue(response);
  const client = new PartnersClient({ get } as unknown as HttpClient);
  return { client, get };
}

describe("PartnersClient.listJournal", () => {
  it("calls GET /journal and sends only the filters that are set", async () => {
    const { client, get } = clientWith({ rows: [API_ROW], totalRows: 1, page: 1, perPage: 50 });

    await client.listJournal({
      entity: "campaign",
      entityId: "42",
      fieldName: undefined,
      dateFrom: null,
      page: 2,
      perPage: 50,
    });

    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith("/journal", {
      entity: "campaign",
      entityId: "42",
      page: "2",
      perPage: "50",
    });
  });

  it("parses rows and normalizes a numeric entityId to a string", async () => {
    const { client } = clientWith({ rows: [API_ROW], totalRows: 1, page: 1, perPage: 50 });

    const res = await client.listJournal({ page: 1 });

    expect(res.rows).toHaveLength(1);
    expect(res.rows[0]?.entityId).toBe("42");
    expect(res.totalRows).toBe(1);
  });

  it("drops fields the contract does not include", async () => {
    const { client } = clientWith({
      rows: [{ ...API_ROW, ip: "203.0.113.7", userAgent: "UA-secret", owner: { name: "a@a" } }],
      totalRows: 1,
    });

    const res = await client.listJournal({ page: 1 });

    expect(res.rows[0]).not.toHaveProperty("ip");
    expect(res.rows[0]).not.toHaveProperty("userAgent");
    expect(res.rows[0]).not.toHaveProperty("owner");
  });

  it("fails loudly on a malformed row instead of returning partial data", async () => {
    const { client } = clientWith({ rows: [{ ...API_ROW, editor: "manager@kadam.net" }] });

    await expect(client.listJournal({ page: 1 })).rejects.toThrow();
  });
});
