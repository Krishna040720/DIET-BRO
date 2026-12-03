import type {
  ActivityLevel,
  DayType,
  FoodLogEntry,
  GoalType,
  MacroValues,
  MicronutrientsPer100g,
  NutritionTargets,
  UserProfile,
  WeightEntry,
} from "./types.js";

export const MEDICAL_DISCLAIMER =
  "Informational nutrition estimate only — not medical advice. Please consult a doctor or registered dietitian if you have any health condition.";

export const EMPTY_MICROS: MicronutrientsPer100g = {
  fiberG: null,
  sugarG: null,
  sodiumMg: null,
  calciumMg: null,
  ironMg: null,
  vitaminCMg: null,
  vitaminB12Mcg: null,
};

export const ACTIVITY_MULTIPLIERS: Record<
  ActivityLevel,
  { factor: number; label: string; description: string }
> = {
  sedentary: {
    factor: 1.2,
    label: "Sedentary",
    description: "Desk work, < 4,000 steps/day, no structured training",
  },
  light: {
    factor: 1.375,
    label: "Lightly Active",
    description: "1–3 workouts/week or 5,000–7,500 steps/day",
  },
  moderate: {
    factor: 1.55,
    label: "Moderately Active",
    description: "3–5 workouts/week + 7,500–10,000 steps/day",
  },
  active: {
    factor: 1.725,
    label: "Very Active",
    description: "6–7 intense workouts/week or physically active job",
  },
  athlete: {
    factor: 1.9,
    label: "Athlete / Heavy Labor",
    description: "2x/day training or heavy physical labor",
  },
};

export const GOAL_CONFIGS: Record<
  GoalType,
  {
    deltaKcal: number;
    defaultProteinPerKg: number;
    label: string;
    summary: string;
  }
> = {
  lose_fast: {
    deltaKcal: -500,
    defaultProteinPerKg: 2.1,
    label: "Fat Loss (Faster)",
    summary: "~0.45 kg/week deficit with high protein to protect muscle",
  },
  lose_steady: {
    deltaKcal: -350,
    defaultProteinPerKg: 2.0,
    label: "Fat Loss (Steady)",
    summary: "~0.32 kg/week sustainable deficit",
  },
  recomp: {
    deltaKcal: -150,
    defaultProteinPerKg: 2.1,
    label: "Body Recomposition",
    summary: "Slight deficit + high protein to lose fat & build/hold muscle",
  },
  maintain: {
    deltaKcal: 0,
    defaultProteinPerKg: 1.8,
    label: "Maintain Weight",
    summary: "Match daily expenditure for stable weight & energy",
  },
  gain_lean: {
    deltaKcal: 250,
    defaultProteinPerKg: 1.8,
    label: "Lean Muscle Gain",
    summary: "Controlled +250 kcal surplus to minimize fat gain",
  },
  gain_bulk: {
    deltaKcal: 450,
    defaultProteinPerKg: 1.8,
    label: "Muscle Bulk",
    summary: "+450 kcal surplus for strength & mass gain",
  },
};

export const DEFAULT_PROFILE: UserProfile = {
  name: "Me",
  age: 25,
  sex: "male",
  heightCm: 175,
  weightKg: 72,
  bodyFatPct: null,
  activityLevel: "moderate",
  goal: "recomp",
  mode: "gym",
  dayType: "training",
  dietPreference: "omnivore",
  proteinPerKg: 2.0,
  macroStrategy: "balanced",
  customTargets: null,
};

export function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

export function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

export function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

/**
 * Computes BMR using Katch-McArdle when valid body fat % is provided,
 * otherwise uses the clinically validated Mifflin-St Jeor equation.
 */
export function calculateBMR(profile: UserProfile): {
  bmr: number;
  formula: "katch-mcardle" | "mifflin-st-jeor";
} {
  const weight = clamp(Number(profile.weightKg) || 70, 30, 300);
  const height = clamp(Number(profile.heightCm) || 170, 100, 250);
  const age = clamp(Number(profile.age) || 25, 13, 100);

  if (
    profile.bodyFatPct !== null &&
    profile.bodyFatPct !== undefined &&
    Number.isFinite(profile.bodyFatPct) &&
    profile.bodyFatPct >= 4 &&
    profile.bodyFatPct <= 60
  ) {
    const leanMassKg = weight * (1 - profile.bodyFatPct / 100);
    const bmr = 370 + 21.6 * leanMassKg;
    return { bmr: Math.round(bmr), formula: "katch-mcardle" };
  }

  const sexOffset = profile.sex === "male" ? 5 : -161;
  const bmr = 10 * weight + 6.25 * height - 5 * age + sexOffset;
  return { bmr: Math.round(bmr), formula: "mifflin-st-jeor" };
}

