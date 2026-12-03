import type { FoodCategory, ServingUnit } from "./types.js";

export type IndianPortionUnitId =
  | "katori"
  | "roti"
  | "glass"
  | "chammach"
  | "plate";

export interface IndianPortionUnitDef {
  id: IndianPortionUnitId;
  label: string;
  hindiHint: string;
  gramsPerUnit: number;
  defaultSteps: number[];
}

export const INDIAN_PORTION_UNITS: Record<
  IndianPortionUnitId,
  IndianPortionUnitDef
> = {
  katori: {
    id: "katori",
    label: "Katori (150g)",
    hindiHint: "1 katori ≈ 150 ml bowl",
    gramsPerUnit: 150,
    defaultSteps: [0.5, 1, 1.5, 2],
  },
  roti: {
    id: "roti",
    label: "Roti / Piece (35g)",
    hindiHint: "1 medium phulka ≈ 35g",
    gramsPerUnit: 35,
    defaultSteps: [1, 2, 3, 4],
  },
  glass: {
    id: "glass",
    label: "Glass (250g)",
    hindiHint: "1 standard glass ≈ 250 ml",
    gramsPerUnit: 250,
    defaultSteps: [0.5, 1, 1.5],
  },
  chammach: {
    id: "chammach",
    label: "Chammach / Tsp (5g)",
    hindiHint: "1 small spoon ≈ 5g",
    gramsPerUnit: 5,
    defaultSteps: [1, 2, 3],
  },
  plate: {
    id: "plate",
    label: "Plate (250g)",
    hindiHint: "1 regular plate ≈ 250g",
    gramsPerUnit: 250,
    defaultSteps: [0.5, 1, 1.5],
  },
};

export function convertIndianUnitToGrams(
  unit: IndianPortionUnitId,
  count: number
): number {
  const def = INDIAN_PORTION_UNITS[unit];
  return Math.max(1, Math.round(def.gramsPerUnit * Math.max(0.25, count)));
}

/**
 * Returns relevant Indian household portion presets (katori, roti, glass, chammach, plate)
 * tailored to the food's category/name, deduplicated against existing serving grams.
 */
export function getContextualIndianServings(
  foodName: string,
  category?: FoodCategory,
  existing: ServingUnit[] = []
): ServingUnit[] {
  const lower = foodName.toLowerCase();
  const candidates: ServingUnit[] = [];

  if (lower.includes("roti") || lower.includes("chapati") || lower.includes("phulka")) {
    candidates.push(
      { label: "1 roti (35g)", grams: 35 },
      { label: "2 rotis (70g)", grams: 70 },
      { label: "3 rotis (105g)", grams: 105 }
    );
  } else if (
    category === "beverage" ||
    category === "dairy" && lower.includes("milk") ||
    lower.includes("chaas") ||
    lower.includes("chai") ||
    lower.includes("lassi")
  ) {
    candidates.push(
      { label: "1/2 glass (125ml)", grams: 125 },
      { label: "1 glass (250ml)", grams: 250 }
    );
  } else if (
    category === "fats_nuts" &&
    (lower.includes("oil") || lower.includes("ghee") || lower.includes("butter") || lower.includes("honey"))
  ) {
    candidates.push(
      { label: "1 chammach / tsp (5g)", grams: 5 },
      { label: "1 tbsp (15g)", grams: 15 }
    );
  } else if (
    category === "indian_meal" ||
    lower.includes("dal") ||
    lower.includes("rice") ||
    lower.includes("curd") ||
    lower.includes("dahi") ||
    lower.includes("sabzi") ||
    lower.includes("rajma") ||
    lower.includes("chole") ||
    lower.includes("poha") ||
    lower.includes("upma") ||
    lower.includes("khichdi")
  ) {
    candidates.push(
      { label: "1/2 katori (75g)", grams: 75 },
      { label: "1 katori (150g)", grams: 150 },
      { label: "1.5 katori (225g)", grams: 225 },
      { label: "1 plate (250g)", grams: 250 }
    );
  }

  const seenGrams = new Set(existing.map((s) => s.grams));
  const merged = [...existing];
  for (const c of candidates) {
    if (!seenGrams.has(c.grams)) {
      seenGrams.add(c.grams);
      merged.push(c);
    }
  }
  return merged;
}
