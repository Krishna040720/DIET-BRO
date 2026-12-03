import dotenv from "dotenv";
import fs from "node:fs/promises";
import path from "node:path";
import {
  DEFAULT_PROFILE,
  getTodayIsoDate,
  shiftIsoDate,
} from "../src/shared/nutritionEngine.js";

dotenv.config();
import type {
  AppStateData,
  DataSource,
  FavoriteMeal,
  FoodItem,
  FoodLogEntry,
  LogSource,
  MacroValues,
  MicronutrientsPer100g,
  StreakSummary,
  UserProfile,
  WeightEntry,
} from "../src/shared/types.js";

const DATA_DIR = path.resolve(
  process.cwd(),
  process.env.MACROSCAN_DATA_DIR || "data"
);
const STORE_PATH = path.join(DATA_DIR, "nutrition-store.json");
const CONFIG_PATH = path.join(DATA_DIR, "config.json");

export interface LocalConfig {
  geminiApiKey?: string;
  geminiModel?: string;
  geminiFallbackModel?: string;
}

export interface RecentFoodItem {
  key: string;
  foodId?: string;
  name: string;
  grams: number;
  per100g: MacroValues;
  microsPer100g?: MicronutrientsPer100g;
  dataSource?: DataSource;
  source: LogSource;
  lastLoggedAt: string;
}

const DEFAULT_STATE: AppStateData = {
  profile: DEFAULT_PROFILE,
  logs: [],
  customFoods: [],
  favoriteMeals: [],
  weightHistory: [
    {
      date: getTodayIsoDate(),
      weightKg: DEFAULT_PROFILE.weightKg,
      note: "Starting weight",
    },
  ],
  waterByDate: {},
};

let storeQueue: Promise<unknown> = Promise.resolve();

function withStoreLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = storeQueue.then(fn, fn);
  storeQueue = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

async function ensureDataDir(): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
}

async function atomicWriteJson(filePath: string, data: unknown): Promise<void> {
  await ensureDataDir();
  const payload = JSON.stringify(data, null, 2);
  const tmpPath = `${filePath}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}.tmp`;
  await fs.writeFile(tmpPath, payload, "utf-8");
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await fs.rename(tmpPath, filePath);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== "EPERM" && code !== "EBUSY") {
        await fs.unlink(tmpPath).catch(() => {});
        throw err;
      }
      await new Promise((r) => setTimeout(r, 25 * (attempt + 1)));
    }
  }
  await fs.unlink(tmpPath).catch(() => {});
  await fs.writeFile(filePath, payload, "utf-8");
}

async function readStoreUnlocked(): Promise<AppStateData> {
  await ensureDataDir();
  try {
    const raw = await fs.readFile(STORE_PATH, "utf-8");
    const parsed = JSON.parse(raw) as Partial<AppStateData>;
    return {
      profile: { ...DEFAULT_PROFILE, ...(parsed.profile ?? {}) },
      logs: Array.isArray(parsed.logs) ? parsed.logs : [],
      customFoods: Array.isArray(parsed.customFoods) ? parsed.customFoods : [],
      favoriteMeals: Array.isArray(parsed.favoriteMeals)
        ? parsed.favoriteMeals
        : [],
      weightHistory: Array.isArray(parsed.weightHistory)
        ? parsed.weightHistory
        : [],
      waterByDate:
        parsed.waterByDate && typeof parsed.waterByDate === "object"
          ? parsed.waterByDate
          : {},
    };
  } catch {
    await atomicWriteJson(STORE_PATH, DEFAULT_STATE);
    return structuredClone(DEFAULT_STATE);
  }
}

export function readStore(): Promise<AppStateData> {
  return withStoreLock(() => readStoreUnlocked());
}

export function writeStore(state: AppStateData): Promise<AppStateData> {
  return withStoreLock(async () => {
    await atomicWriteJson(STORE_PATH, state);
    return state;
  });
}

export function updateProfile(profile: UserProfile): Promise<AppStateData> {
  return withStoreLock(async () => {
    const state = await readStoreUnlocked();
    state.profile = profile;
    await atomicWriteJson(STORE_PATH, state);
    return state;
  });
}

