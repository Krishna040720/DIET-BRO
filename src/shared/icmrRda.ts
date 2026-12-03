/**
 * Indian Recommended Dietary Allowances (RDA) & Safe/Adequate Intakes by Age and Sex.
 *
 * Authoritative Sources:
 * 1. ICMR-NIN (2020). "Nutrient Requirements for Indians — Recommended Dietary Allowances
 *    (RDA) and Estimated Average Requirements (EAR)", Indian Council of Medical Research,
 *    National Institute of Nutrition, Hyderabad.
 *    - Calcium: 1000 mg/d (adults & 13–15y teens), 1050 mg/d (16–17y teens),
 *      1200 mg/d (postmenopausal women >= 51y).
 *    - Iron: 19 mg/d (adult men 18+ & women 51+), 29 mg/d (adult women 18–50),
 *      17.6 mg/d (boys 16–17), 14.2 mg/d (girls 16–17), 22 mg/d (boys 13–15), 30 mg/d (girls 13–15).
 *    - Vitamin C: 80 mg/d (men 18+), 65 mg/d (women 18+), 85 mg/d (boys 16–17),
 *      70 mg/d (girls 16–17), 60 mg/d (boys 13–15), 55 mg/d (girls 13–15).
 *    - Vitamin B12: 2.2 mcg/d (adults & boys 16–17), 2.5 mcg/d (girls 16–17 & teens 13–15).
 *    - Sodium (Safe Intake Upper Limit): 2000 mg/d (~5g salt/day).
 *    - Dietary Fiber: ~30 g per 2000 kcal (~15 g/1000 kcal).
 * 2. ICMR-NIN (2024). "Dietary Guidelines for Indians", National Institute of Nutrition.
 *    - Free / Added Sugars: <5% of total daily energy (e.g. <= 25g/d at 2000 kcal).
 *    - Baseline Protein RDA: 0.83 g/kg body weight/day for healthy adults.
 */

import type { Sex } from "./types.js";

export interface DailyRdaProfile {
  source: string;
  ageBracket: "13-15" | "16-17" | "18-50" | "51+";
  proteinBaselineG: number;
  fiberG: number;
  sugarMaxG: number;
  sodiumMaxMg: number;
  calciumMg: number;
  ironMg: number;
  vitaminCMg: number;
  vitaminB12Mcg: number;
}

export function getDailyRda(
  age: number,
  sex: Sex,
  weightKg = 65,
  targetCalories = 2000
): DailyRdaProfile {
  const safeAge = Math.max(13, Math.min(100, Math.round(age || 25)));
  const cal = Math.max(1200, targetCalories || 2000);
  const fiberG = Math.max(25, Math.round((cal / 2000) * 30));
  const sugarMaxG = Math.max(15, Math.round((cal * 0.05) / 4));
  const proteinBaselineG = Math.round(Math.max(30, weightKg * 0.83));

  if (safeAge <= 15) {
    return {
      source: "ICMR-NIN 2020 / 2024",
      ageBracket: "13-15",
      proteinBaselineG,
      fiberG,
      sugarMaxG,
      sodiumMaxMg: 2000,
      calciumMg: 1000,
      ironMg: sex === "male" ? 22 : 30,
      vitaminCMg: sex === "male" ? 60 : 55,
      vitaminB12Mcg: 2.5,
    };
  }

  if (safeAge <= 17) {
    return {
      source: "ICMR-NIN 2020 / 2024",
      ageBracket: "16-17",
      proteinBaselineG,
      fiberG,
      sugarMaxG,
      sodiumMaxMg: 2000,
      calciumMg: 1050,
      ironMg: sex === "male" ? 17.6 : 14.2,
      vitaminCMg: sex === "male" ? 85 : 70,
      vitaminB12Mcg: sex === "male" ? 2.2 : 2.5,
    };
  }

  if (safeAge >= 51) {
    return {
      source: "ICMR-NIN 2020 / 2024",
      ageBracket: "51+",
      proteinBaselineG,
      fiberG,
      sugarMaxG,
      sodiumMaxMg: 2000,
      calciumMg: sex === "female" ? 1200 : 1000,
      ironMg: 19,
      vitaminCMg: sex === "male" ? 80 : 65,
      vitaminB12Mcg: 2.2,
    };
  }

  return {
    source: "ICMR-NIN 2020 / 2024",
    ageBracket: "18-50",
    proteinBaselineG,
    fiberG,
    sugarMaxG,
    sodiumMaxMg: 2000,
    calciumMg: 1000,
    ironMg: sex === "male" ? 19 : 29,
    vitaminCMg: sex === "male" ? 80 : 65,
    vitaminB12Mcg: 2.2,
  };
}
