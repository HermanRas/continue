import {
  getLlmServerStatus,
  getServerRoot,
  parseSlots,
} from "./llmServerStatus";

describe("getServerRoot", () => {
  test("strips /v1 and trailing slashes", () => {
    expect(getServerRoot("http://host:8080/v1")).toBe("http://host:8080");
    expect(getServerRoot("http://host:8080/v1/")).toBe("http://host:8080");
    expect(getServerRoot("http://host:8080/")).toBe("http://host:8080");
    expect(getServerRoot("http://host:8080/proxy/v1")).toBe(
      "http://host:8080/proxy",
    );
  });
});

describe("parseSlots", () => {
  test("maps llama.cpp slot fields", () => {
    const slots = parseSlots([
      {
        id: 0,
        id_task: 42,
        n_ctx: 32768,
        is_processing: true,
        n_prompt_tokens: 1000,
        n_prompt_tokens_processed: 200,
        n_prompt_tokens_cache: 800,
        next_token: [{ n_decoded: 15 }],
      },
      { id: 1, n_ctx: 0, is_processing: false },
    ]);
    expect(slots).toEqual([
      {
        id: 0,
        idTask: 42,
        nCtx: 32768,
        isProcessing: true,
        nDecoded: 15,
        nPromptTokens: 1000,
        nPromptTokensProcessed: 200,
        nPromptTokensCache: 800,
      },
      {
        id: 1,
        idTask: undefined,
        nCtx: 1,
        isProcessing: false,
        nDecoded: 0,
        nPromptTokens: 0,
        nPromptTokensProcessed: 0,
        nPromptTokensCache: 0,
      },
    ]);
  });

  test("rejects a non-array response", () => {
    expect(() => parseSlots({ error: "nope" })).toThrow();
  });
});

describe("getLlmServerStatus", () => {
  test("is unsupported without an apiBase", async () => {
    expect(await getLlmServerStatus({})).toEqual({ state: "unsupported" });
    expect(await getLlmServerStatus(undefined)).toEqual({
      state: "unsupported",
    });
  });

  test("is unreachable when nothing listens", async () => {
    const status = await getLlmServerStatus({
      apiBase: "http://127.0.0.1:9/v1",
    });
    expect(status.state).toBe("unreachable");
  });
});