export function addLogEntries(
  entries: FoodLogEntry[]
): Promise<AppStateData> {
  return withStoreLock(async () => {
    const state = await readStoreUnlocked();
    state.logs.push(...entries);
    await atomicWriteJson(STORE_PATH, state);
    return state;
  });
}

export function updateLogEntry(
  id: string,
  patch: Partial<FoodLogEntry>
): Promise<AppStateData | null> {
  return withStoreLock(async () => {
    const state = await readStoreUnlocked();
    const idx = state.logs.findIndex((l) => l.id === id);
    if (idx === -1) return null;
    state.logs[idx] = { ...state.logs[idx], ...patch };
    await atomicWriteJson(STORE_PATH, state);
    return state;
  });
}

export function deleteLogEntry(id: string): Promise<AppStateData> {
  return withStoreLock(async () => {
    const state = await readStoreUnlocked();
    state.logs = state.logs.filter((l) => l.id !== id);
    await atomicWriteJson(STORE_PATH, state);
    return state;
  });
}

export function copyYesterdayLogs(targetDate: string): Promise<{
  state: AppStateData;
  copiedCount: number;
  fromDate: string;
}> {
  return withStoreLock(async () => {
    const state = await readStoreUnlocked();
    const yesterday = shiftIsoDate(targetDate, -1);
    const yesterdayLogs = state.logs.filter((l) => l.date === yesterday);
    if (yesterdayLogs.length === 0) {
      return { state, copiedCount: 0, fromDate: yesterday };
    }

    const nowIso = new Date().toISOString();
    const clones: FoodLogEntry[] = yesterdayLogs.map((item, idx) => ({
      ...item,
      id: `${item.id}-copy-${Date.now()}-${idx}`,
      date: targetDate,
      createdAt: nowIso,
    }));
    state.logs.push(...clones);
    await atomicWriteJson(STORE_PATH, state);
    return { state, copiedCount: clones.length, fromDate: yesterday };
  });
}

export function addFavoriteMeal(
  fav: FavoriteMeal
): Promise<AppStateData> {
  return withStoreLock(async () => {
    const state = await readStoreUnlocked();
    const idx = state.favoriteMeals.findIndex((f) => f.id === fav.id);
    if (idx >= 0) {
      state.favoriteMeals[idx] = fav;
    } else {
      state.favoriteMeals.unshift(fav);
    }
    await atomicWriteJson(STORE_PATH, state);
    return state;
  });
}

export function deleteFavoriteMeal(id: string): Promise<AppStateData> {
  return withStoreLock(async () => {
    const state = await readStoreUnlocked();
    state.favoriteMeals = state.favoriteMeals.filter((f) => f.id !== id);
    await atomicWriteJson(STORE_PATH, state);
    return state;
  });
}

export function getRecentFoods(
  logs: FoodLogEntry[],
  limit = 12
): RecentFoodItem[] {
  const sorted = [...logs].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt)
  );
  const seen = new Set<string>();
  const recents: RecentFoodItem[] = [];

  for (const entry of sorted) {
    const key = entry.foodId || entry.name.trim().toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    recents.push({
      key,
      foodId: entry.foodId,
      name: entry.name,
      grams: entry.grams,
      per100g: entry.per100g,
      microsPer100g: entry.microsPer100g,
      dataSource: entry.dataSource,
      source: entry.source,
      lastLoggedAt: entry.createdAt,
    });
    if (recents.length >= limit) break;
  }
  return recents;
}

export function computeStreaks(
  logs: FoodLogEntry[],
  todayDate = getTodayIsoDate()
): StreakSummary {
  const uniqueDates = Array.from(new Set(logs.map((l) => l.date))).sort();
  if (uniqueDates.length === 0) {
    return {
      currentStreak: 0,
      longestStreak: 0,
      totalDaysLogged: 0,
      loggedToday: false,
      recentActiveDates: [],
    };
  }

  const dateSet = new Set(uniqueDates);
  const loggedToday = dateSet.has(todayDate);

  // Current streak counts back from today if logged today, else from yesterday
  let cursor = loggedToday ? todayDate : shiftIsoDate(todayDate, -1);
  let currentStreak = 0;
  while (dateSet.has(cursor)) {
    currentStreak += 1;
    cursor = shiftIsoDate(cursor, -1);
  }

  // Compute longest streak across full history
  let longestStreak = 1;
  let running = 1;
  for (let i = 1; i < uniqueDates.length; i++) {
    const expectedNext = shiftIsoDate(uniqueDates[i - 1], 1);
    if (uniqueDates[i] === expectedNext) {
      running += 1;
      if (running > longestStreak) longestStreak = running;
    } else {
      running = 1;
    }
  }

  return {
    currentStreak,
    longestStreak,
    totalDaysLogged: uniqueDates.length,
    loggedToday,
    recentActiveDates: uniqueDates.slice(-14),
  };
}

