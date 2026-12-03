import { GoogleGenAI, type Interactions } from "@google/genai";
import crypto from "node:crypto";
import { z } from "zod";
import { matchVerifiedFood } from "../src/shared/foodDatabase.js";
import {
  checkMacroEnergyConsistency,
  EMPTY_MICROS,
  round1,
} from "../src/shared/nutritionEngine.js";
import type {
  AiMealIdea,
  DietPreference,
  FoodItem,
  MacroValues,
  MicronutrientsPer100g,
  PlateReference,
  ScanResult,
  ScannedComponent,
  UserProfile,
} from "../src/shared/types.js";

export const DEFAULT_GEMINI_RETRY_DELAYS_MS = [1000, 3000, 7000] as const;

export const FRIENDLY_SCANNER_BUSY_MESSAGE =
  "The scanner is busy right now. Try again in a minute, or log this food by search.";

export const FRIENDLY_SCANNER_AUTH_MESSAGE =
  "The scanner could not connect with the configured API key. Check your key in Settings, or log this food by search.";

export const FRIENDLY_SCANNER_CONFIG_MESSAGE =
  "The scanner model is not configured on the server. Add GEMINI_MODEL in .env, or log this food by search.";

export const FRIENDLY_SCANNER_FAILED_MESSAGE =
  "Could not read that scan right now. Try again in a minute, or log this food by search.";

export type GeminiScanErrorCode =
  | "SCANNER_BUSY"
  | "SCANNER_AUTH"
  | "SCANNER_CONFIG"
  | "SCANNER_FAILED";

export class GeminiScanError extends Error {
  readonly publicMessage: string;
  readonly statusCode: number;
  readonly code: GeminiScanErrorCode;
  readonly causeError?: unknown;

  constructor(opts: {
    publicMessage: string;
    statusCode: number;
    code: GeminiScanErrorCode;
    causeError?: unknown;
  }) {
    super(opts.publicMessage);
    this.name = "GeminiScanError";
    this.publicMessage = opts.publicMessage;
    this.statusCode = opts.statusCode;
    this.code = opts.code;
    this.causeError = opts.causeError;
  }
}

const RETRYABLE_ERROR_CODES = new Set([
  "unavailable",
  "resource_exhausted",
  "service_unavailable",
  "rate_limit_exceeded",
  "quota_exceeded",
  "too_many_requests",
]);

const AUTH_ERROR_CODES = new Set([
  "authentication",
  "permission_denied",
  "unauthenticated",
]);

function inspectErrorSignals(
  err: unknown,
  visited = new Set<unknown>(),
  depth = 0
): { retryable: boolean; auth: boolean } {
  if (!err || depth > 4) return { retryable: false, auth: false };
  if (err instanceof SyntaxError || err instanceof z.ZodError) {
    return { retryable: false, auth: false };
  }

  if (typeof err === "object") {
    if (visited.has(err)) return { retryable: false, auth: false };
    visited.add(err);

    const rec = err as Record<string, unknown>;
    const nestedErr =
      rec.error && typeof rec.error === "object"
        ? (rec.error as Record<string, unknown>)
        : undefined;

    const statusCandidates = [
      rec.status,
      rec.statusCode,
      rec.code,
      nestedErr?.code,
      nestedErr?.status,
    ];
    for (const candidate of statusCandidates) {
      const n = Number(candidate);
      if (n === 503 || n === 429) return { retryable: true, auth: false };
      if (n === 401 || n === 403) return { retryable: false, auth: true };
      if (typeof candidate === "string") {
        const lower = candidate.trim().toLowerCase();
        if (RETRYABLE_ERROR_CODES.has(lower)) {
          return { retryable: true, auth: false };
        }
        if (AUTH_ERROR_CODES.has(lower)) {
          return { retryable: false, auth: true };
        }
      }
    }

    const textParts = [rec.message, rec.body, nestedErr?.message]
      .filter((v): v is string => typeof v === "string")
      .join(" ")
      .toLowerCase();

    if (
      /\b(503|429)\b/.test(textParts) ||
      textParts.includes("high demand") ||
      textParts.includes("service unavailable") ||
      textParts.includes("resource exhausted") ||
      textParts.includes("rate limit") ||
      textParts.includes("too many requests") ||
      textParts.includes("temporarily overloaded")
    ) {
      return { retryable: true, auth: false };
    }

    if (
      textParts.includes("api key not valid") ||
      textParts.includes("api_key_invalid")
    ) {
      return { retryable: false, auth: true };
    }

    if (rec.cause) {
      return inspectErrorSignals(rec.cause, visited, depth + 1);
    }
  } else if (typeof err === "string") {
    const lower = err.toLowerCase();
    if (
      /\b(503|429)\b/.test(lower) ||
      lower.includes("high demand") ||
      lower.includes("service unavailable")
    ) {
      return { retryable: true, auth: false };
    }
  }

  return { retryable: false, auth: false };
}

