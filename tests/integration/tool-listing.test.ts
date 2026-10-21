import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { resetConfig } from "../../src/config.js";
import { ClientPool } from "../../src/api/client-pool.js";
import { createMcpServer } from "../../src/server-factory.js";
import type { SessionAccess } from "../../src/types/access.js";

/** Tools the API answers 403 to for a client token; they exist only under impersonation. */
const MANAGER_ONLY_TOOLS = [
  "kadam_adv_bulk_replace_urls",
  "kadam_adv_set_easy_start",
  "kadam_adv_get_filtered_audience_sources",
];
/**
 * Restrictions answer every session (KUI-7902): a manager gets the internal view, a client
 * with Tag-based restrictions the advertiser view, any other client a 403 explaining the flag.
 */
const RESTRICTIONS_TOOLS = [
  "kadam_adv_get_blocked_traffic_sources",
  "kadam_adv_get_creative_blocked_sources",
];
const FULL_CATALOG = 81;
const CLIENT_CATALOG = FULL_CATALOG - MANAGER_ONLY_TOOLS.length;

vi.mock("../../src/logger.js", () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    fatal: vi.fn(),
    debug: vi.fn(),
    child: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
  },
  createToolLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));

/** Label that exists only in the mocked options, never in the static resource text. */
const MOCK_CP_LABEL = "Mock CPC";

function mockOptionsRegistry() {
  return {
    getCampaignOptions: vi.fn().mockResolvedValue({
      cpTypes: [{ id: 0, label: MOCK_CP_LABEL }],
      categories: [],
      subAges: [],
      options: { allowAgeSelection: false, allowGenderSelection: false },
    }),
    getMaterialOptions: vi.fn().mockResolvedValue({ sizes: [] }),
  };
}

async function createFullServer(access?: SessionAccess) {
  const pool = new ClientPool({
    advBaseUrl: "https://partners.kadam.net/api/v1",
    pubBaseUrl: "https://pub.kadam.net/api",
  });
  const registry = mockOptionsRegistry();
  vi.spyOn(pool, "resolve").mockReturnValue({ adv: { options: registry } as never, pub: null });

  const server = createMcpServer(pool, access);

  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "0.0.1" });
  await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);

  return { server, client, registry };
}