export function setWaterForDate(
  date: string,
  ml: number
): Promise<AppStateData> {
  return withStoreLock(async () => {
    const state = await readStoreUnlocked();
    state.waterByDate[date] = Math.max(0, Math.round(ml));
    await atomicWriteJson(STORE_PATH, state);
    return state;
  });
}

export function upsertWeightEntry(
  entry: WeightEntry
): Promise<AppStateData> {
  return withStoreLock(async () => {
    const state = await readStoreUnlocked();
    const idx = state.weightHistory.findIndex((w) => w.date === entry.date);
    if (idx >= 0) {
      state.weightHistory[idx] = entry;
    } else {
      state.weightHistory.push(entry);
    }
    state.weightHistory.sort((a, b) => a.date.localeCompare(b.date));
    const latest = state.weightHistory[state.weightHistory.length - 1];
    if (latest) {
      state.profile.weightKg = latest.weightKg;
    }
    await atomicWriteJson(STORE_PATH, state);
    return state;
  });
}

export function addCustomFood(food: FoodItem): Promise<AppStateData> {
  return withStoreLock(async () => {
    const state = await readStoreUnlocked();
    const idx = state.customFoods.findIndex((f) => f.id === food.id);
    if (idx >= 0) {
      state.customFoods[idx] = food;
    } else {
      state.customFoods.unshift(food);
    }
    await atomicWriteJson(STORE_PATH, state);
    return state;
  });
}

export function deleteCustomFood(id: string): Promise<AppStateData> {
  return withStoreLock(async () => {
    const state = await readStoreUnlocked();
    state.customFoods = state.customFoods.filter((f) => f.id !== id);
    await atomicWriteJson(STORE_PATH, state);
    return state;
  });
}

export async function readConfig(): Promise<LocalConfig> {
  await ensureDataDir();
  try {
    const raw = await fs.readFile(CONFIG_PATH, "utf-8");
    return JSON.parse(raw) as LocalConfig;
  } catch {
    return {};
  }
}

export async function writeConfig(config: LocalConfig): Promise<LocalConfig> {
  const existing = await readConfig();
  const merged: LocalConfig = {
    geminiApiKey:
      config.geminiApiKey !== undefined
        ? config.geminiApiKey.trim() || undefined
        : existing.geminiApiKey,
    geminiModel:
      config.geminiModel !== undefined
        ? config.geminiModel.trim() || undefined
        : existing.geminiModel,
    geminiFallbackModel:
      config.geminiFallbackModel !== undefined
        ? config.geminiFallbackModel.trim() || undefined
        : existing.geminiFallbackModel,
  };
  await atomicWriteJson(CONFIG_PATH, merged);
  return merged;
}

export async function getEffectiveGeminiConfig(): Promise<{
  apiKey: string | null;
  model: string;
  fallbackModel: string;
  keySource: "env" | "local" | "none";
}> {
  const local = await readConfig();
  const envKey = (
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    ""
  ).trim();
  const localKey = local.geminiApiKey?.trim();
  const model = (
    process.env.GEMINI_MODEL ||
    local.geminiModel ||
    ""
  ).trim();
  const fallbackModel = (
    process.env.GEMINI_FALLBACK_MODEL ||
    local.geminiFallbackModel ||
    ""
  ).trim();

  if (localKey) {
    return { apiKey: localKey, model, fallbackModel, keySource: "local" };
  }
  if (envKey) {
    return { apiKey: envKey, model, fallbackModel, keySource: "env" };
  }
  return { apiKey: null, model, fallbackModel, keySource: "none" };
}
