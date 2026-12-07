import { clearCredentials, getAuthHeader } from "../lib/auth";
import type { Comparison, EvaluationReport, Health, UploadResponse } from "../types";

async function handle<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      if (body?.message) message = body.message;
      else if (body?.detail) message = typeof body.detail === "string" ? body.detail : JSON.stringify(body.detail);
    } catch {
      /* keep default message */
    }
    if (res.status === 401) message = "Invalid username or password.";
    throw new Error(message);
  }
  return res.json() as Promise<T>;
}

/** Fetch wrapper that attaches the Basic auth header and handles expired credentials. */
async function apiFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  const auth = getAuthHeader();
  if (auth) headers.set("Authorization", auth);

  const res = await fetch(input, { ...init, headers });
  if (res.status === 401) {
    clearCredentials();
    window.dispatchEvent(new Event("auth:required"));
  }
  return res;
}

export async function getHealth(): Promise<Health> {
  return handle<Health>(await apiFetch("/api/health"));
}

/** Validate stored credentials; throws on 401. */
export async function verifyAuth(): Promise<{ username: string | null }> {
  return handle<{ username: string | null }>(await apiFetch("/api/auth/me"));
}

export async function uploadFile(file: File): Promise<{ document_id: string; filename: string }> {
  const form = new FormData();
  form.append("file", file);
  return handle<UploadResponse>(await apiFetch("/api/uploads", { method: "POST", body: form }));
}

export async function evaluate(documentId: string, coach: boolean, suggest = true): Promise<EvaluationReport> {
  return handle<EvaluationReport>(
    await apiFetch("/api/evaluations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ document_id: documentId, coach, suggest }),
    }),
  );
}

export async function compare(beforeId: string, afterId: string): Promise<Comparison> {
  return handle<Comparison>(
    await apiFetch("/api/evaluations/compare", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ before_id: beforeId, after_id: afterId }),
    }),
  );
}

export interface PaperChatTurn {
  role: "user" | "assistant";
  text: string;
}

export async function askAboutPaper(
  documentId: string,
  question: string,
  history: PaperChatTurn[],
  signal: AbortSignal,
): Promise<string> {
  const response = await handle<{ answer: string }>(
    await apiFetch(`/api/evaluations/${encodeURIComponent(documentId)}/questions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question, history }),
      signal,
    }),
  );
  return response.answer;
}
