import type { HttpClient } from "../../src/api/http-client.js";
import { OptionsRegistry } from "../../src/api/options-registry.js";

vi.mock("../../src/logger.js", () => ({
  logger: { child: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }) },
  createToolLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));

/** geoID 13 has no ISO code by design (KUI-7087); the backend returns it with code: null. */
const COUNTRIES = [
  { id: 34, code: "US", label: "United States", tier: 1 },
  { id: 13, code: null, label: "Другие страны мира", tier: null },
  { id: 40, code: "BR", label: "Brazil", tier: null },
];

function createRegistry(): OptionsRegistry {
  const http = {
    get: vi.fn().mockResolvedValue({ countries: COUNTRIES }),
  } as unknown as HttpClient;
  return new OptionsRegistry(http);
}

describe("OptionsRegistry country resolution (KI-1362)", () => {
  it("builds the ISO map without the country that has no code", async () => {
    const map = await createRegistry().getCountryMap();

    expect([...map.entries()]).toEqual([
      ["US", 34],
      ["BR", 40],
    ]);
    expect([...map.values()]).not.toContain(13);
  });

  it("resolves ISO codes case-insensitively next to a null-code country", async () => {
    await expect(createRegistry().resolveCountryIds("us, BR")).resolves.toEqual([34, 40]);
  });

  it("still rejects an unknown ISO code", async () => {
    await expect(createRegistry().resolveCountryIds("XX")).rejects.toThrow(
      "Unknown country code: XX",
    );
  });
});
