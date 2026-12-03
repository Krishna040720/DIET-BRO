import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_PROFILE } from "../src/shared/nutritionEngine.js";

describe("Backend API Integration", () => {
  let tempDir = "";
  let serverUrl = "";
  let closeServer: (() => Promise<void>) | null = null;

  beforeAll(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "macroscan-test-"));
    process.env.MACROSCAN_DATA_DIR = tempDir;
    process.env.NODE_ENV = "test";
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

  afterAll(async () => {
    if (closeServer) await closeServer();
    if (tempDir) await fs.rm(tempDir, { recursive: true, force: true });
  });

  it("reads state, updates profile & water, logs/deletes food, and enforces key check on AI endpoints", async () => {
    const healthRes = await fetch(`${serverUrl}/api/health`);
    expect(healthRes.status).toBe(200);
    const health = await healthRes.json();
    expect(health.ok).toBe(true);

    const profRes = await fetch(`${serverUrl}/api/profile`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...DEFAULT_PROFILE,
        age: 27,
        heightCm: 180,
        weightKg: 76,
      }),
    });
    expect(profRes.status).toBe(200);
    const profState = await profRes.json();
    expect(profState.profile.heightCm).toBe(180);

    const waterRes = await fetch(`${serverUrl}/api/water`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ date: "2026-12-03", ml: 750 }),
    });
    expect(waterRes.status).toBe(200);
    const waterState = await waterRes.json();
    expect(waterState.waterByDate["2026-12-03"]).toBe(750);

    const logRes = await fetch(`${serverUrl}/api/logs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify([
        {
          id: "test-log-1",
          date: "2026-12-03",
          meal: "lunch",
          name: "Whole Wheat Roti",
          grams: 70,
          calories: 208,
          proteinG: 6.9,
          carbsG: 40,
          fatG: 2.3,
          fiberG: 6.4,
          per100g: {
            calories: 297,
            proteinG: 9.8,
            carbsG: 57.1,
            fatG: 3.3,
            fiberG: 9.2,
          },
          source: "verified_db",
          createdAt: new Date().toISOString(),
        },
      ]),
    });
    expect(logRes.status).toBe(200);
    const afterLog = await logRes.json();
    expect(afterLog.logs.length).toBe(1);

    const delRes = await fetch(`${serverUrl}/api/logs/test-log-1`, {
      method: "DELETE",
    });
    expect(delRes.status).toBe(200);
    const afterDel = await delRes.json();
    expect(afterDel.logs.length).toBe(0);

    // Without API key, AI meal text endpoint returns clear 400 guidance
    const textRes = await fetch(`${serverUrl}/api/scan/text`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ description: "2 rotis and dal" }),
    });
    expect(textRes.status).toBe(400);
  });
});