export function isRetryableGeminiError(err: unknown): boolean {
  return inspectErrorSignals(err).retryable;
}

export function mapToPublicGeminiError(
  err: unknown,
  fallbackMessage = FRIENDLY_SCANNER_FAILED_MESSAGE
): { statusCode: number; publicMessage: string; code: GeminiScanErrorCode } {
  if (err instanceof GeminiScanError) {
    return {
      statusCode: err.statusCode,
      publicMessage: err.publicMessage,
      code: err.code,
    };
  }
  const signals = inspectErrorSignals(err);
  if (signals.retryable) {
    return {
      statusCode: 503,
      publicMessage: FRIENDLY_SCANNER_BUSY_MESSAGE,
      code: "SCANNER_BUSY",
    };
  }
  if (signals.auth) {
    return {
      statusCode: 400,
      publicMessage: FRIENDLY_SCANNER_AUTH_MESSAGE,
      code: "SCANNER_AUTH",
    };
  }
  return {
    statusCode: 502,
    publicMessage: fallbackMessage,
    code: "SCANNER_FAILED",
  };
}

export interface RetryAndFallbackOptions<T> {
  primaryModel: string;
  fallbackModel?: string;
  invokeModel: (model: string) => Promise<T>;
  retryDelaysMs?: readonly number[];
  sleep?: (ms: number) => Promise<void>;
  logger?: Pick<Console, "warn" | "error">;
  operationName?: string;
}

/**
 * Retries 503/429 transient errors on the primary model with backoff (1s, 3s, 7s),
 * switches once to the configured backup model, and raises a safe public error on exhaustion.
 */
export async function executeWithRetryAndFallback<T>(
  options: RetryAndFallbackOptions<T>
): Promise<T> {
  const primary = options.primaryModel.trim();
  const fallback = (options.fallbackModel || "").trim();
  const delays = options.retryDelaysMs ?? DEFAULT_GEMINI_RETRY_DELAYS_MS;
  const sleep =
    options.sleep ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const logger = options.logger ?? console;
  const op = options.operationName || "gemini-scan";

  if (!primary) {
    logger.error(`[${op}] GEMINI_MODEL is not configured in .env.`);
    throw new GeminiScanError({
      publicMessage: FRIENDLY_SCANNER_CONFIG_MESSAGE,
      statusCode: 500,
      code: "SCANNER_CONFIG",
    });
  }

  let lastError: unknown;
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    try {
      return await options.invokeModel(primary);
    } catch (err) {
      lastError = err;
      const signals = inspectErrorSignals(err);
      if (!signals.retryable) {
        logger.error(`[${op}] Non-retryable Gemini error on ${primary}:`, err);
        throw new GeminiScanError({
          publicMessage: signals.auth
            ? FRIENDLY_SCANNER_AUTH_MESSAGE
            : FRIENDLY_SCANNER_FAILED_MESSAGE,
          statusCode: signals.auth ? 400 : 502,
          code: signals.auth ? "SCANNER_AUTH" : "SCANNER_FAILED",
          causeError: err,
        });
      }

      if (attempt < delays.length) {
        const waitMs = delays[attempt];
        logger.warn(
          `[${op}] Model "${primary}" returned 503/429 (attempt ${attempt + 1}/${delays.length + 1}); retrying in ${waitMs}ms.`,
          err
        );
        await sleep(waitMs);
      } else {
        logger.warn(
          `[${op}] Model "${primary}" still failing after ${delays.length} retries:`,
          err
        );
      }
    }
  }

  if (fallback && fallback !== primary) {
    logger.warn(
      `[${op}] Switching from "${primary}" to backup model "${fallback}".`
    );
    try {
      return await options.invokeModel(fallback);
    } catch (fallbackErr) {
      logger.error(
        `[${op}] Backup model "${fallback}" also failed after primary "${primary}" exhaustion:`,
        fallbackErr
      );
      const signals = inspectErrorSignals(fallbackErr);
      throw new GeminiScanError({
        publicMessage: signals.auth
          ? FRIENDLY_SCANNER_AUTH_MESSAGE
          : FRIENDLY_SCANNER_BUSY_MESSAGE,
        statusCode: signals.auth ? 400 : 503,
        code: signals.auth ? "SCANNER_AUTH" : "SCANNER_BUSY",
        causeError: fallbackErr,
      });
    }
  }

  logger.error(
    `[${op}] Exhausted retries on "${primary}" with no distinct GEMINI_FALLBACK_MODEL configured:`,
    lastError
  );
  throw new GeminiScanError({
    publicMessage: FRIENDLY_SCANNER_BUSY_MESSAGE,
    statusCode: 503,
    code: "SCANNER_BUSY",
    causeError: lastError,
  });
}