export function isWeightLossGoal(goal: GoalType): boolean {
  return goal === "lose_fast" || goal === "lose_steady" || goal === "recomp";
}

function computeDayTargetsForType(
  profile: UserProfile,
  tdee: number,
  dayType: DayType
): {
  calories: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  ageGuardTriggered: boolean;
  safetyNote: string | null;
} {
  const weight = clamp(Number(profile.weightKg) || 70, 30, 300);
  const age = clamp(Number(profile.age) || 25, 13, 100);
  const goalCfg = GOAL_CONFIGS[profile.goal] ?? GOAL_CONFIGS.maintain;
  const minSafeCalories = profile.sex === "male" ? 1500 : 1200;
  const mode = profile.mode ?? "gym";

  let ageGuardTriggered = false;
  let safetyNote: string | null = null;

  // Under-18 weight-loss deficit block
  let effectiveDelta = goalCfg.deltaKcal;
  if (age < 18 && effectiveDelta < 0) {
    effectiveDelta = 0;
    ageGuardTriggered = true;
    safetyNote =
      "Weight-loss deficits are disabled under age 18. Targets are set to healthy growth maintenance.";
  }

  if (profile.macroStrategy === "custom" && profile.customTargets) {
    let customCal = Math.max(minSafeCalories, Math.round(profile.customTargets.calories));
    if (age < 18 && customCal < tdee - 50) {
      customCal = Math.max(minSafeCalories, tdee);
      ageGuardTriggered = true;
      safetyNote =
        "Weight-loss deficits are disabled under age 18. Custom calories adjusted to maintenance.";
    }
    const proteinG = Math.max(0, Math.round(profile.customTargets.proteinG));
    const fatG = Math.max(0, Math.round(profile.customTargets.fatG));
    const carbsG = Math.max(0, Math.round(profile.customTargets.carbsG));
    return {
      calories: customCal,
      proteinG,
      carbsG,
      fatG,
      ageGuardTriggered,
      safetyNote,
    };
  }

  // Gym mode: Training day (+150 kcal carb fuel) vs Rest day (-150 kcal)
  const gymDayShift =
    mode === "gym" && !ageGuardTriggered
      ? dayType === "training"
        ? 150
        : -150
      : 0;

  const rawTarget = tdee + effectiveDelta + gymDayShift;
  let targetCalories: number;
  if (rawTarget < minSafeCalories) {
    targetCalories = minSafeCalories;
    safetyNote =
      safetyNote ??
      `Clamped to minimum safe floor (${minSafeCalories} kcal/day) for nutritional adequacy.`;
  } else {
    targetCalories = Math.round(rawTarget);
  }

  const effectiveWeightForProtein =
    profile.bodyFatPct && profile.bodyFatPct > 28
      ? weight * (1 - (profile.bodyFatPct - 20) / 100)
      : weight;

  // Everyday mode defaults slightly softer on protein unless user explicitly turned it up
  const defaultProtPerKg =
    mode === "everyday"
      ? Math.min(goalCfg.defaultProteinPerKg, 1.3)
      : goalCfg.defaultProteinPerKg;

  let proteinMultiplier = clamp(
    Number(profile.proteinPerKg) || defaultProtPerKg,
    0.83,
    2.6
  );
  if (mode === "everyday" && profile.proteinPerKg === DEFAULT_PROFILE.proteinPerKg) {
    proteinMultiplier = 1.25;
  }
  if (profile.macroStrategy === "high_protein") {
    proteinMultiplier = Math.max(proteinMultiplier, 2.2);
  }

  let proteinG = Math.round(effectiveWeightForProtein * proteinMultiplier);
  const maxProteinByCal = Math.floor((targetCalories * 0.45) / 4);
  if (proteinG > maxProteinByCal) {
    proteinG = maxProteinByCal;
    safetyNote =
      safetyNote ??
      "Protein capped at 45% of calories to keep balanced carb and fat energy.";
  }

  let fatRatio = 0.25;
  if (profile.macroStrategy === "low_carb") fatRatio = 0.34;
  if (profile.macroStrategy === "performance_carb") fatRatio = 0.2;
  if (profile.macroStrategy === "high_protein") fatRatio = 0.24;

  const minFatG = Math.round(weight * 0.6);
  let fatG = Math.max(minFatG, Math.round((targetCalories * fatRatio) / 9));

  const remainingForCarbsKcal = targetCalories - proteinG * 4 - fatG * 9;
  if (remainingForCarbsKcal < 200) {
    const minCarbKcal = profile.macroStrategy === "low_carb" ? 120 : 240;
    const availableFatKcal = Math.max(
      minFatG * 9,
      targetCalories - proteinG * 4 - minCarbKcal
    );
    fatG = Math.round(availableFatKcal / 9);
  }

  const carbsG = Math.max(
    20,
    Math.round((targetCalories - proteinG * 4 - fatG * 9) / 4)
  );
  targetCalories = proteinG * 4 + carbsG * 4 + fatG * 9;

  return {
    calories: targetCalories,
    proteinG,
    carbsG,
    fatG,
    ageGuardTriggered,
    safetyNote,
  };
}

