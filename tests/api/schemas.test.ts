import { z } from "zod";
import {
  listResponseSchema,
  reportConfigSchema,
  reportDataResponseSchema,
} from "../../src/api/schemas/common.js";
import {
  campaignRowSchema,
  campaignBulkActionSchema,
  creativeRowSchema,
  audienceRowSchema_,
  audienceDetailSchema,
  financeRowSchema,
  accountProfileSchema,
  accountBalanceSchema,
  paymentSystemsSchema,
  dayMoneyLimitSchema,
  campaignBlockedSspsSchema,
  isAdvertiserRestrictions,
  extendedBidsResultSchema,
} from "../../src/api/schemas/advertiser.js";
import {
  ADVERTISER_VIEW,
  ADVERTISER_VIEW_NO_TEXTS,
  INTERNAL_VIEW,
  LEGACY_INTERNAL_VIEW,
} from "../helpers/restrictions-fixtures.js";
import {
  sourceDetailSchema,
  sourceTableRowSchema,
  adUnitTableRowSchema,
  pubUserSchema,
} from "../../src/api/schemas/publisher.js";

describe("listResponseSchema", () => {
  const schema = listResponseSchema(z.object({ id: z.number() }));

  it("parses valid list response", () => {
    const result = schema.parse({
      rows: [{ id: 1 }, { id: 2 }],
      totalRows: 2,
      page: 1,
      perPage: 25,
    });
    expect(result.rows).toHaveLength(2);
    expect(result.totalRows).toBe(2);
  });

  it("applies defaults for missing fields", () => {
    const result = schema.parse({ rows: [{ id: 1 }] });
    expect(result.totalRows).toBe(0);
    expect(result.page).toBe(1);
    expect(result.perPage).toBe(25);
  });

  it("defaults rows to empty array when missing", () => {
    const result = schema.parse({});
    expect(result.rows).toEqual([]);
  });

  it("rejects invalid row data", () => {
    expect(() => schema.parse({ rows: [{ id: "not-a-number" }] })).toThrow(z.ZodError);
  });
});

describe("campaignRowSchema", () => {
  it("parses minimal campaign row", () => {
    const result = campaignRowSchema.parse({
      campaign: {
        id: 1,
        name: "Test",
        state: { id: "active" },
        type: { id: "push" },
        folder: { id: 10, name: "Default" },
      },
    });
    expect(result.campaign.id).toBe(1);
    expect(result.dayMoneyLimit).toBe("0");
  });

  it("allows extra fields via passthrough", () => {
    const result = campaignRowSchema.parse({
      campaign: {
        id: 1,
        name: "Test",
        state: { id: "active" },
        type: { id: "push" },
        folder: { id: 10, name: "Default" },
        unknownField: "should-pass",
      },
      extraTopLevel: true,
    });
    expect((result as Record<string, unknown>).extraTopLevel).toBe(true);
  });

  it("rejects missing required fields", () => {
    expect(() => campaignRowSchema.parse({ campaign: { id: 1 } })).toThrow(z.ZodError);
  });
});

describe("campaignBulkActionSchema", () => {
  it("parses per-campaign move results", () => {
    const result = campaignBulkActionSchema.parse({
      campaigns: [
        { id: 1, success: true },
        { id: 2, success: false },
      ],
      totalCampaigns: 2,
      processedCampaigns: 1,
    });

    expect(result.campaigns).toHaveLength(2);
    expect(result.processedCampaigns).toBe(1);
  });

  it("rejects a bare boolean response", () => {
    expect(() => campaignBulkActionSchema.parse(true)).toThrow(z.ZodError);
  });
});

describe("audienceRowSchema_", () => {
  it("parses list row with audienceId/audienceName", () => {
    const result = audienceRowSchema_.parse({
      audienceId: 1,
      audienceName: "Test",
      type: "s2s",
      dateCreated: "01.03.2026",
      expireDays: 10,
      reachToday: 5,
      new7d: 3,
    });
    expect(result.audienceId).toBe(1);
    expect(result.audienceName).toBe("Test");
    expect(result.reachToday).toBe(5);
  });
});