type ModelInteractionParams =
  Interactions.InteractionCreateParams.CreateModelInteractionParamsNonStreaming;

async function runGeminiJsonInteraction<T>(params: {
  apiKey: string;
  primaryModel: string;
  fallbackModel?: string;
  operationName: string;
  buildRequest: (model: string) => ModelInteractionParams;
  schema: z.ZodType<T>;
  emptyErrorMessage: string;
}): Promise<T> {
  const client = new GoogleGenAI({ apiKey: params.apiKey });
  return executeWithRetryAndFallback({
    primaryModel: params.primaryModel,
    fallbackModel: params.fallbackModel,
    operationName: params.operationName,
    invokeModel: async (activeModel) => {
      const interaction = await client.interactions.create(
        params.buildRequest(activeModel),
        { maxRetries: 0 }
      );
      if (!interaction.output_text) {
        throw new Error(params.emptyErrorMessage);
      }
      return params.schema.parse(JSON.parse(interaction.output_text));
    },
  });
}

const PLATE_CONTEXT_HINTS: Record<PlateReference, string> = {
  auto: "Use natural visual cues (utensils, hand, bowl, plate rim) to gauge volume and density.",
  standard_plate_26cm:
    "Reference scale: standard 26 cm (10.2 inch) dinner plate. Calibrate diameters and pile heights strictly against a 26 cm plate.",
  small_plate_20cm:
    "Reference scale: small 20 cm (8 inch) side/quarter plate. Do NOT overestimate portions as a full dinner plate.",
  bowl_katori:
    "Reference scale: standard Indian katori (~150 ml) or small cereal bowl (~300 ml). Estimate liquid/semi-solid density realistically.",
  kitchen_scale:
    "The photo may show a digital kitchen scale or measured portions — read any visible weight display on the scale first as ground truth!",
};

const FoodScanJsonSchema = {
  type: "object",
  properties: {
    dish_title: { type: "string" },
    overall_confidence: { type: "string", enum: ["high", "medium", "low"] },
    accuracy_tip: { type: "string" },
    items: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string" },
          cooking_state: {
            type: "string",
            enum: ["cooked", "raw", "fried", "baked", "packaged", "beverage"],
          },
          estimated_grams: { type: "number" },
          min_grams: { type: "number" },
          max_grams: { type: "number" },
          oil_level: {
            type: "string",
            enum: ["none", "light", "moderate", "heavy"],
          },
          portion_cue: { type: "string" },
          confidence: { type: "string", enum: ["high", "medium", "low"] },
          per_100g_calories: { type: "number" },
          per_100g_protein_g: { type: "number" },
          per_100g_carbs_g: { type: "number" },
          per_100g_fat_g: { type: "number" },
          per_100g_fiber_g: { type: "number" },
          reasoning: { type: "string" },
        },
        required: [
          "name",
          "cooking_state",
          "estimated_grams",
          "min_grams",
          "max_grams",
          "oil_level",
          "portion_cue",
          "confidence",
          "per_100g_calories",
          "per_100g_protein_g",
          "per_100g_carbs_g",
          "per_100g_fat_g",
          "per_100g_fiber_g",
          "reasoning",
        ],
      },
    },
  },
  required: ["dish_title", "overall_confidence", "accuracy_tip", "items"],
};

const FoodScanZod = z.object({
  dish_title: z.string(),
  overall_confidence: z.enum(["high", "medium", "low"]),
  accuracy_tip: z.string(),
  items: z.array(
    z.object({
      name: z.string(),
      cooking_state: z.enum([
        "cooked",
        "raw",
        "fried",
        "baked",
        "packaged",
        "beverage",
      ]),
      estimated_grams: z.number().nonnegative(),
      min_grams: z.number().nonnegative().optional(),
      max_grams: z.number().nonnegative().optional(),
      oil_level: z.enum(["none", "light", "moderate", "heavy"]).optional(),
      portion_cue: z.string(),
      confidence: z.enum(["high", "medium", "low"]),
      per_100g_calories: z.number().nonnegative(),
      per_100g_protein_g: z.number().nonnegative(),
      per_100g_carbs_g: z.number().nonnegative(),
      per_100g_fat_g: z.number().nonnegative(),
      per_100g_fiber_g: z.number().nonnegative(),
      reasoning: z.string(),
    })
  ),
});