/**
 * Calculates daily Calories, Protein, Carbs, Fat, Fiber, Water, and Gym Training/Rest targets.
 */
export function calculateTargets(profile: UserProfile): NutritionTargets {
  const weight = clamp(Number(profile.weightKg) || 70, 30, 300);
  const { bmr, formula } = calculateBMR(profile);
  const activity =
    ACTIVITY_MULTIPLIERS[profile.activityLevel] ?? ACTIVITY_MULTIPLIERS.moderate;
  const tdee = Math.round(bmr * activity.factor);
  const mode = profile.mode ?? "gym";
  const dayType: DayType = profile.dayType ?? "training";

  const active = computeDayTargetsForType(profile, tdee, dayType);
  const training =
    dayType === "training"
      ? active
      : computeDayTargetsForType(profile, tdee, "training");
  const rest =
    dayType === "rest"
      ? active
      : computeDayTargetsForType(profile, tdee, "rest");

  const totalMacroKcal = Math.max(
    1,
    active.proteinG * 4 + active.carbsG * 4 + active.fatG * 9
  );
  const calorieAdjustment = active.calories - tdee;
  const weeklyWeightDeltaKg = round1((calorieAdjustment * 7) / 7700);
  const fiberG = Math.max(25, Math.round((active.calories / 2000) * 30));
  const activityWaterBonus =
    profile.activityLevel === "athlete"
      ? 0.8
      : profile.activityLevel === "active"
        ? 0.5
        : profile.activityLevel === "moderate"
          ? 0.3
          : 0;
  const waterLiters = round1(weight * 0.035 + activityWaterBonus);
  const proteinPerMealG = Math.round(active.proteinG / 4);

  return {
    bmr,
    bmrFormula: formula,
    tdee,
    calorieAdjustment,
    calories: active.calories,
    proteinG: active.proteinG,
    carbsG: active.carbsG,
    fatG: active.fatG,
    fiberG,
    waterLiters,
    proteinPerMealG,
    proteinCalPct: Math.round(((active.proteinG * 4) / totalMacroKcal) * 100),
    carbsCalPct: Math.round(((active.carbsG * 4) / totalMacroKcal) * 100),
    fatCalPct: Math.round(((active.fatG * 9) / totalMacroKcal) * 100),
    weeklyWeightDeltaKg,
    mode,
    dayType,
    trainingDayCalories: training.calories,
    restDayCalories: rest.calories,
    ageGuardTriggered: active.ageGuardTriggered,
    safetyNote: active.safetyNote,
    medicalNotice: MEDICAL_DISCLAIMER,
  };
}

export function scaleMacros(per100g: MacroValues, grams: number): MacroValues {
  const ratio = Math.max(0, grams) / 100;
  return {
    calories: Math.round(per100g.calories * ratio),
    proteinG: round1(per100g.proteinG * ratio),
    carbsG: round1(per100g.carbsG * ratio),
    fatG: round1(per100g.fatG * ratio),
    fiberG: round1((per100g.fiberG || 0) * ratio),
  };
}

export function scaleMicronutrients(
  micros: MicronutrientsPer100g | undefined,
  grams: number
): MicronutrientsPer100g {
  if (!micros) return { ...EMPTY_MICROS };
  const ratio = Math.max(0, grams) / 100;
  const scaleNullable = (v: number | null | undefined, digits = 1): number | null => {
    if (v === null || v === undefined || !Number.isFinite(v)) return null;
    const factor = Math.pow(10, digits);
    return Math.round(v * ratio * factor) / factor;
  };
  return {
    fiberG: scaleNullable(micros.fiberG, 1),
    sugarG: scaleNullable(micros.sugarG, 1),
    sodiumMg: scaleNullable(micros.sodiumMg, 0),
    calciumMg: scaleNullable(micros.calciumMg, 1),
    ironMg: scaleNullable(micros.ironMg, 2),
    vitaminCMg: scaleNullable(micros.vitaminCMg, 1),
    vitaminB12Mcg: scaleNullable(micros.vitaminB12Mcg, 2),
  };
}

