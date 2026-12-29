"use client";

import createClient, { type Middleware } from "openapi-fetch";

import { libText } from "@/i18n/messages/lib";
import type { components, paths } from "@/lib/api/schema";
import { getApiUrl } from "@/lib/api/config";
import { byMessage, byReason, byStatus, unknownError, type DescribedError } from "@/lib/errors";
import { textOf, tr } from "@/lib/i18n";
import { getExpiredSession, handleUnauthenticated, sessionToken } from "@/lib/session";

/**
 * The one boundary to the BoMesh API (`/api/v1`, backend/docs_design/openapi.yaml).
 *
 * `schema.d.ts` is generated from the contract (`bun run api:types`), so a call
 * to a path, parameter or field the contract does not define fails to compile.
 * Every request carries only `Authorization: Bearer …` (auth_contract.md
 * "Client session boundary"); a 401 for the current token expires the session,
 * and while it is expired requests are answered locally instead of being sent.
 */
export type Schemas = components["schemas"];
export type Schema<K extends keyof Schemas> = Schemas[K];

/** google.rpc.Status as the API returns it (`{ error: Status }`). */
export class ApiError extends Error {
  readonly status: number;
  /** Canonical code name, e.g. `NOT_FOUND`, `FAILED_PRECONDITION`. */
  readonly code: string;
  /** ErrorInfo reason, e.g. `INVALID_CREDENTIALS`, when the API gave one. */
  readonly reason?: string;
  readonly metadata: Record<string, string>;
  readonly fieldViolations: { field: string; description: string }[];

  constructor(
    message: string,
    status: number,
    code: string,
    reason?: string,
    metadata: Record<string, string> = {},
    fieldViolations: { field: string; description: string }[] = [],
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.reason = reason;
    this.metadata = metadata;
    this.fieldViolations = fieldViolations;
  }

  /** A resource the caller cannot read answers exactly like an absent one. */
  get isNotFound() {
    return this.status === 404 || this.status === 403;
  }
}

/** The network or the API address failed before any status came back. */
export class ApiUnreachableError extends Error {
  constructor() {
    super(textOf(libText).api.unreachable);
    this.name = "ApiUnreachableError";
  }
}

interface StatusDetail {
  "@type"?: string;
  reason?: string;
  metadata?: Record<string, string>;
  fieldViolations?: { field: string; description: string }[];
}

export function toApiError(status: number, payload: unknown): ApiError {
  const body = (payload ?? {}) as { error?: { message?: string; status?: string; details?: StatusDetail[] } };
  const error = body.error ?? {};
  const details = error.details ?? [];
  const info = details.find((d) => d["@type"]?.endsWith("google.rpc.ErrorInfo"));
  const badRequest = details.find((d) => d["@type"]?.endsWith("google.rpc.BadRequest"));
  return new ApiError(
    error.message || textOf(libText).api.requestFailed(status),
    status,
    error.status || "UNKNOWN",
    info?.reason,
    info?.metadata ?? {},
    badRequest?.fieldViolations ?? [],
  );
}

/** google.rpc.Code numbers by name (an Operation's `error`, a stream's `response.failed`). */
const CODE_NAMES = ["OK", "CANCELLED", "UNKNOWN", "INVALID_ARGUMENT", "DEADLINE_EXCEEDED", "NOT_FOUND", "ALREADY_EXISTS", "PERMISSION_DENIED", "RESOURCE_EXHAUSTED", "FAILED_PRECONDITION", "ABORTED", "OUT_OF_RANGE", "UNIMPLEMENTED", "INTERNAL", "UNAVAILABLE", "DATA_LOSS", "UNAUTHENTICATED"];
const HTTP_BY_CODE: Record<string, number> = { INVALID_ARGUMENT: 400, FAILED_PRECONDITION: 400, OUT_OF_RANGE: 400, UNAUTHENTICATED: 401, PERMISSION_DENIED: 403, NOT_FOUND: 404, ALREADY_EXISTS: 409, ABORTED: 409, RESOURCE_EXHAUSTED: 429, UNAVAILABLE: 503, DEADLINE_EXCEEDED: 504 };

/** A google.rpc.Status carried inside a response (an Operation's `error`) as the ApiError a request would have thrown. */
export function statusError(status: { code?: number; message?: string; details?: unknown[] }): ApiError {
  const code = CODE_NAMES[status.code ?? 2] ?? "UNKNOWN";
  return toApiError(HTTP_BY_CODE[code] ?? 500, { error: { message: status.message, status: code, details: status.details } });
}

/** A field violation's description in Vietnamese when the dictionary has it, else a plain "check this field". */
export function fieldMessage(description: string): string {
  return tr(description) ?? textOf(libText).api.invalidValue;
}

/** Methods that need no token (`security: []`, or optional) keep working while the session is expired: they are how a
 *  person signs in again, and how a link is opened by anyone. */
const PUBLIC_METHODS: Record<string, true> = {
  "POST /api/v1/sessions": true,
  "POST /api/v1/users": true,
  "POST /api/v1/users:resetPassword": true,
  "POST /api/v1/users:sendPasswordReset": true,
  "POST /api/v1/shares:resolve": true,
  "POST /api/v1/shares:read": true,
  "POST /api/v1/shares:readFile": true,
};

/** google.rpc.Status for requests made while the session is expired (never sent). */
const expired = () => ({ error: { code: 401, status: "UNAUTHENTICATED", message: textOf(libText).errors.status.UNAUTHENTICATED } });

