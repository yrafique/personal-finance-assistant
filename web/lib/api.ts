// One door to the backend.

import type { CategorizeResult, Loan, LoanInput, Transaction, TransactionPatch } from "./types";

export type ApiErrorKind = "not-ready" | "unavailable" | "offline" | "not-found" | "error";

export class ApiError extends Error {
  readonly status: number;
  readonly kind: ApiErrorKind;
  readonly detail: string | null;

  constructor(status: number, detail: string | null) {
    super(detail ?? `Request failed (${status})`);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
    this.kind =
      status === 501
        ? "not-ready"
        : status === 503
          ? "unavailable"
          : status === 404
            ? "not-found"
            : status === 0 || status === 502 || status === 504 || status === 500
              ? "offline"
              : "error";
  }
}

export async function apiFetch(path: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(path, { ...init, headers: { Accept: "application/json", ...init?.headers } });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new ApiError(0, null);
  }
}

async function readDetail(res: Response): Promise<string | null> {
  try {
    const text = await res.text();
    if (!text) return null;
    try {
      const body = JSON.parse(text) as { detail?: unknown; message?: unknown; error?: unknown };
      const d = body.detail ?? body.message ?? body.error;
      return typeof d === "string" ? d : null;
    } catch {
      // Proxy error pages are HTML; never show them.
      return text.length < 200 && !text.trimStart().startsWith("<") ? text : null;
    }
  } catch {
    return null;
  }
}

export async function ensureOk(res: Response): Promise<Response> {
  if (res.ok) return res;
  throw new ApiError(res.status, await readDetail(res));
}

export async function getJSON<T>(path: string): Promise<T> {
  const res = await ensureOk(await apiFetch(path));
  return (await res.json()) as T;
}

export async function sendJSON<T>(method: string, path: string, body: unknown): Promise<T> {
  const res = await ensureOk(
    await apiFetch(path, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
  return (await res.json()) as T;
}

export function patchTransaction(id: string | number, patch: TransactionPatch) {
  return sendJSON<Transaction>("PATCH", `/api/transactions/${encodeURIComponent(String(id))}`, patch);
}

export function runCategorizer(limit?: number) {
  return sendJSON<CategorizeResult>("POST", "/api/categorize/run", limit ? { limit } : {});
}

export const addLoan = (loan: LoanInput) => sendJSON<Loan>("POST", "/api/loans", loan);
export const removeLoan = (id: string) => sendJSON<{ ok: boolean }>("DELETE", `/api/loans/${encodeURIComponent(id)}`, {});

/** Builds "/api/x?a=1&b=2", dropping empty values. */
export function withQuery(path: string, params: Record<string, string | number | null | undefined>): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === null || v === undefined || v === "") continue;
    qs.set(k, String(v));
  }
  const s = qs.toString();
  return s ? `${path}?${s}` : path;
}
