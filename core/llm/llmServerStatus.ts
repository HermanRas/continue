import { fetchwithRequestOptions } from "@continuedev/fetch";

import { ILLM } from "../index.js";

/** One llama.cpp server slot, as reported by its /slots endpoint. */
export interface LlmServerSlot {
  id: number;
  idTask?: number;
  nCtx: number;
  isProcessing: boolean;
  /** Tokens generated so far for the current request */
  nDecoded: number;
  /** Prompt tokens of the current request (grows while the prompt is read) */
  nPromptTokens: number;
  nPromptTokensProcessed: number;
  nPromptTokensCache: number;
}

export type LlmServerStatus =
  /** No apiBase, or the server has no /slots endpoint (not llama.cpp, or --no-slots) */
  | { state: "unsupported"; serverUrl?: string }
  /** Server unreachable (down, or switching models) */
  | { state: "unreachable"; serverUrl: string; error: string }
  /** /health answers but /slots doesn't: the inference loop is busy */
  | { state: "busy"; serverUrl: string }
  | { state: "ok"; serverUrl: string; slots: LlmServerSlot[] };

/** Server root from an OpenAI-style apiBase: strips a trailing /v1 and slashes */
export function getServerRoot(apiBase: string): string {
  return apiBase.replace(/\/+$/, "").replace(/\/v1$/, "");
}

export function parseSlots(json: unknown): LlmServerSlot[] {
  if (!Array.isArray(json)) {
    throw new Error("Unexpected /slots response");
  }
  return json.map((s: any) => {
    const nextToken = Array.isArray(s.next_token)
      ? s.next_token[0]
      : s.next_token;
    return {
      id: Number(s.id),
      idTask: typeof s.id_task === "number" ? s.id_task : undefined,
      nCtx: Number(s.n_ctx) || 1,
      isProcessing: !!s.is_processing,
      nDecoded: Number(nextToken?.n_decoded) || 0,
      nPromptTokens: Number(s.n_prompt_tokens) || 0,
      nPromptTokensProcessed: Number(s.n_prompt_tokens_processed) || 0,
      nPromptTokensCache: Number(s.n_prompt_tokens_cache) || 0,
    };
  });
}

/**
 * Poll the llama.cpp server behind a model for its slot state (context use and
 * progress of the current request). Never throws.
 */
export async function getLlmServerStatus(
  llm: Pick<ILLM, "apiBase" | "apiKey" | "requestOptions"> | undefined,
): Promise<LlmServerStatus> {
  if (!llm?.apiBase) {
    return { state: "unsupported" };
  }
  const serverUrl = getServerRoot(llm.apiBase);
  const headers: Record<string, string> = {};
  if (llm.apiKey) {
    headers.Authorization = `Bearer ${llm.apiKey}`;
  }
  const get = (path: string, timeoutMs: number) =>
    fetchwithRequestOptions(
      new URL(serverUrl + path),
      { headers, signal: AbortSignal.timeout(timeoutMs) },
      llm.requestOptions,
    );

  try {
    const resp = await get("/slots", 8000);
    if (resp.status === 404 || resp.status === 501) {
      return { state: "unsupported", serverUrl };
    }
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    return { state: "ok", serverUrl, slots: parseSlots(await resp.json()) };
  } catch (e) {
    // /health is answered by the HTTP thread directly, so it stays fast while
    // /slots waits for a busy inference loop (long prefill, several slots)
    try {
      const health = await get("/health", 2000);
      if (health.ok) {
        return { state: "busy", serverUrl };
      }
    } catch {
      // fall through
    }
    return {
      state: "unreachable",
      serverUrl,
      error: e instanceof Error ? e.message : String(e),
    };
  }
}