describe("audienceDetailSchema", () => {
  it("parses GET /audiences/{id} response for pixel", () => {
    const result = audienceDetailSchema.parse({
      id: 42,
      name: "My Pixel",
      type: "audience_code",
      expireDays: 10,
      audienceCode: "https://example.com/code",
      usersIds: null,
      fp: null,
    });
    expect(result.id).toBe(42);
    expect(result.usersIds).toBeNull();
  });

  it("parses stat audience with campaigns and fp object", () => {
    const result = audienceDetailSchema.parse({
      id: 10,
      name: "Stat",
      type: "audience",
      expireDays: 14,
      hasClicks: true,
      hasConversions: false,
      hasHolds: false,
      hasRejects: false,
      campaignsIds: [100],
      campaigns: { "100": "Campaign A" },
      usersIds: null,
      fp: { id: 11, name: "Stat - FP" },
    });
    expect(result.fp).toEqual({ id: 11, name: "Stat - FP" });
    expect(result.campaigns).toEqual({ "100": "Campaign A" });
  });

  it("parses s2s audience with linked audiences", () => {
    const result = audienceDetailSchema.parse({
      id: 42,
      name: "My S2S",
      type: "s2s",
      expireDays: 10,
      audienceCode: "https://example.com/match_s2s/42/",
      linkedAudiencesIds: [1, 2],
      linkedAudiences: { "1": "aud1 [audience_code]", "2": "aud2 [fingerprint]" },
      usersIds: null,
      fp: null,
    });
    expect(result.linkedAudiencesIds).toEqual([1, 2]);
    expect(result.linkedAudiences).toEqual({
      "1": "aud1 [audience_code]",
      "2": "aud2 [fingerprint]",
    });
  });
});

describe("sourceDetailSchema", () => {
  it("parses GET /sources/{id} response", () => {
    const result = sourceDetailSchema.parse({
      id: 1,
      name: "Site",
      url: "https://example.com",
      state: "accepted",
    });
    expect(result.id).toBe(1);
    expect(result.state).toBe("accepted");
    expect(result.archive).toBe(0);
  });

  it("handles null name", () => {
    const result = sourceDetailSchema.parse({
      id: 2,
      name: null,
      url: "https://example.com",
      state: "onconfirm",
    });
    expect(result.name).toBe("");
  });
});

describe("sourceTableRowSchema", () => {
  it("parses data row with nested source object", () => {
    const result = sourceTableRowSchema.parse({
      source: { id: 1, name: "Site", state: 1, stage: "accepted" },
      domain: "site.com",
      views: "100",
      clicks: "5",
      income: "₽10",
    });
    expect(result.source).not.toBe("fullResult");
    if (result.source !== "fullResult") {
      expect(result.source.id).toBe(1);
    }
  });

  it("parses fullResult summary row", () => {
    const result = sourceTableRowSchema.parse({
      source: "fullResult",
      domain: null,
      views: "0",
      clicks: "0",
      income: "₽0",
    });
    expect(result.source).toBe("fullResult");
  });
});

describe("adUnitTableRowSchema", () => {
  it("parses data row with nested block object", () => {
    const result = adUnitTableRowSchema.parse({
      block: { id: 5, name: "Block 1", state: 1 },
      type: "inpagepush",
      queries: "10",
      views: "50",
      clicks: "2",
      income: "₽1",
    });
    expect(result.block).not.toBe("fullResult");
    if (result.block !== "fullResult") {
      expect(result.block.id).toBe(5);
    }
  });
});

describe("pubUserSchema", () => {
  it("parses real API response", () => {
    const result = pubUserSchema.parse({
      balance: 100,
      currency: "rub",
      notifications: { items: [], totalItems: 0, unreadItems: 0 },
    });
    expect(result.balance).toBe(100);
    expect(result.currency).toBe("rub");
  });
});

describe("reportConfigSchema", () => {
  it("parses report config structure", () => {
    const result = reportConfigSchema.parse({
      groups: { time: [{ id: "time_day" }] },
      metrics: { finance: [{ id: "finance_moneyOut" }] },
    });
    expect(result.groups.time).toHaveLength(1);
    expect(result.metrics.finance[0]!.id).toBe("finance_moneyOut");
  });
});

