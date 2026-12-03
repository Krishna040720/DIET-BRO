import type { DailyRdaProfile } from "./shared/icmrRda";
import type { SuggestionFilter } from "./shared/foodSuggester";
import type {
  AiMealIdea,
  AppStateData,
  DataSource,
  DietPreference,
  FavoriteMeal,
  FoodItem,
  FoodLogEntry,
  LogSource,
  MacroValues,
  MicronutrientsPer100g,
  NutritionTargets,
  PlateReference,
  ScanResult,
  StreakSummary,
  SuggestionItem,
  UserProfile,
  VerdictResponse,
  WeightEntry,
} from "./shared/types";

export interface GeminiConfigStatus {
  hasApiKey: boolean;
  maskedKey: string | null;
  model: string;
  fallbackModel?: string;
  keySource: "env" | "local" | "none";
}

export interface ProfilePreviewResponse {
  targets: NutritionTargets;
  rda: DailyRdaProfile;
  ageGuardTriggered: boolean;
  medicalNotice: string;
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

export interface SuggestionsApiResponse {
  remaining: {
    calories: number;
    proteinG: number;
    carbsG: number;
    fatG: number;
  };
  statusSummary: string;
  suggestions: SuggestionItem[];
  targets: NutritionTargets;
  consumed: MacroValues;
  medicalNotice: string;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    ...init,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 503 || res.status === 429) {
      throw new Error(
        data.error ||
          "The scanner is busy right now. Try again in a minute, or log this food by search."
      );
    }
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  getState: () => requestJson<AppStateData>("/api/state"),
  getConfig: () => requestJson<GeminiConfigStatus>("/api/config"),
  saveConfig: (payload: { geminiApiKey?: string; geminiModel?: string }) =>
    requestJson<GeminiConfigStatus>("/api/config", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  testConfig: () =>
    requestJson<{ ok: boolean; model: string; reply: string }>(
      "/api/config/test",
      { method: "POST" }
    ),
  previewProfile: (profile: UserProfile) =>
    requestJson<ProfilePreviewResponse>("/api/profile/preview", {
      method: "POST",
      body: JSON.stringify(profile),
    }),
  saveProfile: (profile: UserProfile) =>
    requestJson<AppStateData>("/api/profile", {
      method: "PUT",
      body: JSON.stringify(profile),
    }),
  searchFoodsApi: (q: string, diet?: DietPreference) =>
    requestJson<{ foods: FoodItem[]; count: number }>(
      `/api/foods?q=${encodeURIComponent(q)}${
        diet ? `&diet=${encodeURIComponent(diet)}` : ""
      }`
    ),
  addLogs: (entries: FoodLogEntry[]) =>
    requestJson<AppStateData>("/api/logs", {
      method: "POST",
      body: JSON.stringify(entries),
    }),
  updateLog: (id: string, patch: Partial<FoodLogEntry>) =>
    requestJson<AppStateData>(`/api/logs/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  deleteLog: (id: string) =>
    requestJson<AppStateData>(`/api/logs/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
  copyYesterday: (date: string) =>
    requestJson<{
      state: AppStateData;
      copiedCount: number;
      fromDate: string;
      date: string;
    }>("/api/logs/copy-yesterday", {
      method: "POST",
      body: JSON.stringify({ date }),
    }),
  getRecents: (limit = 12) =>
    requestJson<{ recents: RecentFoodItem[] }>(`/api/recents?limit=${limit}`),
  getFavorites: () =>
    requestJson<{ favoriteMeals: FavoriteMeal[] }>("/api/favorites"),
  saveFavorite: (fav: FavoriteMeal) =>
    requestJson<{ favoriteMeals: FavoriteMeal[]; state: AppStateData }>(
      "/api/favorites",
      {
        method: "POST",
        body: JSON.stringify(fav),
      }
    ),
  deleteFavorite: (id: string) =>
    requestJson<{ favoriteMeals: FavoriteMeal[]; state: AppStateData }>(
      `/api/favorites/${encodeURIComponent(id)}`,
      { method: "DELETE" }
    ),
  getStreaks: (today: string) =>
    requestJson<StreakSummary>(
      `/api/streaks?today=${encodeURIComponent(today)}`
    ),
  getVerdict: (payload: {
    scope: "food" | "scan" | "day";
    date?: string;
    foodId?: string;
    grams?: number;
    title?: string;
    items?: Array<{
      name: string;
      grams: number;
      calories: number;
      proteinG: number;
      carbsG: number;
      fatG: number;
      fiberG: number;
      microsPer100g?: MicronutrientsPer100g;
      micros?: MicronutrientsPer100g;
      isEstimated?: boolean;
    }>;
  }) =>
    requestJson<VerdictResponse>("/api/verdict", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  setWater: (date: string, ml: number) =>
    requestJson<AppStateData>("/api/water", {
      method: "POST",
      body: JSON.stringify({ date, ml }),
    }),
  logWeight: (entry: WeightEntry) =>
    requestJson<AppStateData>("/api/weights", {
      method: "POST",
      body: JSON.stringify(entry),
    }),
  saveCustomFood: (food: FoodItem) =>
    requestJson<AppStateData>("/api/foods/custom", {
      method: "POST",
      body: JSON.stringify(food),
    }),
  deleteCustomFood: (id: string) =>
    requestJson<AppStateData>(`/api/foods/custom/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
  searchOpenFoodFacts: (query: string) =>
    requestJson<{ foods: FoodItem[] }>(
      `/api/foods/openfoodfacts?q=${encodeURIComponent(query)}`
    ),
  scanBarcode: (code: string) =>
    requestJson<ScanResult>(`/api/scan/barcode/${encodeURIComponent(code)}`),
  scanUnified: (payload: {
    mode: "photo" | "label" | "text" | "barcode";
    imageBase64?: string;
    mimeType?: string;
    plateReference?: PlateReference;
    userContext?: string;
    description?: string;
    barcode?: string;
  }) =>
    requestJson<ScanResult>("/api/scan", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  getSuggestions: (date: string, filter: SuggestionFilter = "all") =>
    requestJson<SuggestionsApiResponse>(
      `/api/suggestions?date=${encodeURIComponent(
        date
      )}&filter=${encodeURIComponent(filter)}`
    ),
  getAiMealSuggestions: (payload: {
    remaining: {
      calories: number;
      proteinG: number;
      carbsG: number;
      fatG: number;
    };
    cuisineFocus?: "indian" | "global" | "any";
  }) =>
    requestJson<{ ideas: AiMealIdea[]; medicalNotice: string }>(
      "/api/suggest/ai",
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),
  importBackup: (state: AppStateData) =>
    requestJson<AppStateData>("/api/import", {
      method: "POST",
      body: JSON.stringify(state),
    }),
};
