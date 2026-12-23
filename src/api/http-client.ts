import { logger } from "../logger.js";

export interface HttpClientOptions {
  baseUrl: string;
  apiKey: string;
  maxRetries?: number;
  timeout?: number;
}

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly responseBody?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export interface RequestOptions {
  /** false for a call that must not repeat: a lost response may hide an applied write. */
  retry?: boolean;
}

const RETRY_DELAYS = [1000, 2000, 4000];
const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);

/**
 * Methods we may replay after a timeout, a dropped connection or a 5xx. Repeating any of
 * these lands on the same row, so at worst the second call is a no-op. POST does not:
 * a create that timed out may well have succeeded, and replaying it bills the advertiser
 * for a second campaign. A 429 is different — the rate limiter rejects before the request
 * is processed — so that one is retried for every method.
 */
const REPLAYABLE_METHODS = new Set(["GET", "HEAD", "PUT", "DELETE", "OPTIONS"]);

export class HttpClient {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly maxRetries: number;
  private readonly timeout: number;
  private readonly log = logger.child({ component: "http-client" });

  constructor(options: HttpClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/$/, "");
    this.apiKey = options.apiKey;
    this.maxRetries = options.maxRetries ?? 3;
    this.timeout = options.timeout ?? 30_000;
  }

  async get<T = unknown>(path: string, params?: Record<string, string>): Promise<T> {
    const url = this.buildUrl(path, params);
    return this.request<T>("GET", url);
  }

  async post<T = unknown>(path: string, body?: unknown, options?: RequestOptions): Promise<T> {
    const url = this.buildUrl(path);
    return this.request<T>("POST", url, body, options);
  }

  async put<T = unknown>(path: string, body?: unknown): Promise<T> {
    const url = this.buildUrl(path);
    return this.request<T>("PUT", url, body);
  }

  async patch<T = unknown>(path: string, body?: unknown): Promise<T> {
    const url = this.buildUrl(path);
    return this.request<T>("PATCH", url, body);
  }

  /** Body is optional because Kadam deletes collections by id list (DELETE /campaigns). */
  async delete<T = unknown>(path: string, body?: unknown): Promise<T> {
    const url = this.buildUrl(path);
    return this.request<T>("DELETE", url, body);
  }

  async postFormData<T = unknown>(path: string, formData: FormData): Promise<T> {
    const url = this.buildUrl(path);
    return this.requestFormData<T>(url, formData);
  }

  async options<T = unknown>(path: string): Promise<T> {
    const url = this.buildUrl(path);
    return this.request<T>("OPTIONS", url);
  }

  /** Absolute URL of an API path on the configured base, for links handed to the caller. */
  urlFor(path: string): string {
    return this.buildUrl(path);
  }

  private buildUrl(path: string, params?: Record<string, string>): string {
    const url = new URL(`${this.baseUrl}${path}`);
    if (params) {
      for (const [key, value] of Object.entries(params)) {
        if (value !== undefined && value !== "") {
          url.searchParams.set(key, value);
        }
      }
    }
    return url.toString();
  }

  private async request<T>(
    method: string,
    url: string,
    body?: unknown,
    options?: RequestOptions,
  ): Promise<T> {
    return this.executeWithRetry<T>(
      url,
      method,
      (signal) =>
        fetch(url, {
          method,
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
            Accept: "application/json",
            "Content-Type": "application/json",
          },
          body: body !== undefined ? JSON.stringify(body) : undefined,
          signal,
        }),
      options?.retry === false ? 0 : this.maxRetries,
    );
  }

  private async requestFormData<T>(url: string, formData: FormData): Promise<T> {
    return this.executeWithRetry<T>(url, "POST", (signal) =>
      fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          Accept: "application/json",
        },
        body: formData,
        signal,
      }),
    );
  }

  private async executeWithRetry<T>(
    url: string,
    method: string,
    doFetch: (signal: AbortSignal) => Promise<Response>,
    maxRetries: number = this.maxRetries,
  ): Promise<T> {
    let lastError: Error | null = null;
    const mayReplay = REPLAYABLE_METHODS.has(method);

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      if (attempt > 0) {
        const delay = RETRY_DELAYS[attempt - 1] ?? RETRY_DELAYS[RETRY_DELAYS.length - 1]!;
        this.log.debug({ attempt, delay, url }, "Retrying request");
        await sleep(delay);
      }

      const startTime = Date.now();

      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), this.timeout);

        const response = await doFetch(controller.signal);

        clearTimeout(timeoutId);

        const elapsed = Date.now() - startTime;
        this.log.debug({ url, status: response.status, elapsed }, "API response");

        if (response.status === 429) {
          if (attempt >= maxRetries) throw new ApiError("API rate limit exceeded", 429);
          const retryAfter = response.headers.get("Retry-After");
          const waitMs = retryAfter ? parseInt(retryAfter, 10) * 1000 : RETRY_DELAYS[attempt]!;
          this.log.warn({ waitMs }, "Rate limited, backing off");
          await sleep(waitMs);
          continue;
        }

        if (!response.ok) {
          const responseBody = await response.text().catch(() => "");
          const parsed = tryParseJson(responseBody);

          if (mayReplay && RETRYABLE_STATUSES.has(response.status) && attempt < maxRetries) {
            lastError = new ApiError(
              `API returned ${response.status}: ${responseBody.slice(0, 200)}`,
              response.status,
              parsed,
            );
            continue;
          }

          throw new ApiError(
            formatApiError(response.status, parsed, responseBody),
            response.status,
            parsed,
          );
        }

        const json = (await response.json()) as Record<string, unknown>;
        return unwrapApiResponse<T>(json);
      } catch (error) {
        if (error instanceof ApiError) throw error;

        if (error instanceof DOMException && error.name === "AbortError") {
          lastError = new Error(`Request timed out after ${this.timeout}ms: ${url}`);
          if (mayReplay && attempt < maxRetries) continue;
          break;
        }

        lastError = error instanceof Error ? error : new Error(String(error));
        if (mayReplay && attempt < maxRetries) continue;
        break;
      }
    }

    throw lastError ?? new Error("Request failed after retries");
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function tryParseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * Flatten Kadam's validation payloads into one human/agent-readable line.
 * Handles the shapes the API actually emits:
 * - string                         -> the string
 * - array (of strings/{message})   -> "a; b"
 * - field map {field: [msgs]|str}  -> "field: a, b; field2: c" (bare string vals
 *   are emitted as-is, so e.g. {exception:"..."} keeps the BearerValidator signal).
 *   Array items that are objects are flattened too: {limitException:"..."} must
 *   not collapse to "[object Object]" via Array.join.
 * Returns undefined when there is nothing meaningful to show.
 */
