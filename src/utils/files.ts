import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { getConfig } from "../config.js";
import { fetchRemote } from "./remote-fetch.js";

export interface LoadedFile {
  blob: Blob;
  filename: string;
  width: number;
  height: number;
}

function isLocalPath(source: string): boolean {
  return source.startsWith("/") || source.startsWith("~") || source.startsWith("file://");
}

function isHttpUrl(source: string): boolean {
  return /^https?:\/\//i.test(source);
}

/**
 * Load an upload source. The hosted (http) server only downloads public http(s) URLs:
 * a local path would read the server's own disk and a private address would reach its
 * network (DS-1671). The local (stdio) install keeps reading local files.
 */
export async function loadFile(source: string): Promise<LoadedFile> {
  const hosted = getConfig().MCP_TRANSPORT === "http";
  let buffer: ArrayBuffer;
  let filename: string;

  if (hosted && !isHttpUrl(source)) {
    throw new Error(
      "Local file paths are not accepted by the hosted Kadam MCP server; pass a public http(s) URL",
    );
  }

  if (isLocalPath(source)) {
    const filePath = source.startsWith("file://")
      ? new URL(source).pathname
      : source.startsWith("~")
        ? source.replace("~", process.env.HOME || "")
        : source;
    const nodeBuffer = await readFile(filePath).catch(() => {
      throw new Error(`File not found or unreadable: ${filePath}`);
    });
    buffer = nodeBuffer.buffer.slice(
      nodeBuffer.byteOffset,
      nodeBuffer.byteOffset + nodeBuffer.byteLength,
    );
    filename = basename(filePath);
  } else {
    buffer = await fetchRemote(source, { allowPrivateNetwork: !hosted });
    const urlPath = new URL(source).pathname;
    filename = urlPath.split("/").pop() || "file";
  }

  const blob = new Blob([buffer]);
  const { width, height } = parseImageDimensions(new Uint8Array(buffer));
  return { blob, filename, width, height };
}

export function parseImageDimensions(data: Uint8Array): { width: number; height: number } {
  if (data[0] === 0x89 && data[1] === 0x50) {
    const view = new DataView(data.buffer, data.byteOffset);
    return { width: view.getUint32(16), height: view.getUint32(20) };
  }
  if (data[0] === 0xff && data[1] === 0xd8) {
    let offset = 2;
    while (offset < data.length - 9) {
      if (data[offset] !== 0xff) {
        offset++;
        continue;
      }
      const marker = data[offset + 1]!;
      if (marker === 0xc0 || marker === 0xc2) {
        const view = new DataView(data.buffer, data.byteOffset);
        return { width: view.getUint16(offset + 7), height: view.getUint16(offset + 5) };
      }
      const segLen = (data[offset + 2]! << 8) | data[offset + 3]!;
      offset += 2 + segLen;
    }
  }
  return { width: 0, height: 0 };
}
