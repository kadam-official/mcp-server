import {
  createToolClient,
  getTextFromResult,
  type MockPartnersClient,
} from "../../helpers/tool-client.js";
import { journalModule } from "../../../src/tools/advertiser/journal.js";
import { journalRowSchema } from "../../../src/api/schemas/advertiser.js";
import { resetConfig } from "../../../src/config.js";

vi.mock("../../../src/logger.js", () => ({
  logger: { child: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }) },
  createToolLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));

beforeEach(() => {
  process.env.KADAM_ADV_API_KEY = "test-adv-key";
});
afterEach(() => {
  delete process.env.KADAM_ADV_API_KEY;
  resetConfig();
});

const ROW = {
  id: "c19f2562-640a-4e2a-a2de-1d6ebadd979e",
  seq: 1,
  date: "2026-10-21 12:00:00",
  entity: "campaign",
  entityLabel: "Кампании",
  entityId: "42",
  fieldName: "campaignDayMoneyLimit",
  fieldLabel: "Дневной лимит бюджета",
  before: '"100"',
  after: '"250"',
  beforeDisplay: '"100"',
  afterDisplay: '"250"',
  channel: "api",
  editor: "you",
};

function page(rows: unknown[], extra: Record<string, unknown> = {}) {
  return { rows, page: 1, perPage: 50, totalRows: rows.length, isHasNextPage: false, ...extra };
}

describe("journal tool", () => {
  it("is read-only and named in the advertiser namespace", async () => {
    const { client } = await createToolClient(journalModule);
    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === "kadam_adv_get_change_log");

    expect(tool).toBeDefined();
    expect(tool?.annotations?.readOnlyHint).toBe(true);
  });

  it("formats who changed what, when and from where", async () => {
    const { client, mockApi } = await createToolClient(journalModule);
    const api = mockApi as MockPartnersClient;
    api.listJournal.mockResolvedValue(page([ROW]));

    const result = await client.callTool({ name: "kadam_adv_get_change_log", arguments: {} });
    const text = getTextFromResult(result);

    expect(text).toContain("2026-10-21 12:00:00");
    expect(text).toContain("Дневной лимит бюджета");
    expect(text).toContain("campaign #42");
    expect(text).toContain('"100"');
    expect(text).toContain('"250"');
    expect(text).toContain("you");
    expect(text).toContain("api");
  });

  it("names the author by type", async () => {
    const { client, mockApi } = await createToolClient(journalModule);
    const api = mockApi as MockPartnersClient;
    api.listJournal.mockResolvedValue(
      page([
        { ...ROW, seq: 1, editor: "you" },
        { ...ROW, seq: 2, editor: "kadam" },
        { ...ROW, seq: 3, editor: "system", channel: "console" },
        { ...ROW, seq: 4, editor: "unknown", channel: "" },
      ]),
    );

    const text = getTextFromResult(
      await client.callTool({ name: "kadam_adv_get_change_log", arguments: {} }),
    );

    expect(text).toContain("by you");
    expect(text).toContain("by Kadam staff");
    expect(text).toContain("by system");
    expect(text).toContain("by unknown");
  });

  it("passes filters through and caps perPage", async () => {
    const { client, mockApi } = await createToolClient(journalModule);
    const api = mockApi as MockPartnersClient;
    api.listJournal.mockResolvedValue(page([ROW]));

    await client.callTool({
      name: "kadam_adv_get_change_log",
      arguments: {
        entity: "campaign",
        entityId: "42",
        fieldName: "campaignDayMoneyLimit",
        dateFrom: "2026-10-01 00:00:00",
        dateTo: "2026-10-21 23:59:59",
        page: 2,
        perPage: 500,
      },
    });

    expect(api.listJournal).toHaveBeenCalledWith({
      entity: "campaign",
      entityId: "42",
      fieldName: "campaignDayMoneyLimit",
      dateFrom: "2026-10-01 00:00:00",
      dateTo: "2026-10-21 23:59:59",
      page: 2,
      perPage: 50,
    });
  });

  it("does not send filters the agent did not set", async () => {
    const { client, mockApi } = await createToolClient(journalModule);
    const api = mockApi as MockPartnersClient;
    api.listJournal.mockResolvedValue(page([ROW]));

    await client.callTool({ name: "kadam_adv_get_change_log", arguments: {} });

    expect(api.listJournal).toHaveBeenCalledWith({ page: 1, perPage: 50 });
  });

  it("rejects an entity the journal does not expose", async () => {
    const { client, mockApi } = await createToolClient(journalModule);
    const api = mockApi as MockPartnersClient;

    const result = await client.callTool({
      name: "kadam_adv_get_change_log",
      arguments: { entity: "ssp" },
    });

    expect(result.isError).toBe(true);
    expect(api.listJournal).not.toHaveBeenCalled();
  });

  it("says so when there are no changes", async () => {
    const { client, mockApi } = await createToolClient(journalModule);
    const api = mockApi as MockPartnersClient;
    api.listJournal.mockResolvedValue(page([]));

    const text = getTextFromResult(
      await client.callTool({ name: "kadam_adv_get_change_log", arguments: { entityId: "1" } }),
    );

    expect(text).toContain("No changes found");
  });

  it("points to the next page", async () => {
    const { client, mockApi } = await createToolClient(journalModule);
    const api = mockApi as MockPartnersClient;
    api.listJournal.mockResolvedValue(
      page([ROW], { totalRows: 120, isHasNextPage: true, perPage: 50 }),
    );

    const text = getTextFromResult(
      await client.callTool({ name: "kadam_adv_get_change_log", arguments: {} }),
    );

    expect(text).toContain("page 1/3");
    expect(text).toContain("page=2");
  });

  it("never prints fields the API must not send, even if one slips through", async () => {
    const { client, mockApi } = await createToolClient(journalModule);
    const api = mockApi as MockPartnersClient;
    api.listJournal.mockResolvedValue(
      page(
        [ROW].map((r) =>
          journalRowSchema.parse({ ...r, ip: "203.0.113.7", userAgent: "UA-secret" }),
        ),
      ),
    );

    const text = getTextFromResult(
      await client.callTool({ name: "kadam_adv_get_change_log", arguments: {} }),
    );

    expect(text).not.toContain("203.0.113.7");
    expect(text).not.toContain("UA-secret");
  });
});

describe("journalRowSchema", () => {
  it("parses an API row", () => {
    const row = journalRowSchema.parse(ROW);

    expect(row.entityId).toBe("42");
    expect(row.editor).toBe("you");
  });

  it("accepts a legacy row without a channel", () => {
    const { channel: _channel, ...legacy } = ROW;

    expect(journalRowSchema.parse(legacy).channel).toBe("");
  });

  it("accepts null display values", () => {
    const row = journalRowSchema.parse({ ...ROW, beforeDisplay: null, afterDisplay: null });

    expect(row.beforeDisplay).toBeNull();
  });

  it("rejects an unknown author type", () => {
    expect(() => journalRowSchema.parse({ ...ROW, editor: "someone@example.com" })).toThrow();
  });
});
