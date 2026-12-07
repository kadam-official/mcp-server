import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { lookup } from "node:dns/promises";
import { loadFile } from "../../src/utils/files.js";
import { isBlockedAddress } from "../../src/utils/remote-fetch.js";
import { resetConfig } from "../../src/config.js";

// DS-1671: uploads must not become a file-read or an internal-network proxy on the
// hosted (http) server. Each case carries the invariant id from the MR.

vi.mock("node:dns/promises", () => ({ lookup: vi.fn() }));
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return { ...actual, readFile: vi.fn(actual.readFile) };
});

const lookupMock = vi.mocked(lookup) as unknown as ReturnType<typeof vi.fn>;
const readFileMock = vi.mocked(readFile);

/** 24-byte PNG header: IHDR width 300, height 250. */
function png300x250(): Buffer {
  const buf = Buffer.alloc(24);
  buf[0] = 0x89;
  buf[1] = 0x50;
  buf.writeUInt32BE(300, 16);
  buf.writeUInt32BE(250, 20);
  return buf;
}

const PUBLIC_ADDR = [{ address: "93.184.215.14", family: 4 }];

function useTransport(mode: "http" | "stdio") {
  process.env.MCP_TRANSPORT = mode;
  resetConfig();
}

describe("loadFile (DS-1671)", () => {
  const originalTransport = process.env.MCP_TRANSPORT;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn(async () => new Response(png300x250(), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    lookupMock.mockReset();
    lookupMock.mockResolvedValue(PUBLIC_ADDR);
    readFileMock.mockClear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    if (originalTransport === undefined) delete process.env.MCP_TRANSPORT;
    else process.env.MCP_TRANSPORT = originalTransport;
    resetConfig();
  });

  describe("hosted (http) transport", () => {
    beforeEach(() => useTransport("http"));

    it.each(["/etc/hostname", "file:///etc/passwd", "~/.bashrc", "/tmp/x.png", "ftp://h/x.png"])(
      "I1: rejects local/non-http source %s without touching the filesystem or network",
      async (source) => {
        await expect(loadFile(source)).rejects.toThrow(/Local file paths are not accepted/);
        expect(readFileMock).not.toHaveBeenCalled();
        expect(fetchMock).not.toHaveBeenCalled();
      },
    );

    it.each([
      "http://10.75.3.150:8123/",
      "http://127.0.0.1:8080/metrics",
      "http://169.254.169.254/",
      "http://[::1]/",
      "http://[::ffff:127.0.0.1]/",
      "http://2130706433/",
      "http://0x7f000001/",
      "http://0.0.0.0/",
      "http://100.64.0.1/",
      "http://[fd00::1]/",
      "http://[fe80::1]/",
    ])("I2: rejects private IP-literal URL %s before any request", async (source) => {
      await expect(loadFile(source)).rejects.toThrow(/private or reserved network address/);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(lookupMock).not.toHaveBeenCalled();
    });

    it.each([
      ["internal IP", "http://10.75.3.150:8123/"],
      ["loopback", "http://127.0.0.1/"],
      ["metadata", "http://169.254.169.254/latest/meta-data/"],
      ["file scheme", "file:///etc/passwd"],
    ])("I3: a public host redirecting to %s is refused after one request", async (_, location) => {
      fetchMock.mockResolvedValueOnce(
        new Response("secret", { status: 302, headers: { location } }),
      );
      const err = await loadFile("http://185.162.233.80:443/h.png?to=x").catch((e: Error) => e);
      expect(err).toBeInstanceOf(Error);
      expect((err as Error).message).toMatch(/private or reserved|Unsupported URL scheme/);
      expect((err as Error).message).not.toContain("secret");
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock.mock.calls[0]![1]).toMatchObject({ redirect: "manual" });
    });

    it("I3: stops after too many redirects", async () => {
      fetchMock.mockImplementation(
        async () => new Response(null, { status: 302, headers: { location: "/again" } }),
      );
      await expect(loadFile("https://cdn.example.com/a.png")).rejects.toThrow(/redirects/);
      expect(fetchMock).toHaveBeenCalledTimes(6);
    });

    it.each([
      ["only private", [{ address: "10.0.0.5", family: 4 }]],
      ["mixed public+loopback", [...PUBLIC_ADDR, { address: "127.0.0.1", family: 4 }]],
      ["IPv6 ULA", [{ address: "fd12::1", family: 6 }]],
    ])("I4: rejects a hostname resolving to %s", async (_, addresses) => {
      lookupMock.mockResolvedValue(addresses);
      await expect(loadFile("https://internal.example.com/a.png")).rejects.toThrow(
        /private or reserved network address/,
      );
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("I5: downloads a public URL and parses dimensions", async () => {
      const file = await loadFile("https://cdn.example.com/banner.png");
      expect(file).toMatchObject({ filename: "banner.png", width: 300, height: 250 });
      expect(file.blob.size).toBe(24);
      expect(lookupMock).toHaveBeenCalledWith("cdn.example.com", { all: true });
    });

    it("I5: follows a redirect to another public host, re-checking it", async () => {
      fetchMock.mockResolvedValueOnce(
        new Response(null, { status: 301, headers: { location: "https://img.example.net/b.png" } }),
      );
      const file = await loadFile("https://cdn.example.com/a.png");
      expect(file.width).toBe(300);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(lookupMock).toHaveBeenNthCalledWith(2, "img.example.net", { all: true });
    });

    it("I5: error on upstream failure names the status, not the body", async () => {
      fetchMock.mockResolvedValueOnce(new Response("internal stack trace", { status: 500 }));
      const err = (await loadFile("https://cdn.example.com/a.png").catch((e) => e)) as Error;
      expect(err.message).toContain("HTTP 500");
      expect(err.message).not.toContain("stack trace");
    });

    it("I8: refuses a body above the size cap", async () => {
      fetchMock.mockResolvedValueOnce(
        new Response("x", { status: 200, headers: { "content-length": String(64 * 1024 * 1024) } }),
      );
      await expect(loadFile("https://cdn.example.com/big.mp4")).rejects.toThrow(/too large/);
    });
  });

  describe("local (stdio) transport", () => {
    beforeEach(() => useTransport("stdio"));

    it("I6: still reads a local file", async () => {
      const dir = await mkdtemp(join(tmpdir(), "ds1671-"));
      try {
        const path = join(dir, "local.png");
        await writeFile(path, png300x250());
        const file = await loadFile(path);
        expect(file).toMatchObject({ filename: "local.png", width: 300, height: 250 });
        expect(fetchMock).not.toHaveBeenCalled();
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });

    it("I6: still downloads URLs without the private-network check", async () => {
      const file = await loadFile("http://127.0.0.1:9000/dev.png");
      expect(file.width).toBe(300);
      expect(lookupMock).not.toHaveBeenCalled();
    });
  });
});

describe("isBlockedAddress", () => {
  it.each([
    "0.0.0.0",
    "10.1.2.3",
    "100.127.255.255",
    "127.0.0.1",
    "169.254.169.254",
    "172.31.0.1",
    "192.168.1.1",
    "224.0.0.1",
    "255.255.255.255",
    "::",
    "::1",
    "fc00::1",
    "fe80::1",
    "ff02::1",
    "::ffff:10.0.0.1",
    "not-an-ip",
  ])("I2: blocks %s", (addr) => {
    expect(isBlockedAddress(addr)).toBe(true);
  });

  it.each(["93.184.215.14", "185.162.233.80", "172.32.0.1", "100.128.0.1", "2606:4700::1111"])(
    "I5: allows public %s",
    (addr) => {
      expect(isBlockedAddress(addr)).toBe(false);
    },
  );
});
