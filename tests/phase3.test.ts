import { describe, expect, it, vi } from "vitest";
import { searchFoods, VERIFIED_FOOD_DATABASE } from "../src/shared/foodDatabase.js";
import { convertIndianUnitToGrams } from "../src/shared/indianPortions.js";
import { DEFAULT_PROFILE } from "../src/shared/nutritionEngine.js";
import type { AppStateData, FoodLogEntry } from "../src/shared/types.js";
import {
  DEFAULT_REMINDERS,
  findDueMealReminder,
  markReminderFiredToday,
} from "../src/utils/mealReminders.js";
import {
  enqueueOfflineAction,
  flushSyncQueue,
  getSyncQueue,
} from "../src/utils/offlineSync.js";

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(k: string) {
      return map.get(k) ?? null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(k: string) {
      map.delete(k);
    },
    setItem(k: string, v: string) {
      map.set(k, v);
    },
  };
}

describe("Phase 3: Hinglish Search & Indian Portion Units", () => {
  it("finds foods accurately via Hindi/Hinglish search queries", () => {
    const queries = [
      ["chawal", "rice-white-cooked"],
      ["anda", "egg-whole-boiled"],
      ["dahi", "dahi-curd-whole"],
      ["doodh", "milk-toned"],
      ["palak", "palak-boiled"],
      ["gobhi", "gobhi-boiled"],
      ["bhindi", "bhindi-boiled"],
      ["kela", "banana-ripe"],
      ["moongfali", "peanuts-roasted"],
      ["badam", "almonds-raw"],
      ["shakarkandi", "sweet-potato-cooked"],
    ] as const;

    for (const [q, expectedId] of queries) {
      const results = searchFoods(q, VERIFIED_FOOD_DATABASE);
      expect(
        results.some((f) => f.id === expectedId),
        `Hinglish query "${q}" did not match ${expectedId}`
      ).toBe(true);
    }
  });

  it("converts Indian household portions (katori, roti, glass, chammach, plate) accurately", () => {
    expect(convertIndianUnitToGrams("katori", 1)).toBe(150);
    expect(convertIndianUnitToGrams("katori", 1.5)).toBe(225);
    expect(convertIndianUnitToGrams("roti", 2)).toBe(70);
    expect(convertIndianUnitToGrams("glass", 1)).toBe(250);
    expect(convertIndianUnitToGrams("chammach", 2)).toBe(10);
    expect(convertIndianUnitToGrams("plate", 1)).toBe(250);

    const dal = VERIFIED_FOOD_DATABASE.find((f) => f.id === "moong-dal-cooked")!;
    expect(dal.servings.some((s) => s.label.includes("katori"))).toBe(true);
  });
});

describe("Phase 3: Offline Queue & Meal-Time Reminders", () => {
  it("queues actions optimistically offline and flushes sequentially when online", async () => {
    const storage = createMemoryStorage();
    const initial: AppStateData = {
      profile: DEFAULT_PROFILE,
      logs: [],
      customFoods: [],
      favoriteMeals: [],
      weightHistory: [],
      waterByDate: {},
    };

    const sampleEntry: FoodLogEntry = {
      id: "offline-1",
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
      createdAt: "2026-12-03T13:00:00Z",
    };

    const step1 = enqueueOfflineAction(
      initial,
      {
        id: "q1",
        type: "add_logs",
        entries: [sampleEntry],
        createdAt: "2026-12-03T13:00:00Z",
      },
      storage
    );
    expect(step1.nextState.logs.length).toBe(1);
    expect(step1.queue.length).toBe(1);

    const step2 = enqueueOfflineAction(
      step1.nextState,
      {
        id: "q2",
        type: "set_water",
        date: "2026-12-03",
        ml: 500,
        createdAt: "2026-12-03T13:05:00Z",
      },
      storage
    );
    expect(step2.nextState.waterByDate["2026-12-03"]).toBe(500);
    expect(getSyncQueue(storage).length).toBe(2);

    const addLogsSpy = vi.fn().mockResolvedValue(step2.nextState);
    const setWaterSpy = vi.fn().mockResolvedValue(step2.nextState);
    const logWeightSpy = vi.fn().mockResolvedValue(step2.nextState);

    const flushed = await flushSyncQueue(
      { addLogs: addLogsSpy, setWater: setWaterSpy, logWeight: logWeightSpy },
      storage
    );
    expect(flushed.syncedCount).toBe(2);
    expect(flushed.remainingQueue.length).toBe(0);
    expect(addLogsSpy).toHaveBeenCalledTimes(1);
    expect(setWaterSpy).toHaveBeenCalledTimes(1);
  });

  it("triggers meal-time reminders once per day inside the scheduled window", () => {
    const storage = createMemoryStorage();
    const prefs = DEFAULT_REMINDERS.map((r) =>
      r.meal === "lunch" ? { ...r, time: "13:00", enabled: true } : r
    );

    const early = findDueMealReminder(
      prefs,
      new Date(2026, 11, 3, 12, 45),
      "2026-12-03",
      storage
    );
    expect(early).toBeNull();

    const due = findDueMealReminder(
      prefs,
      new Date(2026, 11, 3, 13, 5),
      "2026-12-03",
      storage
    );
    expect(due?.meal).toBe("lunch");

    markReminderFiredToday("lunch", "2026-12-03", storage);
    const afterFired = findDueMealReminder(
      prefs,
      new Date(2026, 11, 3, 13, 8),
      "2026-12-03",
      storage
    );
    expect(afterFired).toBeNull();
  });
});