const LabelScanJsonSchema = {
  type: "object",
  properties: {
    product_name: { type: "string" },
    brand: { type: "string" },
    serving_grams: { type: "number" },
    serving_label: { type: "string" },
    per_100g_calories: { type: "number" },
    per_100g_protein_g: { type: "number" },
    per_100g_carbs_g: { type: "number" },
    per_100g_fat_g: { type: "number" },
    per_100g_fiber_g: { type: "number" },
    confidence: { type: "string", enum: ["high", "medium", "low"] },
    notes: { type: "string" },
  },
  required: [
    "product_name",
    "brand",
    "serving_grams",
    "serving_label",
    "per_100g_calories",
    "per_100g_protein_g",
    "per_100g_carbs_g",
    "per_100g_fat_g",
    "per_100g_fiber_g",
    "confidence",
    "notes",
  ],
};

const LabelScanZod = z.object({
  product_name: z.string(),
  brand: z.string(),
  serving_grams: z.number().positive(),
  serving_label: z.string(),
  per_100g_calories: z.number().nonnegative(),
  per_100g_protein_g: z.number().nonnegative(),
  per_100g_carbs_g: z.number().nonnegative(),
  per_100g_fat_g: z.number().nonnegative(),
  per_100g_fiber_g: z.number().nonnegative(),
  confidence: z.enum(["high", "medium", "low"]),
  notes: z.string(),
});

const AiSuggestionsJsonSchema = {
  type: "object",
  properties: {
    ideas: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          prep_minutes: { type: "number" },
          ingredients: {
            type: "array",
            items: {
              type: "object",
              properties: {
                name: { type: "string" },
                grams: { type: "number" },
              },
              required: ["name", "grams"],
            },
          },
          calories: { type: "number" },
          protein_g: { type: "number" },
          carbs_g: { type: "number" },
          fat_g: { type: "number" },
          why_it_fits: { type: "string" },
        },
        required: [
          "title",
          "prep_minutes",
          "ingredients",
          "calories",
          "protein_g",
          "carbs_g",
          "fat_g",
          "why_it_fits",
        ],
      },
    },
  },
  required: ["ideas"],
};

const AiSuggestionsZod = z.object({
  ideas: z.array(
    z.object({
      title: z.string(),
      prep_minutes: z.number().nonnegative(),
      ingredients: z.array(
        z.object({
          name: z.string(),
          grams: z.number().positive(),
        })
      ),
      calories: z.number().nonnegative(),
      protein_g: z.number().nonnegative(),
      carbs_g: z.number().nonnegative(),
      fat_g: z.number().nonnegative(),
      why_it_fits: z.string(),
    })
  ),
});

function normalizePer100g(raw: MacroValues): MacroValues {
  const clean: MacroValues = {
    calories: Math.round(Math.max(0, raw.calories)),
    proteinG: round1(Math.max(0, raw.proteinG)),
    carbsG: round1(Math.max(0, raw.carbsG)),
    fatG: round1(Math.max(0, raw.fatG)),
    fiberG: round1(Math.max(0, raw.fiberG)),
  };
  const check = checkMacroEnergyConsistency(clean);
  if (!check.isConsistent && check.computedCalories > 20) {
    clean.calories = check.computedCalories;
  }
  return clean;
}

