export type Sex = "male" | "female";

export type AppMode = "gym" | "everyday";

export type DayType = "training" | "rest";

export type ActivityLevel =
  | "sedentary"
  | "light"
  | "moderate"
  | "active"
  | "athlete";

export type GoalType =
  | "lose_fast"
  | "lose_steady"
  | "recomp"
  | "maintain"
  | "gain_lean"
  | "gain_bulk";

export type DietPreference =
  | "omnivore"
  | "eggetarian"
  | "vegetarian"
  | "vegan";

export type MacroStrategy =
  | "balanced"
  | "high_protein"
  | "performance_carb"
  | "low_carb"
  | "custom";

export type MealSlot = "breakfast" | "lunch" | "snack" | "dinner";

export type PlateReference =
  | "standard_plate_26cm"
  | "small_plate_20cm"
  | "bowl_katori"
  | "kitchen_scale"
  | "auto";

export type DataSource =
  | "USDA FoodData Central"
  | "IFCT 2017"
  | "OpenFoodFacts"
  | "Custom"
  | "AI Estimate";

export interface MacroValues {
  calories: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  fiberG: number;
}

/**
 * Micronutrients per 100g. Null strictly means unpublished/unknown for that item.
 */
export interface MicronutrientsPer100g {
  fiberG: number | null;
  sugarG: number | null;
  sodiumMg: number | null;
  calciumMg: number | null;
  ironMg: number | null;
  vitaminCMg: number | null;
  vitaminB12Mcg: number | null;
}

export interface UserProfile {
  name: string;
  age: number;
  sex: Sex;
  heightCm: number;
  weightKg: number;
  bodyFatPct: number | null;
  activityLevel: ActivityLevel;
  goal: GoalType;
  mode: AppMode;
  dayType: DayType;
  dietPreference: DietPreference;
  proteinPerKg: number;
  macroStrategy: MacroStrategy;
  customTargets: {
    calories: number;
    proteinG: number;
    carbsG: number;
    fatG: number;
  } | null;
}

export interface NutritionTargets {
  bmr: number;
  bmrFormula: "katch-mcardle" | "mifflin-st-jeor";
  tdee: number;
  calorieAdjustment: number;
  calories: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  fiberG: number;
  waterLiters: number;
  proteinPerMealG: number;
  proteinCalPct: number;
  carbsCalPct: number;
  fatCalPct: number;
  weeklyWeightDeltaKg: number;
  mode: AppMode;
  dayType: DayType;
  trainingDayCalories: number;
  restDayCalories: number;
  ageGuardTriggered: boolean;
  safetyNote: string | null;
  medicalNotice: string;
}

export interface ServingUnit {
  label: string;
  grams: number;
}

export type FoodCategory =
  | "protein"
  | "carbs"
  | "dairy"
  | "indian_meal"
  | "fruit_veg"
  | "fats_nuts"
  | "supplement"
  | "beverage"
  | "packaged";

export interface FoodItem {
  id: string;
  name: string;
  aliases: string[];
  category: FoodCategory;
  cuisine: "indian" | "global";
  dietTags: DietPreference[];
  state: "cooked" | "raw" | "prepared" | "packaged" | "drink";
  per100g: MacroValues;
  microsPer100g?: MicronutrientsPer100g;
  servings: ServingUnit[];
  source: "USDA" | "IFCT" | "OpenFoodFacts" | "Custom" | "Verified";
  dataSource?: DataSource;
  barcode?: string;
  quickCookNote?: string;
}

export type LogSource =
  | "verified_db"
  | "ai_scan"
  | "ai_db_matched"
  | "ai_text"
  | "barcode"
  | "label_ocr"
  | "custom";

