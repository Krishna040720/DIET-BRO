import { getDailyRda } from "./icmrRda.js";
import {
  calculateTargets,
  MEDICAL_DISCLAIMER,
  round1,
  sumMicronutrients,
} from "./nutritionEngine.js";
import type {
  MicronutrientsPer100g,
  NutrientVerdictRow,
  UserProfile,
  VerdictResponse,
} from "./types.js";

export interface VerdictInputItem {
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
}

function classifyAdequacy(
  amount: number | null,
  dailyNeed: number
): {
  percent: number | null;
  status: NutrientVerdictRow["status"];
} {
  if (amount === null || !Number.isFinite(amount)) {
    return { percent: null, status: "unknown" };
  }
  const pct = Math.round((amount / Math.max(0.1, dailyNeed)) * 100);
  if (pct >= 75) return { percent: pct, status: "covered" };
  if (pct >= 25) return { percent: pct, status: "moderate" };
  return { percent: pct, status: "low" };
}

function classifyUpperLimit(
  amount: number | null,
  limit: number
): {
  percent: number | null;
  status: NutrientVerdictRow["status"];
} {
  if (amount === null || !Number.isFinite(amount)) {
    return { percent: null, status: "unknown" };
  }
  const pct = Math.round((amount / Math.max(1, limit)) * 100);
  return {
    percent: pct,
    status: pct <= 100 ? "within_limit" : "above_limit",
  };
}

/**
 * Produces a plain-language, encouraging % of daily need verdict
 * for a single food, a scan result, or an entire day of logged meals.
 */
export function buildNutrientVerdict(params: {
  profile: UserProfile;
  scope: "food" | "scan" | "day";
  title: string;
  items: VerdictInputItem[];
}): VerdictResponse {
  const { profile, scope, title, items } = params;
  const targets = calculateTargets(profile);
  const rda = getDailyRda(
    profile.age,
    profile.sex,
    profile.weightKg,
    targets.calories
  );

  const totalCal = Math.round(items.reduce((s, i) => s + i.calories, 0));
  const totalP = round1(items.reduce((s, i) => s + i.proteinG, 0));
  const totalC = round1(items.reduce((s, i) => s + i.carbsG, 0));
  const totalF = round1(items.reduce((s, i) => s + i.fatG, 0));
  const { totals: microTotals, unknownItemCount } = sumMicronutrients(items);

  const hasEstimatedData = items.some((i) => Boolean(i.isEstimated));
  const fiberAmount =
    microTotals.fiberG !== null
      ? microTotals.fiberG
      : items.length > 0
        ? round1(items.reduce((s, i) => s + (i.fiberG || 0), 0))
        : null;

  const nutrients: NutrientVerdictRow[] = [
    (() => {
      const c = classifyAdequacy(totalCal, targets.calories);
      return {
        key: "calories",
        label: "Calories",
        amount: totalCal,
        unit: "kcal",
        dailyNeed: targets.calories,
        percentOfDaily: c.percent,
        isUpperLimit: false,
        status: c.status,
      };
    })(),
    (() => {
      const c = classifyAdequacy(totalP, targets.proteinG);
      return {
        key: "protein",
        label: "Protein",
        amount: totalP,
        unit: "g",
        dailyNeed: targets.proteinG,
        percentOfDaily: c.percent,
        isUpperLimit: false,
        status: c.status,
      };
    })(),
    (() => {
      const c = classifyAdequacy(totalC, targets.carbsG);
      return {
        key: "carbs",
        label: "Carbs",
        amount: totalC,
        unit: "g",
        dailyNeed: targets.carbsG,
        percentOfDaily: c.percent,
        isUpperLimit: false,
        status: c.status,
      };
    })(),
    (() => {
      const c = classifyAdequacy(totalF, targets.fatG);
      return {
        key: "fat",
        label: "Fats",
        amount: totalF,
        unit: "g",
        dailyNeed: targets.fatG,
        percentOfDaily: c.percent,
        isUpperLimit: false,
        status: c.status,
      };
    })(),
    (() => {
      const c = classifyAdequacy(fiberAmount, rda.fiberG);
      return {
        key: "fiber",
        label: "Fiber",
        amount: fiberAmount,
        unit: "g",
        dailyNeed: rda.fiberG,
        percentOfDaily: c.percent,
        isUpperLimit: false,
        status: c.status,
      };
    })(),
    (() => {
      const c = classifyUpperLimit(microTotals.sugarG, rda.sugarMaxG);
      return {
        key: "sugar",
        label: "Sugar (limit)",
        amount: microTotals.sugarG,
        unit: "g",
        dailyNeed: rda.sugarMaxG,
        percentOfDaily: c.percent,
        isUpperLimit: true,
        status: c.status,
      };
    })(),
    (() => {
      const c = classifyUpperLimit(microTotals.sodiumMg, rda.sodiumMaxMg);
      return {
        key: "sodium",
        label: "Sodium (limit)",
        amount: microTotals.sodiumMg,
        unit: "mg",
        dailyNeed: rda.sodiumMaxMg,
        percentOfDaily: c.percent,
        isUpperLimit: true,
        status: c.status,
      };
    })(),
    (() => {
      const c = classifyAdequacy(microTotals.calciumMg, rda.calciumMg);
      return {
        key: "calcium",
        label: "Calcium",
        amount: microTotals.calciumMg,
        unit: "mg",
        dailyNeed: rda.calciumMg,
        percentOfDaily: c.percent,
        isUpperLimit: false,
        status: c.status,
      };
    })(),
    (() => {
      const c = classifyAdequacy(microTotals.ironMg, rda.ironMg);
      return {
        key: "iron",
        label: "Iron",
        amount: microTotals.ironMg,
        unit: "mg",
        dailyNeed: rda.ironMg,
        percentOfDaily: c.percent,
        isUpperLimit: false,
        status: c.status,
      };
    })(),
    (() => {
      const c = classifyAdequacy(microTotals.vitaminCMg, rda.vitaminCMg);
      return {
        key: "vitaminC",
        label: "Vitamin C",
        amount: microTotals.vitaminCMg,
        unit: "mg",
        dailyNeed: rda.vitaminCMg,
        percentOfDaily: c.percent,
        isUpperLimit: false,
        status: c.status,
      };
    })(),
    (() => {
      const c = classifyAdequacy(microTotals.vitaminB12Mcg, rda.vitaminB12Mcg);
      return {
        key: "vitaminB12",
        label: "Vitamin B12",
        amount: microTotals.vitaminB12Mcg,
        unit: "mcg",
        dailyNeed: rda.vitaminB12Mcg,
        percentOfDaily: c.percent,
        isUpperLimit: false,
        status: c.status,
      };
    })(),
  ];

  const summary = buildPlainLanguageSummary(
    scope,
    items.length,
    nutrients,
    unknownItemCount
  );

  return {
    scope,
    title,
    summary,
    hasEstimatedData,
    estimateNotice: hasEstimatedData
      ? "Contains AI/photo estimated portions — marked as estimated/rough."
      : null,
    medicalNotice: MEDICAL_DISCLAIMER,
    unknownMicronutrientCount: unknownItemCount,
    nutrients,
  };
}

