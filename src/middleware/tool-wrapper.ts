import type { McpServer, ToolCallback } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { createToolLogger } from "../logger.js";
import { keyFingerprint } from "../utils/key-fingerprint.js";
import { AuthError } from "../errors.js";
import { ApiError } from "../api/http-client.js";
import type { Product } from "../types/tool-module.js";
import type { AdvContext, PubContext } from "../context.js";
import type { ClientPool } from "../api/client-pool.js";
import {
  CLIENT_ACCESS,
  satisfiesRequirement,
  type AccessRequirement,
  type SessionAccess,
} from "../types/access.js";

export type ToolHandler<TArgs, TCtx> = (args: TArgs, ctx: TCtx) => Promise<string>;

export interface ToolDefinition {
  name: string;
  description: string;
  product: Product;
  annotations?: ToolAnnotations;
  /**
   * Role the session must have for the tool to exist in its catalog. A tool that the
   * API answers 403 to for a plain client token declares `"impersonation"` and is then
   * simply not registered for client sessions — the model never sees a tool it cannot
   * call. The API keeps enforcing the rule on its side regardless.
   */
  requires?: AccessRequirement;
}

/**
 * Credentials this wrapper resolves tool clients with. The source is decided
 * by the bootstrap, NOT read from global config here:
 * - HTTP (multi-tenant): the per-request Bearer for the session's cabinet.
 * - stdio (single-tenant): the env-configured KADAM_*_API_KEY.
 */
export interface ToolCredentials {
  readonly advKey?: string;
  readonly pubKey?: string;
}

type ContextForProduct<P extends Product> = P extends "advertiser" ? AdvContext : PubContext;

/**
 * Object schema that tools/list publishes with `additionalProperties: false`.
 * Zod 3 (via zod-to-json-schema) emitted it for every object; zod 4 drops it for
 * input schemas, so clients would see the tool contract loosen. Parsing is
 * unchanged: unknown keys are still stripped. Use it for objects nested in a
 * tool's input; top-level shapes get it in `register`.
 */
export function closedObject<TShape extends z.ZodRawShape>(shape: TShape) {
  return z.object(shape).meta({ additionalProperties: false });
}

/** A tool without arguments stays open, as zod 3 published it. */
function closedInputSchema(shape: z.ZodRawShape): z.ZodObject {
  return Object.keys(shape).length === 0 ? z.object(shape) : closedObject(shape);
}

export class ToolWrapper {
  constructor(
    private readonly server: McpServer,
    private readonly clientPool: ClientPool,
    private readonly credentials: ToolCredentials,
    readonly access: SessionAccess = CLIENT_ACCESS,
  ) {}

  /** Convenience for modules that shape an input schema by role. */
  get impersonation(): boolean {
    return this.access.impersonation;
  }

  register<TShape extends z.ZodRawShape, P extends Product>(
    definition: ToolDefinition & { product: P },
    schema: TShape,
    handler: ToolHandler<z.infer<z.ZodObject<TShape>>, ContextForProduct<P>>,
  ): void {
    if (!satisfiesRequirement(this.access, definition.requires)) {
      return;
    }

    const log = createToolLogger(definition.name);
    const keyFp = keyFingerprint(this.credentials.advKey ?? this.credentials.pubKey);
    const { product } = definition;
    const resolveCtx = () => this.resolveProductContext(product);
    const fmtErr = (e: unknown) => this.formatError(e);
    const inputSchema = z.object(schema);

    const callback = async (args: Record<string, unknown>, _extra: unknown) => {
      const startTime = Date.now();

      try {
        const parsed = inputSchema.parse(args);
        const ctx = resolveCtx();

        const result = await (
          handler as ToolHandler<z.infer<z.ZodObject<TShape>>, AdvContext | PubContext>
        )(parsed, ctx);

        const elapsed = Date.now() - startTime;
        log.info({ elapsed, resultSize: result.length, keyFp }, "Tool completed");

        return { content: [{ type: "text" as const, text: result }] };
      } catch (error) {
        const elapsed = Date.now() - startTime;
        const message = fmtErr(error);

        log.error({ elapsed, error: message, keyFp }, "Tool failed");

        return {
          content: [{ type: "text" as const, text: message }],
          isError: true as const,
        };
      }
    };

    this.server.registerTool(
      definition.name,
      {
        description: definition.description,
        inputSchema: closedInputSchema(schema),
        annotations: definition.annotations,
      },
      callback as ToolCallback<z.ZodObject>,
    );
  }

  private resolveProductContext(product: Product): AdvContext | PubContext {
    if (product === "advertiser") {
      if (!this.credentials.advKey) {
        throw new AuthError(
          "No advertiser API key for this request. In HTTP mode send " +
            "Authorization: Bearer <key>; in stdio mode set KADAM_ADV_API_KEY " +
            "(from partners.kadam.net -> Profile -> API).",
        );
      }
      const resolved = this.clientPool.resolve(this.credentials.advKey, undefined);
      return { adv: resolved.adv! } satisfies AdvContext;
    }

    if (!this.credentials.pubKey) {
      throw new AuthError(
        "No publisher API key for this request. In HTTP mode send " +
          "Authorization: Bearer <key>; in stdio mode set KADAM_PUB_API_KEY " +
          "(from pub.kadam.net -> Profile -> API).",
      );
    }
    const resolved = this.clientPool.resolve(undefined, this.credentials.pubKey);
    return { pub: resolved.pub! } satisfies PubContext;
  }

  private formatError(error: unknown): string {
    if (error instanceof AuthError) {
      return error.message;
    }

    if (error instanceof ApiError) {
      if (error.status === 401) {
        return "API key is invalid or expired. Check your API key configuration.";
      }
      // 403 is the server's own verdict — a disabled feature reads the same as a bad key
      // unless its message survives.
      if (error.status === 403) {
        if (error.message.length > 0) return error.message;

        return "Access denied. The API key may be invalid or the feature is not enabled for this account.";
      }
      if (error.status === 404) {
        return "Resource not found. Verify the ID is correct.";
      }
      if (error.status === 422) {
        return `Validation error: ${error.message}`;
      }
      return `API error (${error.status}): ${error.message}`;
    }

    if (error instanceof z.ZodError) {
      const issues = error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n");
      return `API response validation failed:\n${issues}`;
    }

    if (error instanceof Error) {
      return `Error: ${error.message}`;
    }

    return `Unexpected error: ${String(error)}`;
  }
}