export interface FoodLogEntry {
  id: string;
  date: string; // YYYY-MM-DD
  meal: MealSlot;
  name: string;
  foodId?: string;
  grams: number;
  calories: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  fiberG: number;
  per100g: MacroValues;
  microsPer100g?: MicronutrientsPer100g;
  micros?: MicronutrientsPer100g;
  dataSource?: DataSource;
  isEstimated?: boolean;
  estimateLabel?: "estimated" | "rough" | "verified";
  source: LogSource;
  confidence?: "high" | "medium" | "low";
  notes?: string;
  createdAt: string;
}

export interface WeightEntry {
  date: string;
  weightKg: number;
  note?: string;
}

export interface FavoriteMealItem {
  name: string;
  foodId?: string;
  grams: number;
  per100g: MacroValues;
  microsPer100g?: MicronutrientsPer100g;
  dataSource?: DataSource;
  source?: LogSource;
}

export interface FavoriteMeal {
  id: string;
  name: string;
  meal: MealSlot;
  items: FavoriteMealItem[];
  createdAt: string;
}

export interface ScannedComponent {
  id: string;
  name: string;
  cookingState: "cooked" | "raw" | "fried" | "baked" | "packaged" | "beverage";
  estimatedGrams: number;
  minGrams?: number;
  maxGrams?: number;
  portionCue: string;
  confidence: "high" | "medium" | "low";
  oilLevel?: "none" | "light" | "moderate" | "heavy";
  isEstimated?: boolean;
  estimateLabel?: "estimated" | "rough" | "verified";
  dataSource?: DataSource;
  per100g: MacroValues;
  microsPer100g?: MicronutrientsPer100g;
  dbMatch?: {
    foodId: string;
    name: string;
    source: string;
    dataSource?: DataSource;
    state: string;
    per100g: MacroValues;
    microsPer100g?: MicronutrientsPer100g;
    servings: ServingUnit[];
  };
  useDbMatch: boolean;
  reasoning: string;
}

export interface ScanResult {
  mode: "photo" | "label" | "barcode" | "text";
  dishTitle: string;
  overallConfidence: "high" | "medium" | "low";
  accuracyTip: string;
  isEstimated: boolean;
  estimateNote?: string;
  components: ScannedComponent[];
  barcode?: string;
  brand?: string;
  servingLabel?: string;
}

export interface AppStateData {
  profile: UserProfile;
  logs: FoodLogEntry[];
  customFoods: FoodItem[];
  favoriteMeals: FavoriteMeal[];
  weightHistory: WeightEntry[];
  waterByDate: Record<string, number>;
}

export interface SuggestionItem {
  id: string;
  title: string;
  subtitle: string;
  tag: string;
  fitScore: number;
  items: Array<{
    food: FoodItem;
    grams: number;
    servingHint: string;
    macros: MacroValues;
  }>;
  totals: MacroValues;
  reason: string;
}

export interface AiMealIdea {
  title: string;
  prepMinutes: number;
  ingredients: Array<{ name: string; grams: number }>;
  calories: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  whyItFits: string;
}

export interface NutrientVerdictRow {
  key:
    | "calories"
    | "protein"
    | "carbs"
    | "fat"
    | "fiber"
    | "sugar"
    | "sodium"
    | "calcium"
    | "iron"
    | "vitaminC"
    | "vitaminB12";
  label: string;
  amount: number | null;
  unit: string;
  dailyNeed: number;
  percentOfDaily: number | null;
  isUpperLimit: boolean;
  status: "covered" | "moderate" | "low" | "within_limit" | "above_limit" | "unknown";
}

export interface VerdictResponse {
  scope: "food" | "scan" | "day";
  title: string;
  summary: string;
  hasEstimatedData: boolean;
  estimateNotice: string | null;
  medicalNotice: string;
  unknownMicronutrientCount: number;
  nutrients: NutrientVerdictRow[];
}

export interface StreakSummary {
  currentStreak: number;
  longestStreak: number;
  totalDaysLogged: number;
  loggedToday: boolean;
  recentActiveDates: string[];
}