describe("financeRowSchema", () => {
  // Regression: the API has returned status as { id, label } since 2023 (KPE-6131);
  // our old z.number() rejected it. This is the layer where the tool actually broke
  // (tool tests mock PartnersClient and never hit the schema).
  it("parses status as an object { id, label } (real shape)", () => {
    const result = financeRowSchema.parse({
      date: "2025-01-15",
      money: "-439.71",
      type: "charge",
      extType: "campaign",
      comment: "spend",
      status: { id: 1, label: "Approved" },
    });
    expect(result.date).toBe("2025-01-15");
    expect(result.money).toBe("-439.71");
    expect(result.type).toBe("charge");
    expect(result.status).toEqual({ id: 1, label: "Approved" });
  });

  it("still parses a legacy numeric status (back-compat)", () => {
    const result = financeRowSchema.parse({
      date: "2025-01-15",
      money: "100.00",
      type: "deposit",
      status: 1,
    });
    expect(result.status).toBe(1);
  });

  it("parses a row with missing status", () => {
    const result = financeRowSchema.parse({
      date: "2025-01-15",
      money: "100.00",
      type: "deposit",
    });
    expect(result.status).toBeUndefined();
  });

  it("parses a full list response of finance rows", () => {
    const schema = listResponseSchema(financeRowSchema);
    const result = schema.parse({
      rows: [
        { date: "2025-01-15", money: "100.00", type: "deposit", status: { id: 2, label: "Paid" } },
        { date: "2025-01-16", money: "-50.00", type: "charge", status: 1 },
      ],
      totalRows: 2,
    });
    expect(result.rows).toHaveLength(2);
  });
});

describe("accountProfileSchema", () => {
  it("parses the KUI-6966 profile payload", () => {
    const result = accountProfileSchema.parse({
      id: 127296,
      balance: 3698.99,
      currency: "usd",
      registeredAt: "2021-01-01T00:00:00Z",
      timezone: 3,
    });
    expect(result.id).toBe(127296);
    expect(result.balance).toBe(3698.99);
    expect(result.timezone).toBe(3);
  });

  it("strips nothing extra but still keeps known fields if PII is present", () => {
    const result = accountProfileSchema.parse({
      id: 1,
      balance: 0,
      currency: "rub",
      registeredAt: "1970-01-01T00:00:00Z",
      timezone: 0,
      email: "secret@example.com",
    });
    expect(result.id).toBe(1);
    expect((result as { email?: string }).email).toBe("secret@example.com");
  });

  it("rejects a payload without id", () => {
    expect(() =>
      accountProfileSchema.parse({
        balance: 0,
        currency: "rub",
        registeredAt: "1970-01-01T00:00:00Z",
        timezone: 0,
      }),
    ).toThrow(z.ZodError);
  });

  it("rejects a timezone outside -12..12", () => {
    expect(() =>
      accountProfileSchema.parse({
        id: 1,
        balance: 0,
        currency: "usd",
        registeredAt: "1970-01-01T00:00:00Z",
        timezone: 13,
      }),
    ).toThrow(z.ZodError);
  });
});

describe("accountBalanceSchema", () => {
  it("parses the lightweight balance payload", () => {
    const result = accountBalanceSchema.parse({ balance: 3698.99, currency: "usd" });
    expect(result.balance).toBe(3698.99);
    expect(result.currency).toBe("usd");
  });

  it("rejects a payload without balance", () => {
    expect(() => accountBalanceSchema.parse({ currency: "usd" })).toThrow(z.ZodError);
  });
});