function buildScannedComponent(
  input: {
    name: string;
    cookingState: ScannedComponent["cookingState"];
    estimatedGrams: number;
    minGrams?: number;
    maxGrams?: number;
    oilLevel?: ScannedComponent["oilLevel"];
    portionCue: string;
    confidence: "high" | "medium" | "low";
    per100g: MacroValues;
    reasoning: string;
  },
  customFoods: FoodItem[]
): ScannedComponent {
  const matched = matchVerifiedFood(input.name, input.cookingState, customFoods);
  const normalizedAi = normalizePer100g(input.per100g);
  const est = Math.max(1, Math.round(input.estimatedGrams));

  return {
    id: crypto.randomUUID(),
    name: input.name,
    cookingState: input.cookingState,
    estimatedGrams: est,
    minGrams: input.minGrams ? Math.max(1, Math.round(input.minGrams)) : undefined,
    maxGrams: input.maxGrams ? Math.max(est, Math.round(input.maxGrams)) : undefined,
    oilLevel: input.oilLevel ?? "light",
    portionCue: input.portionCue,
    confidence: input.confidence,
    isEstimated: true,
    estimateLabel: matched ? "estimated" : "rough",
    dataSource: matched ? matched.dataSource : "AI Estimate",
    per100g: normalizedAi,
    microsPer100g: matched?.microsPer100g ?? {
      ...EMPTY_MICROS,
      fiberG: normalizedAi.fiberG,
    },
    dbMatch: matched
      ? {
          foodId: matched.id,
          name: matched.name,
          source: matched.source,
          dataSource: matched.dataSource,
          state: matched.state,
          per100g: matched.per100g,
          microsPer100g: matched.microsPer100g,
          servings: matched.servings,
        }
      : undefined,
    useDbMatch: Boolean(matched),
    reasoning: input.reasoning,
  };
}

function mapFoodScanItems(
  items: z.infer<typeof FoodScanZod>["items"],
  customFoods: FoodItem[]
): ScannedComponent[] {
  return items.map((item) =>
    buildScannedComponent(
      {
        name: item.name,
        cookingState: item.cooking_state,
        estimatedGrams: item.estimated_grams,
        minGrams: item.min_grams,
        maxGrams: item.max_grams,
        oilLevel: item.oil_level,
        portionCue: item.portion_cue,
        confidence: item.confidence,
        per100g: {
          calories: item.per_100g_calories,
          proteinG: item.per_100g_protein_g,
          carbsG: item.per_100g_carbs_g,
          fatG: item.per_100g_fat_g,
          fiberG: item.per_100g_fiber_g,
        },
        reasoning: item.reasoning,
      },
      customFoods
    )
  );
}

export async function analyzeFoodPhotoWithGemini(params: {
  apiKey: string;
  model: string;
  fallbackModel?: string;
  base64Image: string;
  mimeType: string;
  plateReference?: PlateReference;
  userContext?: string;
  customFoods?: FoodItem[];
}): Promise<ScanResult> {
  const plateGuide =
    PLATE_CONTEXT_HINTS[params.plateReference ?? "auto"] ??
    PLATE_CONTEXT_HINTS.auto;

  const systemInstruction = `You are a clinical sports nutritionist and computer-vision portion analyst.
Break down the meal image into distinct ingredients/dishes with USDA / IFCT (Indian Food Composition Tables) nutrition values per 100g and realistic edible gram weights.

ACCURACY RULES:
1. ${plateGuide}
2. Separate every distinct item on the plate (e.g. "Whole Wheat Roti", "Moong Dal Tadka", "Cooked Basmati Rice", "Grilled Chicken Breast", "Paneer Bhurji", "Cucumber Salad").
3. Distinguish COOKED vs RAW weight strictly!
4. Reflect visible cooking oil/ghee/butter accurately in oil_level and per_100g_fat_g/calories, or add a separate component for visible oil/ghee.
5. Enforce Atwater energy balance: per_100g_calories must align closely with 4*protein + 4*carbs + 9*fat.
6. Provide realistic min_grams and max_grams bounds for portion transparency.
7. Never invent hidden micronutrients; only return macros + fiber per 100g.`;

  const userPrompt = params.userContext?.trim()
    ? `Analyze this food photo. User measurements (ground truth): "${params.userContext.trim()}". Identify each component, cooking state, estimated grams with min-max bounds, oil level, and per-100g calories, protein, carbs, fat, and fiber.`
    : `Analyze this food photo. Identify each food component, estimate gram weight with min-max bounds, determine cooked vs raw state and oil level, and compute per-100g calories, protein, carbs, fat, and fiber.`;

  const parsed = await runGeminiJsonInteraction({
    apiKey: params.apiKey,
    primaryModel: params.model,
    fallbackModel: params.fallbackModel,
    operationName: "scan-photo",
    schema: FoodScanZod,
    emptyErrorMessage: "Gemini returned an empty response for this image.",
    buildRequest: (activeModel) => ({
      model: activeModel,
      store: false,
      system_instruction: systemInstruction,
      input: [
        { type: "text", text: userPrompt },
        {
          type: "image",
          data: params.base64Image,
          mime_type: params.mimeType,
        },
      ],
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: FoodScanJsonSchema,
      },
    }),
  });

  return {
    mode: "photo",
    dishTitle: parsed.dish_title,
    overallConfidence: parsed.overall_confidence,
    accuracyTip: parsed.accuracy_tip,
    isEstimated: true,
    estimateNote:
      "Portion weights are photo-estimated; non-DB items are marked rough.",
    components: mapFoodScanItems(parsed.items, params.customFoods ?? []),
  };
}

