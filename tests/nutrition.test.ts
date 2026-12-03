import { describe, expect, it } from "vitest";
import {
  matchVerifiedFood,
  searchFoods,
  VERIFIED_FOOD_DATABASE,
} from "../src/shared/foodDatabase.js";
import { suggestFoodsForGoal } from "../src/shared/foodSuggester.js";
import {
  calculateBMR,
  calculateTargets,
  checkMacroEnergyConsistency,
  DEFAULT_PROFILE,
  scaleMacros,
  sumLogs,
} from "../src/shared/nutritionEngine.js";
import type { FoodLogEntry, UserProfile } from "../src/shared/types.js";

describe("Nutrition Engine Accuracy", () => {
  it("computes exact Mifflin-St Jeor BMR for male and female profiles", () => {
    const male: UserProfile = {
      ...DEFAULT_PROFILE,
      sex: "male",
      age: 26,
      heightCm: 178,
      weightKg: 75,
      bodyFatPct: null,
    };
    // 10*75 + 6.25*178 - 5*26 + 5 = 750 + 1112.5 - 130 + 5 = 1737.5 -> 1738
    expect(calculateBMR(male)).toEqual({ bmr: 1738, formula: "mifflin-st-jeor" });

    const female: UserProfile = {
      ...DEFAULT_PROFILE,
      sex: "female",
      age: 28,
      heightCm: 162,
      weightKg: 58,
      bodyFatPct: null,
    };
    // 10*58 + 6.25*162 - 5*28 - 161 = 580 + 1012.5 - 140 - 161 = 1291.5 -> 1292
    expect(calculateBMR(female)).toEqual({
      bmr: 1292,
      formula: "mifflin-st-jeor",
    });
  });

  it("switches to Katch-McArdle when body fat % is supplied", () => {
    const lean: UserProfile = {
      ...DEFAULT_PROFILE,
      weightKg: 80,
      bodyFatPct: 15, // LBM = 68kg -> 370 + 21.6*68 = 1838.8 -> 1839
    };
    expect(calculateBMR(lean)).toEqual({ bmr: 1839, formula: "katch-mcardle" });
  });

  it("ensures 4P + 4C + 9F equals daily target calories across goals", () => {
    const goals: UserProfile["goal"][] = [
      "lose_fast",
      "lose_steady",
      "recomp",
      "maintain",
      "gain_lean",
      "gain_bulk",
    ];
    for (const goal of goals) {
      const t = calculateTargets({ ...DEFAULT_PROFILE, goal });
      expect(t.proteinG * 4 + t.carbsG * 4 + t.fatG * 9).toBe(t.calories);
      expect(t.proteinG).toBeGreaterThan(100);
      expect(t.carbsG).toBeGreaterThanOrEqual(20);
    }
  });

  it("scales portions accurately to gram weights and sums diary logs", () => {
    const roti = VERIFIED_FOOD_DATABASE.find((f) => f.id === "roti-whole-wheat")!;
    const twoRotis = scaleMacros(roti.per100g, 70);
    expect(twoRotis.calories).toBe(208);
    expect(twoRotis.proteinG).toBe(6.9);
    expect(twoRotis.carbsG).toBe(40);

    const logs: FoodLogEntry[] = [
      {
        id: "1",
        date: "2026-12-03",
        meal: "lunch",
        name: roti.name,
        grams: 70,
        ...twoRotis,
        per100g: roti.per100g,
        source: "verified_db",
        createdAt: new Date().toISOString(),
      },
    ];
    expect(sumLogs(logs).calories).toBe(208);
    expect(sumLogs(logs).carbsG).toBe(40);
  });
});

describe("Verified Food Database Integrity", () => {
  it("keeps Atwater macro energy consistent for every verified food", () => {
    for (const food of VERIFIED_FOOD_DATABASE) {
      const check = checkMacroEnergyConsistency(food.per100g);
      expect(
        check.isConsistent,
        `${food.id} failed energy check: reported=${food.per100g.calories} vs computed=${check.computedCalories}`
      ).toBe(true);
    }
  });

  it("distinguishes cooked vs raw state when cross-matching scanned foods", () => {
    const cookedRice = matchVerifiedFood("Basmati Rice", "cooked");
    expect(cookedRice?.id).toBe("rice-white-cooked");

    const rawRice = matchVerifiedFood("Basmati Rice", "raw");
    expect(rawRice?.id).toBe("rice-white-raw");

    const chickenCooked = matchVerifiedFood("Grilled Chicken Breast", "cooked");
    expect(chickenCooked?.id).toBe("chicken-breast-cooked");
  });

  it("filters vegetarian and vegan queries accurately", () => {
    const vegChicken = searchFoods("chicken", VERIFIED_FOOD_DATABASE, "vegetarian");
    expect(vegChicken.length).toBe(0);

    const veganPaneer = searchFoods("paneer", VERIFIED_FOOD_DATABASE, "vegan");
    expect(veganPaneer.every((f) => f.dietTags.includes("vegan"))).toBe(true);
    expect(veganPaneer.some((f) => f.id === "paneer-regular")).toBe(false);

    const veganCurd = searchFoods("curd", VERIFIED_FOOD_DATABASE, "vegan");
    expect(veganCurd.length).toBe(0);
  });
});

describe("Goal-Completion Food Suggester", () => {
  it("never suggests meat/eggs for vegetarian profiles or dairy for vegan profiles", () => {
    const targets = calculateTargets({
      ...DEFAULT_PROFILE,
      dietPreference: "vegetarian",
    });
    const vegResult = suggestFoodsForGoal({
      targets,
      consumed: { calories: 1200, proteinG: 45, carbsG: 140, fatG: 35, fiberG: 14 },
      dietPreference: "vegetarian",
    });
    expect(vegResult.suggestions.length).toBeGreaterThan(0);
    for (const s of vegResult.suggestions) {
      for (const item of s.items) {
        expect(item.food.dietTags).toContain("vegetarian");
      }
    }

    const veganResult = suggestFoodsForGoal({
      targets,
      consumed: { calories: 1200, proteinG: 40, carbsG: 150, fatG: 30, fiberG: 15 },
      dietPreference: "vegan",
    });
    for (const s of veganResult.suggestions) {
      for (const item of s.items) {
        expect(item.food.dietTags).toContain("vegan");
      }
    }
  });

  it("handles calorie-completed state cleanly without pushing surplus foods", () => {
    const targets = calculateTargets(DEFAULT_PROFILE);
    const res = suggestFoodsForGoal({
      targets,
      consumed: {
        calories: targets.calories + 50,
        proteinG: targets.proteinG - 25,
        carbsG: targets.carbsG,
        fatG: targets.fatG,
        fiberG: 20,
      },
      dietPreference: "omnivore",
    });
    expect(res.suggestions.length).toBeGreaterThan(0);
    expect(res.suggestions[0].items[0].macros.proteinG).toBeGreaterThan(15);
  });
});
