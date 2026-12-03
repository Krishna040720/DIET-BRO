import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_GEMINI_RETRY_DELAYS_MS,
  executeWithRetryAndFallback,
  FRIENDLY_SCANNER_AUTH_MESSAGE,
  FRIENDLY_SCANNER_BUSY_MESSAGE,
  GeminiScanError,
  isRetryableGeminiError,
} from "../server/scanner.js";
import { getEffectiveGeminiConfig } from "../server/store.js";

const mockInteractionsCreate = vi.fn();

vi.mock("@google/genai", () => ({
  GoogleGenAI: class MockGoogleGenAI {
    interactions = {
      create: mockInteractionsCreate,
    };
  },
}));

function makeStatusError(status: number, message: string) {
  return Object.assign(new Error(message), { status, statusCode: status });
}

describe("Gemini Retry & Fallback Unit Logic", () => {
  it("identifies 503 and 429 error shapes cleanly without false positives", () => {
    expect(
      isRetryableGeminiError(
        new Error("503 model is currently experiencing high demand")
      )
    ).toBe(true);
    expect(isRetryableGeminiError({ status: 429 })).toBe(true);
    expect(
      isRetryableGeminiError({
        error: { code: 503, status: "UNAVAILABLE", message: "overloaded" },
      })
    ).toBe(true);
    expect(isRetryableGeminiError(makeStatusError(400, "Bad request"))).toBe(
      false
    );
    expect(isRetryableGeminiError(new SyntaxError("Unexpected JSON 503"))).toBe(
      false
    );
  });

  it("retries up to 3 times with 1s, 3s, 7s waits on 503 and recovers on primary", async () => {
    const waits: number[] = [];
    const modelsCalled: string[] = [];
    const silentLogger = { warn: vi.fn(), error: vi.fn() };

    let attempt = 0;
    const result = await executeWithRetryAndFallback({
      primaryModel: "custom-primary-model",
      fallbackModel: "custom-backup-model",
      sleep: async (ms) => {
        waits.push(ms);
      },
      logger: silentLogger,
      invokeModel: async (model) => {
        modelsCalled.push(model);
        attempt += 1;
        if (attempt <= 2) {
          throw new Error("503 model is currently experiencing high demand");
        }
        return "ok-on-3rd-try";
      },
    });

    expect(result).toBe("ok-on-3rd-try");
    expect(modelsCalled).toEqual([
      "custom-primary-model",
      "custom-primary-model",
      "custom-primary-model",
    ]);
    expect(waits).toEqual([1000, 3000]);
  });

  it("switches to GEMINI_FALLBACK_MODEL after 3 retries (1s, 3s, 7s) fail with 429", async () => {
    const waits: number[] = [];
    const modelsCalled: string[] = [];
    const silentLogger = { warn: vi.fn(), error: vi.fn() };

    const result = await executeWithRetryAndFallback({
      primaryModel: "primary-test-model",
      fallbackModel: "backup-test-model",
      sleep: async (ms) => {
        waits.push(ms);
      },
      logger: silentLogger,
      invokeModel: async (model) => {
        modelsCalled.push(model);
        if (model === "primary-test-model") {
          throw makeStatusError(429, "429 Too Many Requests");
        }
        return `served-by:${model}`;
      },
    });

    expect(result).toBe("served-by:backup-test-model");
    expect(waits).toEqual([...DEFAULT_GEMINI_RETRY_DELAYS_MS]);
    expect(waits).toEqual([1000, 3000, 7000]);
    expect(modelsCalled).toEqual([
      "primary-test-model",
      "primary-test-model",
      "primary-test-model",
      "primary-test-model",
      "backup-test-model",
    ]);
  });

  it("logs real error only on server console and throws friendly busy message when everything fails", async () => {
    const waits: number[] = [];
    const logger = { warn: vi.fn(), error: vi.fn() };

    await expect(
      executeWithRetryAndFallback({
        primaryModel: "primary-test-model",
        fallbackModel: "backup-test-model",
        sleep: async (ms) => {
          waits.push(ms);
        },
        logger,
        invokeModel: async (model) => {
          throw makeStatusError(
            503,
            `503 model is currently experiencing high demand (${model} shard-99)`
          );
        },
      })
    ).rejects.toSatisfy((err: unknown) => {
      expect(err).toBeInstanceOf(GeminiScanError);
      const scanErr = err as GeminiScanError;
      expect(scanErr.statusCode).toBe(503);
      expect(scanErr.publicMessage).toBe(FRIENDLY_SCANNER_BUSY_MESSAGE);
      expect(scanErr.publicMessage).not.toContain("shard-99");
      expect(scanErr.publicMessage).not.toContain("high demand");
      return true;
    });

    expect(waits).toEqual([1000, 3000, 7000]);
    expect(logger.error).toHaveBeenCalled();
    const loggedErr = logger.error.mock.calls[0]?.[1] as Error;
    expect(loggedErr).toBeInstanceOf(Error);
    expect(loggedErr.message).toContain("shard-99");
  });

  it("fails fast without waiting or switching models on 401/403 auth errors", async () => {
    const waits: number[] = [];
    const modelsCalled: string[] = [];
    const logger = { warn: vi.fn(), error: vi.fn() };

    await expect(
      executeWithRetryAndFallback({
        primaryModel: "primary-test-model",
        fallbackModel: "backup-test-model",
        sleep: async (ms) => {
          waits.push(ms);
        },
        logger,
        invokeModel: async (model) => {
          modelsCalled.push(model);
          throw makeStatusError(401, "API key not valid: raw-key-details");
        },
      })
    ).rejects.toSatisfy((err: unknown) => {
      const scanErr = err as GeminiScanError;
      expect(scanErr.statusCode).toBe(400);
      expect(scanErr.publicMessage).toBe(FRIENDLY_SCANNER_AUTH_MESSAGE);
      expect(scanErr.publicMessage).not.toContain("raw-key-details");
      return true;
    });

    expect(waits).toEqual([]);
    expect(modelsCalled).toEqual(["primary-test-model"]);
    expect(logger.error).toHaveBeenCalled();
  });

  it("reads GEMINI_MODEL and GEMINI_FALLBACK_MODEL from environment rather than hard-coding", async () => {
    const prevPrimary = process.env.GEMINI_MODEL;
    const prevFallback = process.env.GEMINI_FALLBACK_MODEL;
    const prevKey = process.env.GEMINI_API_KEY;
    try {
      process.env.GEMINI_MODEL = "env-custom-primary";
      process.env.GEMINI_FALLBACK_MODEL = "env-custom-backup";
      process.env.GEMINI_API_KEY = "test-env-key";

      const cfg = await getEffectiveGeminiConfig();
      expect(cfg.model).toBe("env-custom-primary");
      expect(cfg.fallbackModel).toBe("env-custom-backup");
    } finally {
      if (prevPrimary === undefined) delete process.env.GEMINI_MODEL;
      else process.env.GEMINI_MODEL = prevPrimary;
      if (prevFallback === undefined) delete process.env.GEMINI_FALLBACK_MODEL;
      else process.env.GEMINI_FALLBACK_MODEL = prevFallback;
      if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevKey;
    }
  });
});

