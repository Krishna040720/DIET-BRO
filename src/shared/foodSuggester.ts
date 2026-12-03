import { filterFoodsByDiet, VERIFIED_FOOD_DATABASE } from "./foodDatabase.js";
import { round1, scaleMacros } from "./nutritionEngine.js";
import type {
  DietPreference,
  FoodItem,
  MacroValues,
  NutritionTargets,
  SuggestionItem,
} from "./types.js";

export type SuggestionFilter =
  | "all"
  | "indian"
  | "high_protein"
  | "combos"
  | "quick";

function computeFitScore(
  rem: { calories: number; proteinG: number; carbsG: number; fatG: number },
  cand: MacroValues
): number {
  const calErr =
    rem.calories > 40
      ? Math.abs(cand.calories - Math.min(rem.calories, 650)) /
        Math.max(120, Math.min(rem.calories, 650))
      : cand.calories / 250;

  const protTarget = Math.max(0, Math.min(rem.proteinG, 55));
  const protCov =
    protTarget > 5
      ? Math.min(1.15, cand.proteinG / protTarget)
      : cand.proteinG > 0
        ? 0.8
        : 0.3;

  const carbTarget = Math.max(0, Math.min(rem.carbsG, 75));
  const carbCov =
    carbTarget > 8
      ? Math.min(1.15, cand.carbsG / carbTarget)
      : rem.carbsG <= 8 && cand.carbsG > 25
        ? 0.2
        : 0.75;

  // Penalize overflowing remaining calories or fat heavily
  const calOverflowPenalty =
    rem.calories > 0 && cand.calories > rem.calories * 1.15 ? 0.35 : 0;
  const fatOverflowPenalty =
    rem.fatG >= 0 && cand.fatG > Math.max(12, rem.fatG * 1.25) ? 0.2 : 0;

  const score =
    100 *
    (0.42 * (1 - Math.min(1, calErr)) +
      0.34 * (1 - Math.abs(1 - protCov)) +
      0.24 * (1 - Math.abs(1 - carbCov)) -
      calOverflowPenalty -
      fatOverflowPenalty);

  return Math.round(Math.max(20, Math.min(99, score)));
}

function chooseBestGrams(
  food: FoodItem,
  rem: { calories: number; proteinG: number; carbsG: number; fatG: number }
): { grams: number; servingHint: string } {
  const maxCalBudget = Math.max(80, Math.min(rem.calories, 550));
  const defaultServing = food.servings[0]?.grams ?? 100;

  // Pick grams aiming at protein or carb deficit without blowing remaining calories
  let targetGrams = defaultServing;
  if (food.per100g.calories > 15) {
    const gramsForCal = (maxCalBudget / food.per100g.calories) * 100;
    const gramsForProt =
      rem.proteinG > 8 && food.per100g.proteinG >= 10
        ? (Math.min(rem.proteinG, 45) / food.per100g.proteinG) * 100
        : gramsForCal;
    const gramsForCarb =
      rem.carbsG > 12 &&
      food.per100g.carbsG >= 18 &&
      food.per100g.proteinG < 12
        ? (Math.min(rem.carbsG, 65) / food.per100g.carbsG) * 100
        : gramsForCal;

    const rawIdeal = Math.min(
      gramsForCal,
      Math.max(defaultServing * 0.6, Math.min(gramsForProt, gramsForCarb))
    );

    const minG = Math.max(12, Math.round(defaultServing * 0.5));
    const maxG = Math.min(350, Math.max(defaultServing * 2.5, 250));
    targetGrams = Math.round(Math.max(minG, Math.min(maxG, rawIdeal)) / 5) * 5;
  }

  // Match friendly serving hint if close
  const exactServing = food.servings.find(
    (s) => Math.abs(s.grams - targetGrams) <= Math.max(5, s.grams * 0.12)
  );
  const servingHint = exactServing
    ? exactServing.label
    : `${targetGrams}g`;

  return { grams: targetGrams, servingHint };
}

/**
 * Generates tailored single foods and 2-food smart combo meals to finish
 * the user's remaining Calories, Protein, and Carbs for the day.
 */