export async function analyzeMealTextWithGemini(params: {
  apiKey: string;
  model: string;
  fallbackModel?: string;
  description: string;
  customFoods?: FoodItem[];
}): Promise<ScanResult> {
  const systemInstruction = `You are a precision nutrition parser using USDA FoodData Central and IFCT Indian Food Composition Tables.
Parse the user's natural meal description into individual weighed ingredients/dishes.
Convert common Indian & global household measures accurately when grams aren't specified (1 medium roti = 35g, 1 katori cooked dal/rice = 150g, 1 large whole egg = 50g, 1 scoop whey = 30g, 1 tsp oil/ghee = 5g).
Enforce Atwater balance: per_100g_calories ~= 4*protein + 4*carbs + 9*fat.`;

  const parsed = await runGeminiJsonInteraction({
    apiKey: params.apiKey,
    primaryModel: params.model,
    fallbackModel: params.fallbackModel,
    operationName: "scan-text",
    schema: FoodScanZod,
    emptyErrorMessage: "Gemini could not parse this meal description.",
    buildRequest: (activeModel) => ({
      model: activeModel,
      store: false,
      system_instruction: systemInstruction,
      input: `Parse and calculate calories, protein, carbs, fat, and fiber for: "${params.description.trim()}"`,
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: FoodScanJsonSchema,
      },
    }),
  });

  return {
    mode: "text",
    dishTitle: parsed.dish_title,
    overallConfidence: parsed.overall_confidence,
    accuracyTip: parsed.accuracy_tip,
    isEstimated: true,
    estimateNote:
      "Parsed from meal description; adjust grams to match your weighed portions.",
    components: mapFoodScanItems(parsed.items, params.customFoods ?? []),
  };
}

export async function analyzeNutritionLabelWithGemini(params: {
  apiKey: string;
  model: string;
  fallbackModel?: string;
  base64Image: string;
  mimeType: string;
}): Promise<ScanResult> {
  const systemInstruction = `You are a precision nutrition label OCR parser.
Read the printed Nutrition Facts / Nutritional Information table carefully.
Always normalize values to PER 100g (or 100ml). If only per-serving values are shown, divide by serving grams and multiply by 100 accurately.
Read Energy in kcal (if only kJ is shown, divide kJ by 4.184).`;

  const parsed = await runGeminiJsonInteraction({
    apiKey: params.apiKey,
    primaryModel: params.model,
    fallbackModel: params.fallbackModel,
    operationName: "scan-label",
    schema: LabelScanZod,
    emptyErrorMessage: "Gemini could not read text from this nutrition label.",
    buildRequest: (activeModel) => ({
      model: activeModel,
      store: false,
      system_instruction: systemInstruction,
      input: [
        {
          type: "text",
          text: "Extract the nutrition table from this label image. Normalize calories, protein, carbs, fat, and fiber to per-100g values and record the serving size.",
        },
        {
          type: "image",
          data: params.base64Image,
          mime_type: params.mimeType,
        },
      ],
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: LabelScanJsonSchema,
      },
    }),
  });

  const per100g = normalizePer100g({
    calories: parsed.per_100g_calories,
    proteinG: parsed.per_100g_protein_g,
    carbsG: parsed.per_100g_carbs_g,
    fatG: parsed.per_100g_fat_g,
    fiberG: parsed.per_100g_fiber_g,
  });

  const component: ScannedComponent = {
    id: crypto.randomUUID(),
    name: parsed.brand
      ? `${parsed.brand} ${parsed.product_name}`.trim()
      : parsed.product_name,
    cookingState: "packaged",
    estimatedGrams: Math.round(parsed.serving_grams),
    portionCue:
      parsed.serving_label || `${Math.round(parsed.serving_grams)}g serving`,
    confidence: parsed.confidence,
    isEstimated: false,
    estimateLabel: "verified",
    dataSource: "Custom",
    per100g,
    microsPer100g: {
      ...EMPTY_MICROS,
      fiberG: per100g.fiberG,
    },
    useDbMatch: false,
    reasoning:
      parsed.notes || "Extracted directly from printed nutrition label.",
  };

  return {
    mode: "label",
    dishTitle: component.name,
    brand: parsed.brand || undefined,
    servingLabel: parsed.serving_label,
    overallConfidence: parsed.confidence,
    accuracyTip: "Verify the serving grams match your actual weighed portion.",
    isEstimated: false,
    components: [component],
  };
}