function flattenFieldErrors(value: unknown): string | undefined {
  if (value == null) return undefined;

  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length ? trimmed : undefined;
  }

  if (Array.isArray(value)) {
    const parts = value
      .map((e) => {
        if (typeof e === "string") return e;
        if (e && typeof e === "object" && "message" in e)
          return String((e as { message: unknown }).message);
        return JSON.stringify(e);
      })
      .filter((s) => s && s.length);
    return parts.length ? parts.join("; ") : undefined;
  }

  if (typeof value === "object") {
    const parts: string[] = [];
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (Array.isArray(val)) {
        const rendered = val
          .map((item) => flattenFieldErrors(item))
          .filter((item): item is string => Boolean(item));
        if (rendered.length) parts.push(`${key}: ${rendered.join(", ")}`);
      } else if (typeof val === "string") parts.push(val);
      else parts.push(`${key}: ${JSON.stringify(val)}`);
    }
    return parts.length ? parts.join("; ") : undefined;
  }

  return undefined;
}

function unwrapApiResponse<T>(json: Record<string, unknown>): T {
  if ("success" in json && json.success === false) {
    const message = flattenFieldErrors(json.msg) ?? "API request failed";
    throw new ApiError(message, (json.code as number) ?? 0);
  }
  if ("data" in json) return json.data as T;
  return json as T;
}

function formatApiError(status: number, parsed: unknown, raw: string): string {
  if (status === 401 || status === 403) {
    return "API key is invalid or expired. Check your KADAM_ADV_API_KEY or KADAM_PUB_API_KEY.";
  }

  if (parsed && typeof parsed === "object") {
    const obj = parsed as Record<string, unknown>;

    // Kadam validation envelope: {success:false, code, msg:{<field>:[...]}|"..."}.
    const fromMsg = flattenFieldErrors(obj.msg);
    if (fromMsg) return fromMsg;

    // Some endpoints nest field errors under `errors` (object map or array).
    const fromErrors = flattenFieldErrors(obj.errors);
    if (fromErrors) return fromErrors;

    // Single-message shapes, including a JSON-encoded errors blob inside `message`.
    if (typeof obj.message === "string") {
      const decoded = tryParseJson(obj.message);
      const fromDecoded =
        decoded && typeof decoded === "object" ? flattenFieldErrors(decoded) : undefined;
      return fromDecoded ?? obj.message;
    }
    if (obj.message != null) return String(obj.message);
    if (obj.error != null) return String(obj.error);
  }

  return `API error ${status}: ${raw.slice(0, 300)}`;
}