describe("Scan Endpoint Retry, Fallback & Sanitized Error Integration", () => {
  let tempDir = "";
  let serverUrl = "";
  let closeServer: (() => Promise<void>) | null = null;
  const savedEnv: Record<string, string | undefined> = {};

  beforeAll(async () => {
    for (const key of [
      "MACROSCAN_DATA_DIR",
      "NODE_ENV",
      "GEMINI_API_KEY",
      "GEMINI_MODEL",
      "GEMINI_FALLBACK_MODEL",
    ]) {
      savedEnv[key] = process.env[key];
    }

    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "dietbro-retry-test-"));
    process.env.MACROSCAN_DATA_DIR = tempDir;
    process.env.NODE_ENV = "test";
    process.env.GEMINI_API_KEY = "test-only-server-key";
    process.env.GEMINI_MODEL = "env-primary-vision";
    process.env.GEMINI_FALLBACK_MODEL = "env-backup-vision";

    const { app } = await import("../server/index.js");
    await new Promise<void>((resolve) => {
      const server = app.listen(0, () => {
        const addr = server.address();
        const port = typeof addr === "object" && addr ? addr.port : 0;
        serverUrl = `http://127.0.0.1:${port}`;
        closeServer = () =>
          new Promise<void>((res) => server.close(() => res()));
        resolve();
      });
    });
  });

  afterEach(() => {
    mockInteractionsCreate.mockReset();
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    if (closeServer) await closeServer();
    if (tempDir) await fs.rm(tempDir, { recursive: true, force: true });
    for (const [key, val] of Object.entries(savedEnv)) {
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
    }
  });

  it("retries 3 times on 503, falls back to GEMINI_FALLBACK_MODEL, and returns 200 when backup succeeds", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fakePhotoResponse = {
      dish_title: "Boiled Eggs",
      overall_confidence: "high",
      accuracy_tip: "Adjusted cleanly.",
      items: [
        {
          name: "Boiled Whole Egg",
          cooking_state: "cooked",
          estimated_grams: 100,
          min_grams: 95,
          max_grams: 105,
          oil_level: "none",
          portion_cue: "2 large eggs",
          confidence: "high",
          per_100g_calories: 155,
          per_100g_protein_g: 12.6,
          per_100g_carbs_g: 1.1,
          per_100g_fat_g: 10.6,
          per_100g_fiber_g: 0,
          reasoning: "Standard whole boiled egg macros.",
        },
      ],
    };

    mockInteractionsCreate.mockImplementation(
      async (params: { model: string }, opts?: { maxRetries?: number }) => {
        expect(opts?.maxRetries).toBe(0);
        if (params.model === "env-primary-vision") {
          throw makeStatusError(
            503,
            "503 model is currently experiencing high demand"
          );
        }
        return { output_text: JSON.stringify(fakePhotoResponse) };
      }
    );

    const res = await fetch(`${serverUrl}/api/scan`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: "photo",
        imageBase64: "A".repeat(40),
        mimeType: "image/jpeg",
      }),
    });

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.dishTitle).toBe("Boiled Eggs");
    expect(mockInteractionsCreate).toHaveBeenCalledTimes(5);
    expect(
      mockInteractionsCreate.mock.calls.map((c) => c[0].model)
    ).toEqual([
      "env-primary-vision",
      "env-primary-vision",
      "env-primary-vision",
      "env-primary-vision",
      "env-backup-vision",
    ]);
    expect(warnSpy).toHaveBeenCalled();
  }, 20000);

  it("hides real upstream 503 error from client response and logs it only on server console when all models fail", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    mockInteractionsCreate.mockRejectedValue(
      makeStatusError(
        503,
        "503 model is currently experiencing high demand [upstream-internal-trace]"
      )
    );

    const res = await fetch(`${serverUrl}/api/scan`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: "photo",
        imageBase64: "B".repeat(40),
        mimeType: "image/jpeg",
      }),
    });

    expect(res.status).toBe(503);
    const json = await res.json();
    expect(json.error).toBe(FRIENDLY_SCANNER_BUSY_MESSAGE);
    expect(JSON.stringify(json)).not.toContain("upstream-internal-trace");
    expect(JSON.stringify(json)).not.toContain("high demand");
    expect(errSpy).toHaveBeenCalled();
    const loggedServerErr = errSpy.mock.calls[0]?.[1] as Error;
    expect(loggedServerErr).toBeInstanceOf(Error);
    expect(loggedServerErr.message).toContain("upstream-internal-trace");
  }, 20000);
});