export async function generateAiMealSuggestions(params: {
  apiKey: string;
  model: string;
  fallbackModel?: string;
  profile: UserProfile;
  remaining: {
    calories: number;
    proteinG: number;
    carbsG: number;
    fatG: number;
  };
  cuisineFocus?: "indian" | "global" | "any";
}): Promise<AiMealIdea[]> {
  const dietLabel: Record<DietPreference, string> = {
    omnivore: "Omnivore (chicken, fish, eggs, dairy, plant foods)",
    eggetarian: "Eggetarian (vegetarian + eggs; NO meat or fish)",
    vegetarian: "Vegetarian (dairy + plant foods; NO meat, fish, or eggs)",
    vegan: "Vegan (100% plant-based; NO meat, fish, eggs, or dairy)",
  };

  const prompt = `Suggest 3 practical, delicious meals or snacks to complete the user's remaining daily macros.
User profile: Age ${params.profile.age}, ${params.profile.sex}, ${params.profile.heightCm}cm, ${params.profile.weightKg}kg, Mode: ${params.profile.mode}, Goal: ${params.profile.goal}.
Dietary constraint (STRICT): ${dietLabel[params.profile.dietPreference]}.
Cuisine preference: ${params.cuisineFocus === "indian" ? "Indian everyday home food" : params.cuisineFocus === "global" ? "Global fitness meals" : "Mix of Indian everyday & global fitness foods"}.
Remaining budget: ${params.remaining.calories} kcal, ${params.remaining.proteinG}g protein, ${params.remaining.carbsG}g carbs, ${params.remaining.fatG}g fat.
Ensure ingredient gram weights accurately add up to the stated calories, protein_g, carbs_g, and fat_g (4P + 4C + 9F = calories) and do not exceed remaining calories.`;

  const parsed = await runGeminiJsonInteraction({
    apiKey: params.apiKey,
    primaryModel: params.model,
    fallbackModel: params.fallbackModel,
    operationName: "ai-suggestions",
    schema: AiSuggestionsZod,
    emptyErrorMessage: "Gemini returned no meal suggestions.",
    buildRequest: (activeModel) => ({
      model: activeModel,
      store: false,
      input: prompt,
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: AiSuggestionsJsonSchema,
      },
    }),
  });

  return parsed.ideas.map((idea) => ({
    title: idea.title,
    prepMinutes: Math.round(idea.prep_minutes),
    ingredients: idea.ingredients.map((i) => ({
      name: i.name,
      grams: Math.round(i.grams),
    })),
    calories: Math.round(idea.calories),
    proteinG: round1(idea.protein_g),
    carbsG: round1(idea.carbs_g),
    fatG: round1(idea.fat_g),
    whyItFits: idea.why_it_fits,
  }));
}

