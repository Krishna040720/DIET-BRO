import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { VERIFIED_FOOD_DATABASE } from "../src/shared/foodDatabase.js";
import { getDailyRda } from "../src/shared/icmrRda.js";
import {
  calculateTargets,
  DEFAULT_PROFILE,
  getTodayIsoDate,
  shiftIsoDate,
} from "../src/shared/nutritionEngine.js";
import { buildNutrientVerdict } from "../src/shared/verdictEngine.js";

describe("Phase 1: ICMR-NIN RDA, Micronutrients & Safety Rules", () => {
  it("looks up ICMR-NIN 2020/2024 RDA values accurately by age and sex", () => {
    const man = getDailyRda(28, "male", 70, 2000);
    expect(man.calciumMg).toBe(1000);
    expect(man.ironMg).toBe(19);
    expect(man.vitaminCMg).toBe(80);
    expect(man.vitaminB12Mcg).toBe(2.2);
    expect(man.sodiumMaxMg).toBe(2000);
    expect(man.fiberG).toBe(30);
    expect(man.sugarMaxG).toBe(25);

    const woman = getDailyRda(28, "female", 58, 2000);
    expect(woman.ironMg).toBe(29);
    expect(woman.vitaminCMg).toBe(65);

    const teenGirl = getDailyRda(16, "female", 54, 2000);
    expect(teenGirl.calciumMg).toBe(1050);
    expect(teenGirl.ironMg).toBe(14.2);
    expect(teenGirl.vitaminB12Mcg).toBe(2.5);

    const seniorWoman = getDailyRda(58, "female", 60, 1800);
    expect(seniorWoman.calciumMg).toBe(1200);
    expect(seniorWoman.ironMg).toBe(19);
  });

  it("keeps verified USDA/IFCT 2017 micronutrients and leaves unknowns strictly null", () => {
    const paneer = VERIFIED_FOOD_DATABASE.find((f) => f.id === "paneer-regular")!;
    expect(paneer.dataSource).toBe("IFCT 2017");
    expect(paneer.microsPer100g?.calciumMg).toBe(476);
    expect(paneer.microsPer100g?.ironMg).toBe(0.4);
    expect(paneer.microsPer100g?.sugarG).toBeNull();
    expect(paneer.microsPer100g?.sodiumMg).toBeNull();

    const egg = VERIFIED_FOOD_DATABASE.find((f) => f.id === "egg-whole-boiled")!;
    expect(egg.dataSource).toBe("USDA FoodData Central");
    expect(egg.microsPer100g?.vitaminB12Mcg).toBe(1.11);

    const composite = VERIFIED_FOOD_DATABASE.find(
      (f) => f.id === "dal-makhani"
    )!;
    expect(composite.microsPer100g?.calciumMg).toBeNull();
    expect(composite.microsPer100g?.vitaminCMg).toBeNull();
  });

  it("blocks weight-loss calorie deficits for users under 18 and enforces safety floors", () => {
    const teenCut = calculateTargets({
      ...DEFAULT_PROFILE,
      age: 16,
      weightKg: 65,
      heightCm: 170,
      goal: "lose_fast",
      mode: "everyday",
    });
    expect(teenCut.ageGuardTriggered).toBe(true);
    expect(teenCut.calories).toBeGreaterThanOrEqual(teenCut.tdee - 20);
    expect(teenCut.safetyNote).toMatch(/under age 18/i);

    const smallAdult = calculateTargets({
      ...DEFAULT_PROFILE,
      sex: "female",
      age: 30,
      weightKg: 42,
      heightCm: 150,
      activityLevel: "sedentary",
      goal: "lose_fast",
      mode: "everyday",
    });
    expect(smallAdult.calories).toBeGreaterThanOrEqual(1200);
  });

  it("computes training-day vs rest-day targets in Gym mode", () => {
    const trainTargets = calculateTargets({
      ...DEFAULT_PROFILE,
      mode: "gym",
      dayType: "training",
    });
    const restTargets = calculateTargets({
      ...DEFAULT_PROFILE,
      mode: "gym",
      dayType: "rest",
    });
    expect(trainTargets.trainingDayCalories).toBeGreaterThan(
      trainTargets.restDayCalories
    );
    expect(trainTargets.calories).toBe(trainTargets.trainingDayCalories);
    expect(restTargets.calories).toBe(restTargets.restDayCalories);
  });

  it("generates accurate % daily need verdicts and plain-language summaries", () => {
    const broccoli = VERIFIED_FOOD_DATABASE.find(
      (f) => f.id === "broccoli-steamed"
    )!;
    const chicken = VERIFIED_FOOD_DATABASE.find(
      (f) => f.id === "chicken-breast-cooked"
    )!;

    const verdict = buildNutrientVerdict({
      profile: DEFAULT_PROFILE,
      scope: "scan",
      title: "Chicken & Broccoli Plate",
      items: [
        {
          name: chicken.name,
          grams: 200,
          calories: 330,
          proteinG: 62,
          carbsG: 0,
          fatG: 7.2,
          fiberG: 0,
          microsPer100g: chicken.microsPer100g,
          isEstimated: true,
        },
        {
          name: broccoli.name,
          grams: 150,
          calories: 53,
          proteinG: 3.6,
          carbsG: 10.8,
          fatG: 0.6,
          fiberG: 5,
          microsPer100g: broccoli.microsPer100g,
          isEstimated: true,
        },
      ],
    });

    const proteinRow = verdict.nutrients.find((n) => n.key === "protein")!;
    const vitCRow = verdict.nutrients.find((n) => n.key === "vitaminC")!;
    expect(proteinRow.percentOfDaily).toBeGreaterThan(35);
    expect(vitCRow.percentOfDaily).toBeGreaterThan(100);
    expect(verdict.hasEstimatedData).toBe(true);
    expect(verdict.summary).toMatch(/covers/i);
    expect(verdict.medicalNotice).toMatch(/not medical advice/i);
  });
});