describe("paymentSystemsSchema", () => {
  const currency = {
    currency: "usd",
    currencyId: 20,
    commission: 3,
    constCommission: 0.5,
    min: 50,
    max: 10000,
    exchangeRateToAccountCurrency: 1,
  };
  const system = {
    id: 38,
    name: "paypal",
    isManualThroughManager: false,
    isPromocodeAvailable: true,
    taxPercent: 0,
    currencies: [currency],
  };

  it("parses a system with its currency conditions", () => {
    const result = paymentSystemsSchema.parse({ paymentSystems: [system] });

    expect(result.paymentSystems).toHaveLength(1);
    expect(result.paymentSystems[0]!.currencies[0]!.currencyId).toBe(20);
    expect(result.paymentSystems[0]!.currencies[0]!.max).toBe(10000);
  });

  it("accepts a null max and a null exchange rate", () => {
    const result = paymentSystemsSchema.parse({
      paymentSystems: [
        {
          ...system,
          currencies: [{ ...currency, max: null, exchangeRateToAccountCurrency: null }],
        },
      ],
    });

    expect(result.paymentSystems[0]!.currencies[0]!.max).toBeNull();
    expect(result.paymentSystems[0]!.currencies[0]!.exchangeRateToAccountCurrency).toBeNull();
  });

  it("keeps unknown fields so a new API field does not break the client", () => {
    const result = paymentSystemsSchema.parse({
      paymentSystems: [{ ...system, someFutureFlag: true }],
    });

    expect(result.paymentSystems[0]).toHaveProperty("someFutureFlag", true);
  });

  it("rejects a system whose currencies are missing", () => {
    const { currencies: _omitted, ...withoutCurrencies } = system;

    expect(() => paymentSystemsSchema.parse({ paymentSystems: [withoutCurrencies] })).toThrow();
  });
});

describe("dayMoneyLimitSchema", () => {
  it("parses a limit with its minimum", () => {
    const result = dayMoneyLimitSchema.parse({
      limit: 500,
      minimum: 50,
      currency: "usd",
    });

    expect(result.limit).toBe(500);
    expect(result.minimum).toBe(50);
  });

  it("accepts a null minimum, which marks the limit as not changeable", () => {
    const result = dayMoneyLimitSchema.parse({
      limit: 0,
      minimum: null,
      currency: "rub",
    });

    expect(result.minimum).toBeNull();
  });

  it("rejects a payload without a limit", () => {
    expect(() => dayMoneyLimitSchema.parse({ minimum: 50, currency: "usd" })).toThrow();
  });
});

describe("campaignBlockedSspsSchema (Restrictions, KUI-7902)", () => {
  it("parses the advertiser view and narrows it by `view`", () => {
    const result = campaignBlockedSspsSchema.parse(ADVERTISER_VIEW);

    expect(isAdvertiserRestrictions(result)).toBe(true);
    expect(result).toEqual(ADVERTISER_VIEW);
  });

  it("accepts null texts in the advertiser view", () => {
    const result = campaignBlockedSspsSchema.parse(ADVERTISER_VIEW_NO_TEXTS);

    expect(isAdvertiserRestrictions(result)).toBe(true);
  });

  it("parses the internal view with the new tag fields", () => {
    const result = campaignBlockedSspsSchema.parse(INTERNAL_VIEW);

    expect(isAdvertiserRestrictions(result)).toBe(false);
    expect(result).toMatchObject({ view: "internal", byTags: INTERNAL_VIEW.byTags });
  });

  it("still parses a body without `view` as the internal one", () => {
    const result = campaignBlockedSspsSchema.parse(LEGACY_INTERNAL_VIEW);

    expect(isAdvertiserRestrictions(result)).toBe(false);
    expect(result).toMatchObject(LEGACY_INTERNAL_VIEW);
  });

  it("rejects an advertiser view with an unknown metric", () => {
    expect(() =>
      campaignBlockedSspsSchema.parse({ ...ADVERTISER_VIEW, metric: "visits" }),
    ).toThrow();
  });
});

describe("creativeRowSchema (INV-M1, KUI-7838)", () => {
  it("INV-M1: parses reason, state and scanResults of a blocked creative and keeps extra fields", () => {
    const row = creativeRowSchema.parse({
      ad: {
        id: 7,
        state: { id: "blocked", label: "Blocked" },
        reason: "Malicious redirect",
        blockReason: "Malicious redirect",
        scanResults: {
          redirectChain: "a.example → b.example",
          flaggedDomain: "https://b.example/x",
          flaggedDomains: [{ host: "b.example", url: "https://b.example/x" }],
        },
      },
    });

    expect(row.ad?.reason).toBe("Malicious redirect");
    expect(row.ad?.state?.id).toBe("blocked");
    expect(row.ad?.scanResults).toEqual({
      redirectChain: "a.example → b.example",
      flaggedDomain: "https://b.example/x",
      flaggedDomains: [{ host: "b.example", url: "https://b.example/x" }],
    });
    expect((row.ad as Record<string, unknown>).blockReason).toBe("Malicious redirect");
  });

  it("INV-M1: fills missing scanResults fields with empty values", () => {
    const row = creativeRowSchema.parse({ ad: { id: 7, scanResults: {} } });

    expect(row.ad?.scanResults).toEqual({
      redirectChain: "",
      flaggedDomain: "",
      flaggedDomains: [],
    });
  });

  it("INV-M1: still parses a row from a backend without the new fields", () => {
    const row = creativeRowSchema.parse({ ad: { id: 7, title: "Old" } });

    expect(row.ad?.reason).toBeUndefined();
    expect(row.ad?.scanResults).toBeUndefined();
  });
});

