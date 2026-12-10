import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

/** Redirect hops followed by hand, each one re-validated (fetch's own follow would skip the checks). */
export const MAX_REDIRECTS = 5;
/** Total budget for one download, all hops and the body included. */
export const DOWNLOAD_TIMEOUT_MS = 30_000;
/** Largest accepted upload: MP4 creatives go up to 30MB (see kadam://reference/creative-formats). */
export const MAX_DOWNLOAD_BYTES = 32 * 1024 * 1024;

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export interface FetchPolicy {
  /**
   * Allow hosts that are or resolve to loopback/private/link-local/reserved addresses.
   * Only the local (stdio) install, where the caller already owns the machine, sets it.
   */
  readonly allowPrivateNetwork: boolean;
}

function buildPrivateRanges(): BlockList {
  const list = new BlockList();
  const v4: Array<[string, number]> = [
    ["0.0.0.0", 8],
    ["10.0.0.0", 8],
    ["100.64.0.0", 10],
    ["127.0.0.0", 8],
    ["169.254.0.0", 16],
    ["172.16.0.0", 12],
    ["192.168.0.0", 16],
    ["224.0.0.0", 4],
    ["240.0.0.0", 4],
  ];
  for (const [net, prefix] of v4) list.addSubnet(net, prefix, "ipv4");
  const v6: Array<[string, number]> = [
    // Unspecified (::), loopback (::1) and the deprecated IPv4-compatible block.
    ["::", 96],
    ["fc00::", 7],
    ["fe80::", 10],
    ["ff00::", 8],
  ];
  for (const [net, prefix] of v6) list.addSubnet(net, prefix, "ipv6");
  return list;
}

// Built once, never mutated after construction. BlockList also matches
// IPv4-mapped IPv6 (::ffff:a.b.c.d) against the IPv4 subnets.
const PRIVATE_RANGES = buildPrivateRanges();

/** True for any address a hosted server must never connect to on a caller's behalf. */
export function isBlockedAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 0) return true;
  return PRIVATE_RANGES.check(address, family === 4 ? "ipv4" : "ipv6");
}

function parseHttpUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Unsupported file source: pass an http(s) URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`Unsupported URL scheme ${url.protocol} — only http(s) URLs are accepted`);
  }
  return url;
}

async function assertPublicHost(url: URL): Promise<void> {
  // The WHATWG parser already normalised decimal/hex/short IPv4 forms.
  const host = url.hostname.replace(/^\[|\]$/g, "");
  let addresses: string[];
  if (isIP(host)) {
    addresses = [host];
  } else {
    const resolved = await lookup(host, { all: true }).catch(() => {
      throw new Error(`Could not resolve host ${url.hostname}`);
    });
    addresses = resolved.map((r) => r.address);
  }
  if (addresses.length === 0 || addresses.some(isBlockedAddress)) {
    throw new Error(
      `Refusing to download from ${url.hostname}: it points to a private or reserved network address`,
    );
  }
}

async function readCapped(response: Response, limit: number): Promise<ArrayBuffer> {
  const tooLarge = () => new Error(`File is too large (max ${limit / (1024 * 1024)}MB)`);
  if (Number(response.headers.get("content-length")) > limit) {
    await response.body?.cancel();
    throw tooLarge();
  }
  if (!response.body) return new ArrayBuffer(0);

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      throw tooLarge();
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out.buffer;
}

/**
 * Download an http(s) resource without letting the caller steer the server into its
 * own network: every hop (the first request and each redirect) is scheme-checked and,
 * unless the policy allows private networks, resolved and refused when ANY address is
 * private/reserved. Errors name the status, never the response body.
 *
 * Residual risk: the resolve-then-connect gap (DNS rebinding) is not closed here; the
 * egress NetworkPolicy of the hosted deployment is the backstop.
 */
export async function fetchRemote(source: string, policy: FetchPolicy): Promise<ArrayBuffer> {
  let url = parseHttpUrl(source);
  const signal = AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS);

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!policy.allowPrivateNetwork) await assertPublicHost(url);

    const response = await fetch(url, { redirect: "manual", signal }).catch((error: unknown) => {
      const reason =
        error instanceof Error && error.name === "TimeoutError" ? "timed out" : "network error";
      throw new Error(`Failed to download file from ${source}: ${reason}`);
    });

    if (REDIRECT_STATUSES.has(response.status)) {
      const location = response.headers.get("location");
      await response.body?.cancel();
      if (!location) {
        throw new Error(`Failed to download file from ${source}: redirect without a Location`);
      }
      url = parseHttpUrl(new URL(location, url).href);
      continue;
    }

    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Failed to download file from ${source}: HTTP ${response.status}`);
    }
    return readCapped(response, MAX_DOWNLOAD_BYTES);
  }

  throw new Error(`Failed to download file from ${source}: more than ${MAX_REDIRECTS} redirects`);
}