describe("Tool listing integration", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    vi.resetModules();
    process.env = { ...originalEnv };
    process.env.KADAM_ADV_API_KEY = "test-key";
    process.env.KADAM_PUB_API_KEY = "test-key";
    resetConfig();
  });

  afterEach(() => {
    process.env = originalEnv;
    resetConfig();
  });

  it(`a client session lists ${CLIENT_CATALOG} tools — none of the manager-only ones`, async () => {
    const { client } = await createFullServer();
    const result = await client.listTools();
    expect(result.tools).toBeDefined();
    expect(result.tools!.length).toBe(CLIENT_CATALOG);
    const names = result.tools!.map((t) => t.name);
    for (const name of MANAGER_ONLY_TOOLS) expect(names).not.toContain(name);
    for (const name of RESTRICTIONS_TOOLS) expect(names).toContain(name);
  });

  it(`an impersonation session lists all ${FULL_CATALOG} tools`, async () => {
    const { client } = await createFullServer({ impersonation: true });
    const result = await client.listTools();
    expect(result.tools!.length).toBe(FULL_CATALOG);
    const names = result.tools!.map((t) => t.name);
    for (const name of MANAGER_ONLY_TOOLS) expect(names).toContain(name);

it("all 40 tools are listed", async () => {
    const { client } = await createFullServer();
    const result = await client.listTools();
    expect(result.tools).toBeDefined();
    expect(result.tools!.length).toBe(40);
  });

  it("lists the change log tool as read-only", async () => {
    const { client } = await createFullServer();
    const result = await client.listTools();
    const tool = result.tools!.find((t) => t.name === "kadam_adv_get_change_log");
    expect(tool).toBeDefined();
    expect(tool!.annotations?.readOnlyHint).toBe(true);
  });

  it("all advertiser tools have names starting with kadam_adv_", async () => {
    const { client } = await createFullServer();
    const result = await client.listTools();
    const advTools = result.tools!.filter((t) => t.name!.startsWith("kadam_adv_"));
    const nonAdvAdvertiserTools = result.tools!.filter(
      (t) => !t.name!.startsWith("kadam_adv_") && !t.name!.startsWith("kadam_pub_"),
    );
    expect(nonAdvAdvertiserTools).toHaveLength(0);
    expect(advTools.length).toBeGreaterThan(0);
    advTools.forEach((t) => expect(t.name).toMatch(/^kadam_adv_/));
  });

  it("all publisher tools have names starting with kadam_pub_", async () => {
    const { client } = await createFullServer();
    const result = await client.listTools();
    const pubTools = result.tools!.filter((t) => t.name!.startsWith("kadam_pub_"));
    expect(pubTools.length).toBeGreaterThan(0);
    pubTools.forEach((t) => expect(t.name).toMatch(/^kadam_pub_/));
  });

  it("every tool has a non-empty description", async () => {
    const { client } = await createFullServer();
    const result = await client.listTools();
    result.tools!.forEach((t) => {
      expect(t.description).toBeDefined();
      expect(typeof t.description).toBe("string");
      expect(t.description!.trim().length).toBeGreaterThan(0);
    });
  });

  it("every tool has an inputSchema", async () => {
    const { client } = await createFullServer();
    const result = await client.listTools();
    result.tools!.forEach((t) => {
      expect(t.inputSchema).toBeDefined();
      expect(typeof t.inputSchema).toBe("object");
    });
  });

  it("every input object with properties is published closed (additionalProperties: false)", async () => {
    // The tools/list contract zod 3 + zod-to-json-schema published; zod 4 drops it unless asked.
    const { client } = await createFullServer({ impersonation: true });
    const result = await client.listTools();
    const open: string[] = [];
    const walk = (node: unknown, path: string): void => {
      if (Array.isArray(node)) return node.forEach((n, i) => walk(n, `${path}/${i}`));
      if (!node || typeof node !== "object") return;
      const obj = node as Record<string, unknown>;
      const props = obj.properties as Record<string, unknown> | undefined;
      if (obj.type === "object" && props && Object.keys(props).length > 0) {
        if (obj.additionalProperties !== false) open.push(path);
      }
      for (const [k, v] of Object.entries(obj)) walk(v, `${path}/${k}`);
    };
    result.tools!.forEach((t) => walk(t.inputSchema, t.name));
    expect(open).toEqual([]);
  });

  it("9 resources listed", async () => {
    const { client } = await createFullServer();
    const result = await client.listResources();
    expect(result.resources).toBeDefined();
    expect(result.resources!.length).toBe(9);
  });

  it("resource kadam://reference/campaign-types content contains Push (id: 30)", async () => {
    const { client, registry } = await createFullServer();
    const result = await client.readResource({ uri: "kadam://reference/campaign-types" });
    expect(result.contents).toBeDefined();
    expect(result.contents!.length).toBeGreaterThan(0);
    const textContent = result.contents!.find((c) => "text" in c) as { text: string } | undefined;
    expect(textContent).toBeDefined();
    expect(textContent!.text).toContain("Push (id: 30)");
    expect(textContent!.text).toContain(`Pricing: ${MOCK_CP_LABEL}`);
    expect(registry.getCampaignOptions).toHaveBeenCalled();
  });

  it("resource kadam://reference/pricing-models content contains CPC", async () => {
    const { client, registry } = await createFullServer();
    const result = await client.readResource({ uri: "kadam://reference/pricing-models" });
    expect(result.contents).toBeDefined();
    expect(result.contents!.length).toBeGreaterThan(0);
    const textContent = result.contents!.find((c) => "text" in c) as { text: string } | undefined;
    expect(textContent).toBeDefined();
    expect(textContent!.text).toContain(`- ${MOCK_CP_LABEL} (id: 0)`);
    expect(registry.getCampaignOptions).toHaveBeenCalled();
  });

  it("4 prompts listed", async () => {
    const { client } = await createFullServer();
    const result = await client.listPrompts();
    expect(result.prompts).toBeDefined();
    expect(result.prompts!.length).toBe(4);
  });

  it("prompt kadam_launch_campaign exists", async () => {
    const { client } = await createFullServer();
    const result = await client.listPrompts();
    const prompt = result.prompts!.find((p) => p.name === "kadam_launch_campaign");
    expect(prompt).toBeDefined();
  });

  it("prompt kadam_campaign_performance exists", async () => {
    const { client } = await createFullServer();
    const result = await client.listPrompts();
    const prompt = result.prompts!.find((p) => p.name === "kadam_campaign_performance");
    expect(prompt).toBeDefined();
  });

  it("tool kadam_adv_list_campaigns has readOnlyHint annotation", async () => {
    const { client } = await createFullServer();
    const result = await client.listTools();
    const tool = result.tools!.find((t) => t.name === "kadam_adv_list_campaigns");
    expect(tool).toBeDefined();
    expect(tool!.annotations).toBeDefined();
    expect(tool!.annotations!.readOnlyHint).toBe(true);
  });

  it("tool kadam_adv_get_account has readOnlyHint annotation", async () => {
    const { client } = await createFullServer();
    const result = await client.listTools();
    const tool = result.tools!.find((t) => t.name === "kadam_adv_get_account");
    expect(tool).toBeDefined();
    expect(tool!.annotations).toBeDefined();
    expect(tool!.annotations!.readOnlyHint).toBe(true);
  });

  it("tool kadam_adv_list_payment_systems has readOnlyHint annotation", async () => {
    const { client } = await createFullServer();
    const result = await client.listTools();
    const tool = result.tools!.find((t) => t.name === "kadam_adv_list_payment_systems");
    expect(tool).toBeDefined();
    expect(tool!.annotations).toBeDefined();
    expect(tool!.annotations!.readOnlyHint).toBe(true);
  });

  it("tool kadam_adv_get_balance has readOnlyHint annotation", async () => {
    const { client } = await createFullServer();
    const result = await client.listTools();
    const tool = result.tools!.find((t) => t.name === "kadam_adv_get_balance");
    expect(tool).toBeDefined();
    expect(tool!.annotations).toBeDefined();
    expect(tool!.annotations!.readOnlyHint).toBe(true);
  });

  it("tool kadam_adv_get_day_money_limit has readOnlyHint annotation", async () => {
    const { client } = await createFullServer();
    const result = await client.listTools();
    const tool = result.tools!.find((t) => t.name === "kadam_adv_get_day_money_limit");
    expect(tool).toBeDefined();
    expect(tool!.annotations).toBeDefined();
    expect(tool!.annotations!.readOnlyHint).toBe(true);
  });

  it("tool kadam_adv_move_campaigns is listed as idempotent", async () => {
    const { client } = await createFullServer();
    const result = await client.listTools();
    const tool = result.tools!.find((candidate) => candidate.name === "kadam_adv_move_campaigns");

    expect(tool).toBeDefined();
    expect(tool!.annotations!.idempotentHint).toBe(true);
  });

  it("tool kadam_adv_set_day_money_limit is not marked read-only", async () => {
    const { client } = await createFullServer();
    const result = await client.listTools();
    const tool = result.tools!.find((t) => t.name === "kadam_adv_set_day_money_limit");
    expect(tool).toBeDefined();
    expect(tool!.annotations).toBeDefined();
    expect(tool!.annotations!.readOnlyHint).toBeFalsy();
  });
});