const auth: Middleware = {
  onRequest({ request, schemaPath }) {
    // Sign-in reads the new user with the new token before storing the session (modules/auth/api.ts).
    if (request.headers.has("Authorization")) return request;
    const token = sessionToken();
    if (token) {
      request.headers.set("Authorization", `Bearer ${token}`);
      return request;
    }
    // Expired: nothing goes out until the person signs in again, so no 401 storm and nothing for retries to repeat.
    if (getExpiredSession() && !PUBLIC_METHODS[`${request.method} ${schemaPath}`]) {
      return new Response(JSON.stringify(expired()), { status: 401, headers: { "Content-Type": "application/json" } });
    }
    return request;
  },
  onResponse({ request, response }) {
    if (response.status === 401) handleUnauthenticated(request.headers.get("Authorization"));
    return response;
  },
};

function baseUrl() {
  return getApiUrl() ?? "";
}

/** Typed client: `api.GET("/api/v1/workspaces/{workspace}/items", { params: … })`. */
export const api = createClient<paths>({
  // `NEXT_PUBLIC_*` values are inlined at build time, so the origin is fixed per build.
  baseUrl: baseUrl(),
  // Pass the Request through untouched: re-wrapping it would turn the body into a stream upload.
  fetch: (request: Request) =>
    fetch(request).catch((cause: unknown) => {
      if (cause instanceof DOMException && cause.name === "AbortError") throw cause;
      throw new ApiUnreachableError();
    }),
  querySerializer: { array: { style: "form", explode: true } },
});
api.use(auth);

/**
 * Unwraps an openapi-fetch result: returns `data` or throws `ApiError`.
 *
 * `const workspace = await call(api.GET("/api/v1/workspaces/{workspace}", …));`
 */
export async function call<T>(
  pending: Promise<{ data?: T; error?: unknown; response: Response }>,
): Promise<T> {
  const { data, error, response } = await pending;
  if (!response.ok) throw toApiError(response.status, error);
  return data as T;
}

/**
 * Raw authorized fetch for what openapi-fetch cannot model: Server-Sent Events
 * (`:converse`), media uploads (`/upload/api/v1/…`) and `alt=media` downloads.
 * Throws `ApiError` for non-2xx responses.
 */
export async function rawFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const token = sessionToken();
  if (!token && getExpiredSession()) throw toApiError(401, expired());
  const headers = new Headers(init.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  let response: Response;
  try {
    response = await fetch(`${baseUrl()}${path}`, { ...init, headers, cache: "no-store" });
  } catch (cause) {
    if (cause instanceof DOMException && cause.name === "AbortError") throw cause;
    throw new ApiUnreachableError();
  }
  if (response.status === 401) handleUnauthenticated(headers.get("Authorization"));
  if (!response.ok) {
    throw toApiError(response.status, await response.json().catch(() => null));
  }
  return response;
}

/** Absolute URL for links the browser opens itself (e.g. `?alt=media`). */
export function apiUrl(path: string): string {
  return `${baseUrl()}${path}`;
}

/** Statuses whose server message may say exactly what to fix: shown when the dictionary has it in Vietnamese. */
const SPECIFIC = new Set(["INVALID_ARGUMENT", "ALREADY_EXISTS", "FAILED_PRECONDITION"]);
/** Statuses that blame what the person entered: a page that failed to load had no input, so it reads as unknown. */
const INPUT = new Set(["INVALID_ARGUMENT", "OUT_OF_RANGE"]);

/**
 * What a failure says to the person and what to offer (`lib/errors.ts`): by its reason, else — for a client mistake —
 * the catalog's sentence for the server's message (both languages) or a Vietnamese sentence the dictionary has for it,
 * else its status family. Never the raw server message.
 * `load`: the failure of a read nobody typed anything for (an error state), never "check what you entered".
 */
export function describeError(error: unknown, { load = false }: { load?: boolean } = {}): DescribedError {
  if (error instanceof ApiUnreachableError) return byStatus("UNAVAILABLE")!;
  if (error instanceof ApiError) {
    const known = error.reason ? byReason(error.reason) : undefined;
    if (known) return known;
    const said = SPECIFIC.has(error.code) && !load ? byMessage(error.message) : undefined;
    if (said) return said;
    const translated = SPECIFIC.has(error.code) && !load ? tr(error.message) : null;
    if (translated) return { message: translated, action: "none" };
    if (process.env.NODE_ENV !== "production") console.warn("[errors] not in the catalog:", error.code, error.reason ?? "(no reason)", error.message);
    if (load && INPUT.has(error.code)) return unknownError();
    return byStatus(error.code) ?? (error.status >= 500 ? unknownError() : { ...unknownError(), action: "none" });
  }
  // Errors the app throws itself carry a message written for the person (interface language, or English the dictionary knows).
  if (error instanceof Error && error.message) return { message: tr(error.message) ?? error.message, action: "retry" };
  return unknownError();
}

/** Plain-language message for any thrown value, for error states and toasts. */
export function errorMessage(error: unknown): string {
  return describeError(error).message;
}

/**
 * Reads every page of an AIP-158 list. `fetchPage(pageToken)` returns the
 * response; `pick` selects the repeated field.
 */
export async function listAll<R extends { nextPageToken?: string }, T>(
  fetchPage: (pageToken: string | undefined) => Promise<R>,
  pick: (response: R) => T[] | undefined,
  limit = 1000,
): Promise<T[]> {
  const out: T[] = [];
  let token: string | undefined;
  do {
    const page = await fetchPage(token);
    out.push(...(pick(page) ?? []));
    token = page.nextPageToken || undefined;
  } while (token && out.length < limit);
  return out;
}

/** Last segment of a resource name: `workspaces/w/items/abc` → `abc`. */
export function resourceId(name: string | undefined | null): string {
  if (!name) return "";
  const i = name.lastIndexOf("/");
  return i < 0 ? name : name.slice(i + 1);
}

/** A fresh AIP-155 `requestId` for idempotent writes. */
export function requestId(): string {
  return crypto.randomUUID();
}