interface OpenFoodFactsProduct {
  product_name?: string;
  brands?: string;
  serving_size?: string;
  serving_quantity?: number | string;
  code?: string;
  nutriments?: Record<string, number | string | undefined>;
}

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function optNum(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function extractOpenFoodFactsMicros(
  nutr: Record<string, number | string | undefined>
): MicronutrientsPer100g {
  const sodiumG = optNum(nutr["sodium_100g"]);
  const fiber = optNum(nutr["fiber_100g"]);
  const sugars = optNum(nutr["sugars_100g"]);
  return {
    fiberG: fiber !== null ? round1(fiber) : null,
    sugarG: sugars !== null ? round1(sugars) : null,
    sodiumMg: sodiumG !== null ? Math.round(sodiumG * 1000) : null,
    calciumMg: null,
    ironMg: null,
    vitaminCMg: null,
    vitaminB12Mcg: null,
  };
}

export async function lookupBarcodeOpenFoodFacts(
  barcode: string
): Promise<ScanResult> {
  const cleanCode = barcode.replace(/[^0-9]/g, "");
  if (cleanCode.length < 6) {
    throw new Error("Please enter a valid barcode (at least 6 digits).");
  }

  const url = `https://world.openfoodfacts.org/api/v2/product/${cleanCode}.json?fields=code,product_name,brands,serving_size,serving_quantity,nutriments`;
  const resp = await fetch(url, {
    headers: { "User-Agent": "DietBroApp/1.0" },
  });
  if (!resp.ok) {
    throw new Error(`Open Food Facts returned status ${resp.status}.`);
  }
  const data = (await resp.json()) as {
    status?: number;
    product?: OpenFoodFactsProduct;
  };
  if (data.status !== 1 || !data.product) {
    throw new Error(
      `No product found for barcode ${cleanCode}. Use Nutrition Label OCR to scan the back of the pack.`
    );
  }

  const p = data.product;
  const nutr = p.nutriments ?? {};
  const kcal =
    num(nutr["energy-kcal_100g"]) ||
    (num(nutr["energy_100g"]) > 0
      ? Math.round(num(nutr["energy_100g"]) / 4.184)
      : 0);

  const per100g = normalizePer100g({
    calories: kcal,
    proteinG: num(nutr["proteins_100g"]),
    carbsG: num(nutr["carbohydrates_100g"]),
    fatG: num(nutr["fat_100g"]),
    fiberG: num(nutr["fiber_100g"]),
  });
  const microsPer100g = extractOpenFoodFactsMicros(nutr);

  const servingGrams = num(p.serving_quantity) || 100;
  const title =
    [p.brands, p.product_name].filter(Boolean).join(" — ") ||
    `Barcode ${cleanCode}`;

  return {
    mode: "barcode",
    dishTitle: title,
    barcode: cleanCode,
    brand: p.brands || undefined,
    servingLabel: p.serving_size || `${servingGrams}g`,
    overallConfidence: per100g.calories > 0 ? "high" : "low",
    accuracyTip:
      "Loaded from Open Food Facts packaged product data. Adjust grams to match your serving.",
    isEstimated: false,
    components: [
      {
        id: crypto.randomUUID(),
        name: title,
        cookingState: "packaged",
        estimatedGrams: Math.round(servingGrams),
        portionCue: p.serving_size || `${Math.round(servingGrams)}g`,
        confidence: per100g.calories > 0 ? "high" : "low",
        isEstimated: false,
        estimateLabel: "verified",
        dataSource: "OpenFoodFacts",
        per100g,
        microsPer100g,
        useDbMatch: false,
        reasoning: `Open Food Facts barcode #${cleanCode} nutrition per 100g.`,
      },
    ],
  };
}

export async function searchOpenFoodFacts(
  query: string
): Promise<FoodItem[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const url = `https://world.openfoodfacts.org/cgi/search.pl?search_terms=${encodeURIComponent(
    q
  )}&search_simple=1&action=process&json=1&page_size=10&fields=code,product_name,brands,serving_size,serving_quantity,nutriments`;

  const resp = await fetch(url, {
    headers: { "User-Agent": "DietBroApp/1.0" },
  });
  if (!resp.ok) return [];

  const data = (await resp.json()) as { products?: OpenFoodFactsProduct[] };
  const results: FoodItem[] = [];

  for (const p of data.products ?? []) {
    if (!p.product_name) continue;
    const nutr = p.nutriments ?? {};
    const kcal =
      num(nutr["energy-kcal_100g"]) ||
      (num(nutr["energy_100g"]) > 0
        ? Math.round(num(nutr["energy_100g"]) / 4.184)
        : 0);
    if (kcal <= 0 && num(nutr["proteins_100g"]) <= 0) continue;

    const servingG = Math.round(num(p.serving_quantity) || 100);
    const name = p.brands ? `${p.product_name} (${p.brands})` : p.product_name;

    results.push({
      id: `off-${p.code || crypto.randomUUID()}`,
      name,
      aliases: [p.product_name, p.brands || ""].filter(Boolean),
      category: "packaged",
      cuisine: "global",
      dietTags: ["omnivore", "eggetarian", "vegetarian", "vegan"],
      state: "packaged",
      per100g: normalizePer100g({
        calories: kcal,
        proteinG: num(nutr["proteins_100g"]),
        carbsG: num(nutr["carbohydrates_100g"]),
        fatG: num(nutr["fat_100g"]),
        fiberG: num(nutr["fiber_100g"]),
      }),
      microsPer100g: extractOpenFoodFactsMicros(nutr),
      servings: [
        ...(servingG !== 100
          ? [
              {
                label: p.serving_size || `1 serving (${servingG}g)`,
                grams: servingG,
              },
            ]
          : []),
        { label: "100g", grams: 100 },
      ],
      source: "OpenFoodFacts",
      dataSource: "OpenFoodFacts",
      barcode: p.code,
    });
  }
  return results;
}