describe("Phase 1: Backend API Extensions", () => {
  let tempDir = "";
  let serverUrl = "";
  let closeServer: (() => Promise<void>) | null = null;

  beforeAll(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "dietbro-p1-"));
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

  it("supports /api/profile/preview, /api/foods, /api/verdict, favorites, recents, copy-yesterday, streaks, and /api/suggestions", async () => {
    // 0. Concurrent initial reads must never collide on store initialization
    const [r1, r2, r3] = await Promise.all([
      fetch(`${serverUrl}/api/state`),
      fetch(`${serverUrl}/api/recents`),
      fetch(`${serverUrl}/api/streaks`),
    ]);
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r3.status).toBe(200);

    // 1. Live onboarding preview (including under-18 check) without mutating saved state
    const previewRes = await fetch(`${serverUrl}/api/profile/preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...DEFAULT_PROFILE,
        age: 16,
        goal: "lose_fast",
        mode: "everyday",
      }),
    });
    expect(previewRes.status).toBe(200);
    const preview = await previewRes.json();
    expect(preview.ageGuardTriggered).toBe(true);
    expect(preview.rda.calciumMg).toBe(1050);
    expect(preview.medicalNotice).toMatch(/not medical advice/i);

    // 2. Foods query returns micronutrients & dataSource
    const foodsRes = await fetch(`${serverUrl}/api/foods?q=paneer`);
    expect(foodsRes.status).toBe(200);
    const foodsBody = await foodsRes.json();
    const paneer = foodsBody.foods.find(
      (f: { id: string }) => f.id === "paneer-regular"
    );
    expect(paneer.dataSource).toBe("IFCT 2017");
    expect(paneer.microsPer100g.calciumMg).toBe(476);

    // 3. Verdict for a single food
    const foodVerdictRes = await fetch(`${serverUrl}/api/verdict`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        scope: "food",
        foodId: "paneer-regular",
        grams: 100,
      }),
    });
    expect(foodVerdictRes.status).toBe(200);
    const foodVerdict = await foodVerdictRes.json();
    const caRow = foodVerdict.nutrients.find(
      (n: { key: string }) => n.key === "calcium"
    );
    expect(caRow.amount).toBe(476);
    expect(caRow.percentOfDaily).toBe(48);

    // 4. Log entries across 2 consecutive days to test recents, copy-yesterday, streaks, and day verdict
    const today = getTodayIsoDate();
    const yesterday = shiftIsoDate(today, -1);

    await fetch(`${serverUrl}/api/logs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify([
        {
          id: "yest-1",
          date: yesterday,
          meal: "breakfast",
          name: "Whole Egg (boiled / poached)",
          foodId: "egg-whole-boiled",
          grams: 100,
          calories: 155,
          proteinG: 12.6,
          carbsG: 1.1,
          fatG: 10.6,
          fiberG: 0,
          per100g: {
            calories: 155,
            proteinG: 12.6,
            carbsG: 1.1,
            fatG: 10.6,
            fiberG: 0,
          },
          source: "verified_db",
          createdAt: new Date(Date.now() - 86400000).toISOString(),
        },
      ]),
    });

    // Copy yesterday into today
    const copyRes = await fetch(`${serverUrl}/api/logs/copy-yesterday`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ date: today }),
    });
    expect(copyRes.status).toBe(200);
    const copyBody = await copyRes.json();
    expect(copyBody.copiedCount).toBe(1);

    // Streaks should now show currentStreak = 2
    const streakRes = await fetch(
      `${serverUrl}/api/streaks?today=${encodeURIComponent(today)}`
    );
    expect(streakRes.status).toBe(200);
    const streak = await streakRes.json();
    expect(streak.currentStreak).toBe(2);
    expect(streak.longestStreak).toBe(2);
    expect(streak.loggedToday).toBe(true);

    // Recents should return deduplicated entry
    const recentsRes = await fetch(`${serverUrl}/api/recents`);
    expect(recentsRes.status).toBe(200);
    const recentsBody = await recentsRes.json();
    expect(recentsBody.recents.length).toBe(1);
    expect(recentsBody.recents[0].foodId).toBe("egg-whole-boiled");

    // Day verdict
    const dayVerdictRes = await fetch(`${serverUrl}/api/verdict`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scope: "day", date: today }),
    });
    expect(dayVerdictRes.status).toBe(200);
    const dayVerdict = await dayVerdictRes.json();
    const b12 = dayVerdict.nutrients.find(
      (n: { key: string }) => n.key === "vitaminB12"
    );
    expect(b12.amount).toBe(1.11);

    // 5. Favorite meals CRUD
    const favCreateRes = await fetch(`${serverUrl}/api/favorites`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: "fav-1",
        name: "Morning Eggs",
        meal: "breakfast",
        items: [
          {
            name: "Whole Egg",
            foodId: "egg-whole-boiled",
            grams: 150,
            per100g: {
              calories: 155,
              proteinG: 12.6,
              carbsG: 1.1,
              fatG: 10.6,
              fiberG: 0,
            },
          },
        ],
      }),
    });
    expect(favCreateRes.status).toBe(200);
    const favCreated = await favCreateRes.json();
    expect(favCreated.favoriteMeals.length).toBe(1);

    const favDelRes = await fetch(`${serverUrl}/api/favorites/fav-1`, {
      method: "DELETE",
    });
    expect(favDelRes.status).toBe(200);
    const favAfterDel = await favDelRes.json();
    expect(favAfterDel.favoriteMeals.length).toBe(0);

    // 6. Suggestions endpoint
    const suggRes = await fetch(
      `${serverUrl}/api/suggestions?date=${encodeURIComponent(today)}`
    );
    expect(suggRes.status).toBe(200);
    const suggBody = await suggRes.json();
    expect(suggBody.suggestions.length).toBeGreaterThan(0);
    expect(suggBody.medicalNotice).toMatch(/not medical advice/i);
  });
});