export function sumLogs(entries: FoodLogEntry[]): MacroValues {
  const raw = entries.reduce(
    (acc, item) => ({
      calories: acc.calories + item.calories,
      proteinG: acc.proteinG + item.proteinG,
      carbsG: acc.carbsG + item.carbsG,
      fatG: acc.fatG + item.fatG,
      fiberG: acc.fiberG + (item.fiberG || 0),
    }),
    { calories: 0, proteinG: 0, carbsG: 0, fatG: 0, fiberG: 0 }
  );

  return {
    calories: Math.round(raw.calories),
    proteinG: round1(raw.proteinG),
    carbsG: round1(raw.carbsG),
    fatG: round1(raw.fatG),
    fiberG: round1(raw.fiberG),
  };
}

export function sumMicronutrients(
  items: Array<{
    grams: number;
    fiberG?: number;
    microsPer100g?: MicronutrientsPer100g;
    micros?: MicronutrientsPer100g;
  }>
): {
  totals: MicronutrientsPer100g;
  unknownItemCount: number;
} {
  const keys: Array<keyof MicronutrientsPer100g> = [
    "fiberG",
    "sugarG",
    "sodiumMg",
    "calciumMg",
    "ironMg",
    "vitaminCMg",
    "vitaminB12Mcg",
  ];
  const sums: Record<keyof MicronutrientsPer100g, number> = {
    fiberG: 0,
    sugarG: 0,
    sodiumMg: 0,
    calciumMg: 0,
    ironMg: 0,
    vitaminCMg: 0,
    vitaminB12Mcg: 0,
  };
  const hasAny: Record<keyof MicronutrientsPer100g, boolean> = {
    fiberG: false,
    sugarG: false,
    sodiumMg: false,
    calciumMg: false,
    ironMg: false,
    vitaminCMg: false,
    vitaminB12Mcg: false,
  };

  let unknownItemCount = 0;

  for (const item of items) {
    const scaled =
      item.micros ??
      (item.microsPer100g
        ? scaleMicronutrients(item.microsPer100g, item.grams)
        : { ...EMPTY_MICROS, fiberG: item.fiberG ?? null });

    let itemHasUnknown = false;
    for (const k of keys) {
      const val = scaled[k];
      if (val !== null && val !== undefined && Number.isFinite(val)) {
        sums[k] += val;
        hasAny[k] = true;
      } else {
        itemHasUnknown = true;
      }
    }
    if (itemHasUnknown) unknownItemCount += 1;
  }

  return {
    totals: {
      fiberG: hasAny.fiberG ? round1(sums.fiberG) : null,
      sugarG: hasAny.sugarG ? round1(sums.sugarG) : null,
      sodiumMg: hasAny.sodiumMg ? Math.round(sums.sodiumMg) : null,
      calciumMg: hasAny.calciumMg ? round1(sums.calciumMg) : null,
      ironMg: hasAny.ironMg ? round2(sums.ironMg) : null,
      vitaminCMg: hasAny.vitaminCMg ? round1(sums.vitaminCMg) : null,
      vitaminB12Mcg: hasAny.vitaminB12Mcg ? round2(sums.vitaminB12Mcg) : null,
    },
    unknownItemCount,
  };
}

export function checkMacroEnergyConsistency(per100g: MacroValues): {
  computedCalories: number;
  discrepancyPct: number;
  isConsistent: boolean;
} {
  const computed = Math.round(
    per100g.proteinG * 4 + per100g.carbsG * 4 + per100g.fatG * 9
  );
  const base = Math.max(1, per100g.calories, computed);
  const discrepancyPct = Math.round(
    (Math.abs(per100g.calories - computed) / base) * 100
  );
  return {
    computedCalories: computed,
    discrepancyPct,
    isConsistent:
      discrepancyPct <= 15 || Math.abs(per100g.calories - computed) <= 20,
  };
}

export function getTodayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function shiftIsoDate(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(y, (m || 1) - 1, (d || 1) + days);
  const yy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, "0");
  const dd = String(dt.getDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

export function computeWeightTrend(entries: WeightEntry[]): {
  latestKg: number | null;
  delta7dKg: number | null;
  sorted: WeightEntry[];
} {
  const sorted = [...entries].sort((a, b) => a.date.localeCompare(b.date));
  if (sorted.length === 0) {
    return { latestKg: null, delta7dKg: null, sorted };
  }
  const latest = sorted[sorted.length - 1];
  const weekAgo = sorted.filter((e) => e.date < latest.date);
  const baseline =
    weekAgo.length >= 1
      ? weekAgo[Math.max(0, weekAgo.length - Math.min(7, weekAgo.length))]
      : null;

  return {
    latestKg: latest.weightKg,
    delta7dKg: baseline ? round1(latest.weightKg - baseline.weightKg) : null,
    sorted,
  };
}