export function suggestFoodsForGoal(params: {
  targets: NutritionTargets;
  consumed: MacroValues;
  dietPreference: DietPreference;
  customFoods?: FoodItem[];
  filter?: SuggestionFilter;
}): {
  remaining: {
    calories: number;
    proteinG: number;
    carbsG: number;
    fatG: number;
  };
  statusSummary: string;
  suggestions: SuggestionItem[];
} {
  const { targets, consumed, dietPreference, customFoods = [], filter = "all" } =
    params;

  const rem = {
    calories: Math.round(targets.calories - consumed.calories),
    proteinG: round1(targets.proteinG - consumed.proteinG),
    carbsG: round1(targets.carbsG - consumed.carbsG),
    fatG: round1(targets.fatG - consumed.fatG),
  };

  // Edge case: Daily calories already reached or exceeded
  if (rem.calories <= 60) {
    const needsProtein = rem.proteinG >= 12;
    const statusSummary = needsProtein
      ? `Calorie target reached (${rem.calories} kcal left), still ${rem.proteinG}g short on protein — pick ultra-lean protein or zero-cal hydration.`
      : `Daily calorie & macro goals are essentially complete! Stick to light hydration or high-volume veggies if hungry.`;

    const pool = filterFoodsByDiet(
      [...customFoods, ...VERIFIED_FOOD_DATABASE],
      dietPreference
    );
    const leanRecoveryIds = needsProtein
      ? ["whey-isolate", "egg-whites-cooked", "plant-protein-powder", "greek-yogurt-plain", "tuna-water-canned", "chaas-buttermilk"]
      : ["cucumber-salad", "black-coffee", "chaas-buttermilk", "broccoli-steamed"];

    const quickFoods = pool
      .filter((f) => leanRecoveryIds.includes(f.id))
      .map((food) => {
        const baseG = food.servings[0]?.grams ?? 100;
        let grams = baseG;
        if (needsProtein && food.per100g.proteinG >= 9) {
          const idealG = Math.round(((Math.min(rem.proteinG, 35) / food.per100g.proteinG) * 100) / 5) * 5;
          grams = Math.max(baseG, Math.min(260, idealG));
        }
        const macros = scaleMacros(food.per100g, grams);
        const proteinPerCal = macros.proteinG / Math.max(1, macros.calories);
        return {
          id: `finish-${food.id}`,
          title: food.name,
          subtitle: `${grams}g`,
          tag: needsProtein ? "Ultra-Lean Protein" : "Low-Cal Volume",
          fitScore: needsProtein
            ? Math.min(98, Math.round(70 + proteinPerCal * 120))
            : 95,
          items: [
            {
              food,
              grams,
              servingHint: `${grams}g`,
              macros,
            },
          ],
          totals: macros,
          reason: needsProtein
            ? `High protein-per-calorie (${macros.proteinG}g P in only ${macros.calories} kcal) to top up protein without a big calorie surplus.`
            : `Virtually zero-calorie volume & hydration to keep you satisfied on budget.`,
        };
      })
      .sort((a, b) => b.fitScore - a.fitScore)
      .slice(0, 4);

    return { remaining: rem, statusSummary, suggestions: quickFoods };
  }

  let statusSummary = "";
  if (rem.proteinG >= 25 && rem.carbsG >= 25) {
    statusSummary = `Balanced meal window: ${rem.calories} kcal left needing +${rem.proteinG}g protein and +${rem.carbsG}g carbs.`;
  } else if (rem.proteinG >= 20 && rem.carbsG < 20) {
    statusSummary = `Protein focus: +${rem.proteinG}g protein left with ${rem.calories} kcal and tight carbs (${Math.max(0, rem.carbsG)}g).`;
  } else if (rem.carbsG >= 25 && rem.proteinG < 18) {
    statusSummary = `Carb & energy window: +${rem.carbsG}g carbs left inside ${rem.calories} kcal.`;
  } else {
    statusSummary = `Close to target: ${rem.calories} kcal, ${Math.max(0, rem.proteinG)}g protein, ${Math.max(0, rem.carbsG)}g carbs remaining.`;
  }

  // Exclude pure cooking oils/ghee from direct food suggestions
  const allPool = filterFoodsByDiet(
    [...customFoods, ...VERIFIED_FOOD_DATABASE],
    dietPreference
  ).filter(
    (f) =>
      f.id !== "cooking-oil" &&
      f.id !== "ghee-butter" &&
      f.id !== "honey-raw" &&
      f.id !== "black-coffee"
  );

  const filteredPool = allPool.filter((f) => {
    if (filter === "indian") return f.cuisine === "indian";
    if (filter === "high_protein") return f.per100g.proteinG >= 12;
    if (filter === "quick")
      return f.state !== "raw" || f.category === "fruit_veg" || f.category === "supplement" || f.id === "oats-rolled-dry";
    return true;
  });

  const activePool = filteredPool.length >= 4 ? filteredPool : allPool;

  // 1) Score Single Foods
  const singleSuggestions: SuggestionItem[] = activePool
    .map((food) => {
      const { grams, servingHint } = chooseBestGrams(food, rem);
      const macros = scaleMacros(food.per100g, grams);
      const fitScore = computeFitScore(rem, macros);

      const tags: string[] = [];
      if (food.per100g.proteinG >= 18) tags.push("Protein Dense");
      else if (food.per100g.carbsG >= 20 && food.per100g.proteinG < 10)
        tags.push("Clean Carbs");
      else tags.push("Balanced");
      if (food.cuisine === "indian") tags.push("Indian");

      return {
        id: `single-${food.id}`,
        title: food.name,
        subtitle: `${servingHint} (${grams}g)`,
        tag: tags.join(" · "),
        fitScore,
        items: [{ food, grams, servingHint, macros }],
        totals: macros,
        reason: `Delivers ${macros.proteinG}g protein & ${macros.carbsG}g carbs in ${macros.calories} kcal toward your remaining goal.`,
      };
    })
    .sort((a, b) => b.fitScore - a.fitScore)
    .slice(0, filter === "combos" ? 0 : 8);

  // 2) Build Smart 2-Food Goal-Completion Combos when calories >= 260
  const comboSuggestions: SuggestionItem[] = [];
  if (rem.calories >= 240) {
    const proteinSources = allPool.filter(
      (f) => f.per100g.proteinG >= 12 && (filter !== "indian" || f.cuisine === "indian" || f.category === "supplement" || f.id === "egg-whole-boiled")
    );
    const carbSources = allPool.filter(
      (f) =>
        f.per100g.carbsG >= 14 &&
        f.per100g.proteinG < 15 &&
        (filter !== "indian" || f.cuisine === "indian" || f.id === "banana-ripe" || f.id === "oats-rolled-dry")
    );

    const seenPairs = new Set<string>();
    for (const pFood of proteinSources.slice(0, 7)) {
      for (const cFood of carbSources.slice(0, 7)) {
        if (pFood.id === cFood.id) continue;
        const pairKey = `${pFood.id}+${cFood.id}`;
        if (seenPairs.has(pairKey)) continue;
        seenPairs.add(pairKey);

        // Size protein item to cover ~70% of remaining protein (up to 45g)
        const desiredP = Math.max(14, Math.min(rem.proteinG, 45));
        const rawPGrams =
          pFood.per100g.proteinG > 0
            ? (desiredP / pFood.per100g.proteinG) * 100
            : pFood.servings[0]?.grams ?? 100;
        const pGrams =
          Math.round(
            Math.max(
              pFood.servings[0]?.grams ? pFood.servings[0].grams * 0.7 : 30,
              Math.min(220, rawPGrams)
            ) / 5
          ) * 5;
        const pMacros = scaleMacros(pFood.per100g, pGrams);

        const calLeftAfterP = Math.max(60, Math.min(rem.calories, 700) - pMacros.calories);
        const carbLeftAfterP = Math.max(10, rem.carbsG - pMacros.carbsG);

        const rawCGramsFromCarb =
          cFood.per100g.carbsG > 0
            ? (carbLeftAfterP / cFood.per100g.carbsG) * 100
            : cFood.servings[0]?.grams ?? 100;
        const rawCGramsFromCal =
          cFood.per100g.calories > 0
            ? (calLeftAfterP / cFood.per100g.calories) * 100
            : 100;

        const cGrams =
          Math.round(
            Math.max(
              30,
              Math.min(280, Math.min(rawCGramsFromCarb, rawCGramsFromCal))
            ) / 5
          ) * 5;
        const cMacros = scaleMacros(cFood.per100g, cGrams);

        const totals: MacroValues = {
          calories: pMacros.calories + cMacros.calories,
          proteinG: round1(pMacros.proteinG + cMacros.proteinG),
          carbsG: round1(pMacros.carbsG + cMacros.carbsG),
          fatG: round1(pMacros.fatG + cMacros.fatG),
          fiberG: round1(pMacros.fiberG + cMacros.fiberG),
        };

        if (totals.calories > rem.calories * 1.15) continue;

        const fitScore = computeFitScore(rem, totals);
        if (fitScore >= 60) {
          comboSuggestions.push({
            id: `combo-${pFood.id}-${cFood.id}`,
            title: `${pFood.name.split("(")[0].trim()} + ${cFood.name.split("(")[0].trim()}`,
            subtitle: `${pGrams}g + ${cGrams}g smart portioned plate`,
            tag: "Goal-Fit Combo",
            fitScore,
            items: [
              {
                food: pFood,
                grams: pGrams,
                servingHint: `${pGrams}g`,
                macros: pMacros,
              },
              {
                food: cFood,
                grams: cGrams,
                servingHint: `${cGrams}g`,
                macros: cMacros,
              },
            ],
            totals,
            reason: `Portion-sized together to hit ${totals.calories} kcal (${totals.proteinG}g protein, ${totals.carbsG}g carbs) with ${fitScore}% macro match.`,
          });
        }
      }
    }
  }

  comboSuggestions.sort((a, b) => b.fitScore - a.fitScore);
  const topCombos = comboSuggestions.slice(0, filter === "combos" ? 8 : 4);

  const combined =
    filter === "combos"
      ? topCombos
      : [...topCombos, ...singleSuggestions].sort(
          (a, b) => b.fitScore - a.fitScore
        );

  return {
    remaining: rem,
    statusSummary,
    suggestions: combined.slice(0, 10),
  };
}