function buildPlainLanguageSummary(
  scope: "food" | "scan" | "day",
  itemCount: number,
  nutrients: NutrientVerdictRow[],
  unknownCount: number
): string {
  if (itemCount === 0) {
    return "Nothing logged yet today — scan or log a meal to see how it covers your daily nutrition.";
  }

  const protein = nutrients.find((n) => n.key === "protein");
  const fiber = nutrients.find((n) => n.key === "fiber");
  const highlights = nutrients
    .filter(
      (n) =>
        !n.isUpperLimit &&
        n.key !== "calories" &&
        n.key !== "fat" &&
        n.percentOfDaily !== null &&
        n.percentOfDaily >= 25
    )
    .sort((a, b) => (b.percentOfDaily ?? 0) - (a.percentOfDaily ?? 0))
    .slice(0, 2);

  const lowKeyNutrients = nutrients
    .filter(
      (n) =>
        !n.isUpperLimit &&
        ["protein", "fiber", "calcium", "iron", "vitaminC", "vitaminB12"].includes(
          n.key
        ) &&
        n.percentOfDaily !== null &&
        n.percentOfDaily < (scope === "day" ? 45 : 12)
    )
    .slice(0, 2);

  const parts: string[] = [];
  if (highlights.length > 0) {
    const desc = highlights
      .map((h) => `about ${h.percentOfDaily}% of your ${h.label.toLowerCase()}`)
      .join(" and ");
    parts.push(`Covers ${desc}`);
  } else if (protein?.percentOfDaily !== null && protein) {
    parts.push(
      `Covers about ${protein.percentOfDaily}% of your daily protein`
    );
  }

  if (lowKeyNutrients.length > 0) {
    parts.push(
      `light on ${lowKeyNutrients.map((l) => l.label.toLowerCase()).join(" & ")}`
    );
  } else if (fiber && fiber.percentOfDaily !== null && fiber.percentOfDaily < 20) {
    parts.push("low on fiber");
  }

  const sodium = nutrients.find((n) => n.key === "sodium");
  if (sodium?.status === "above_limit") {
    parts.push("sodium is above the 2,000 mg daily guide");
  }

  if (parts.length === 0) {
    parts.push("Balanced contribution toward your daily targets");
  }

  let text = parts.join(", ") + ".";
  if (unknownCount > 0) {
    text += " Some items had unpublished micronutrient values (kept blank rather than guessed).";
  }
  return text;
}