describe("campaignRowSchema scanResults (INV-M2, KUI-7838)", () => {
  const base = {
    id: 41,
    name: "Clickunder",
    state: { id: "blocked" },
    type: { id: "clickunder" },
    folder: { id: 1, name: "Default" },
  };

  it("INV-M2: parses scanResults of a blocked clickunder campaign", () => {
    const scanResults = {
      redirectChain: "a.example → b.example",
      flaggedDomain: "https://b.example/x",
      flaggedDomains: [{ host: "b.example", url: "https://b.example/x" }],
    };
    const row = campaignRowSchema.parse({ campaign: { ...base, scanResults } });

    expect(row.campaign.scanResults).toEqual(scanResults);
  });

  it("INV-M2: fills missing fields and accepts null or absent scanResults", () => {
    expect(
      campaignRowSchema.parse({ campaign: { ...base, scanResults: {} } }).campaign.scanResults,
    ).toEqual({
      redirectChain: "",
      flaggedDomain: "",
      flaggedDomains: [],
    });
    expect(
      campaignRowSchema.parse({ campaign: { ...base, scanResults: null } }).campaign.scanResults,
    ).toBeNull();
    expect(campaignRowSchema.parse({ campaign: base }).campaign.scanResults).toBeUndefined();
  });
});

describe("INV-4 record and default schemas under zod 4", () => {
  const sourceRow = { source: "fullResult", views: "0", clicks: "0", income: "0" };

  it.each([
    {
      id: "INV-4 reportConfig groups/metrics records",
      schema: reportConfigSchema,
      input: { groups: { time: [{ id: "a" }] }, metrics: { fin: [{ id: "b" }] } },
      pick: (r: any) => [r.groups.time[0].id, r.metrics.fin[0].id],
      expected: ["a", "b"],
    },
    {
      id: "INV-4 extended bids record keeps keyed arrays",
      schema: extendedBidsResultSchema,
      input: { bids: { "31": [{ bid: 1 }] } },
      pick: (r: any) => [r.bids["31"].length],
      expected: [1],
    },
    {
      id: "INV-4 extended bids default to {} when absent",
      schema: extendedBidsResultSchema,
      input: {},
      pick: (r: any) => [Object.keys(r.bids).length],
      expected: [0],
    },
    {
      id: "INV-4 report rows default to [] when absent",
      schema: reportDataResponseSchema,
      input: { total: { clicks: 1 } },
      pick: (r: any) => [r.rows.length, r.total.clicks],
      expected: [0, 1],
    },
    {
      id: "INV-4 sources blockCounts accepts null",
      schema: sourceTableRowSchema,
      input: { ...sourceRow, blockCounts: null },
      pick: (r: any) => [r.blockCounts],
      expected: [null],
    },
    {
      id: "INV-4 sources blockCounts accepts string map",
      schema: sourceTableRowSchema,
      input: { ...sourceRow, blockCounts: { a: "1" } },
      pick: (r: any) => [r.blockCounts.a],
      expected: ["1"],
    },
  ])("$id", ({ schema, input, pick, expected }) => {
    expect(input).toBeDefined();
    expect(pick(schema.parse(input))).toEqual(expected);
  });

  it("INV-4 record rejects non-string map values", () => {
    expect(() => sourceTableRowSchema.parse({ ...sourceRow, blockCounts: { a: 1 } })).toThrow(
      z.ZodError,
    );
  });
});
