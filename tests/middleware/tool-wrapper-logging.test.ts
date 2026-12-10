import { describe, it, expect, vi, beforeEach } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { z } from "zod";
import { ToolWrapper, type ToolCredentials } from "../../src/middleware/tool-wrapper.js";
import { ClientPool } from "../../src/api/client-pool.js";
import { keyFingerprint } from "../../src/utils/key-fingerprint.js";

// DS-1671 I7: tool logs carry a non-reversible key fingerprint, never the key.

const log = vi.hoisted(() => ({
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
}));

vi.mock("../../src/logger.js", () => ({
  logger: { ...log, child: () => log },
  createToolLogger: () => log,
}));

const RAW_KEY = "adv-secret-key-0123456789";

async function callTool(credentials: ToolCredentials, fail: boolean) {
  const server = new McpServer({ name: "test", version: "0.0.1" });
  const pool = new ClientPool({
    advBaseUrl: "https://partners.kadam.net/api/v1",
    pubBaseUrl: "https://pub.kadam.net/api",
  });
  const wrapper = new ToolWrapper(server, pool, credentials);
  wrapper.register(
    { name: "fp_tool", description: "fingerprint probe", product: "advertiser" },
    { input: z.string() },
    async () => {
      if (fail) throw new Error("boom");
      return "ok";
    },
  );
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "0.0.1" });
  await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
  await client.callTool({ name: "fp_tool", arguments: { input: "x" } });
}

describe("tool logging key fingerprint (DS-1671)", () => {
  beforeEach(() => {
    log.info.mockClear();
    log.error.mockClear();
  });

  it("I7: keyFingerprint is 12 hex chars, stable, and not the key", () => {
    const fp = keyFingerprint(RAW_KEY);
    expect(fp).toMatch(/^[0-9a-f]{12}$/);
    expect(keyFingerprint(RAW_KEY)).toBe(fp);
    expect(keyFingerprint("other-key")).not.toBe(fp);
    expect(keyFingerprint(undefined)).toBeUndefined();
  });

  it.each([
    ["Tool completed", false, "info"],
    ["Tool failed", true, "error"],
  ] as const)("I7: '%s' logs keyFp and never the raw key", async (msg, fail, level) => {
    await callTool({ advKey: RAW_KEY }, fail);
    const calls = log[level].mock.calls.filter((c) => c[1] === msg);
    expect(calls).toHaveLength(1);
    expect(calls[0]![0]).toMatchObject({ keyFp: keyFingerprint(RAW_KEY) });
    const everything = JSON.stringify([...log.info.mock.calls, ...log.error.mock.calls]);
    expect(everything).not.toContain(RAW_KEY);
  });
});
