import { GoogleGenAI } from "@google/genai";
import cors from "cors";
import dotenv from "dotenv";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import {
  getFoodById,
  searchFoods,
  VERIFIED_FOOD_DATABASE,
} from "../src/shared/foodDatabase.js";
import {
  suggestFoodsForGoal,
  type SuggestionFilter,
} from "../src/shared/foodSuggester.js";
import { getDailyRda } from "../src/shared/icmrRda.js";
import {
  calculateTargets,
  getTodayIsoDate,
  MEDICAL_DISCLAIMER,
  scaleMacros,
  sumLogs,
} from "../src/shared/nutritionEngine.js";
import { buildNutrientVerdict } from "../src/shared/verdictEngine.js";
import type {
  DietPreference,
  FavoriteMeal,
  FoodLogEntry,
} from "../src/shared/types.js";
import {
  analyzeFoodPhotoWithGemini,
  analyzeMealTextWithGemini,
  analyzeNutritionLabelWithGemini,
  GeminiScanError,
  generateAiMealSuggestions,
  lookupBarcodeOpenFoodFacts,
  mapToPublicGeminiError,
  searchOpenFoodFacts,
} from "./scanner.js";
import {
  addCustomFood,
  addFavoriteMeal,
  addLogEntries,
  computeStreaks,
  copyYesterdayLogs,
  deleteCustomFood,
  deleteFavoriteMeal,
  deleteLogEntry,
  getEffectiveGeminiConfig,
  getRecentFoods,
  readStore,
  setWaterForDate,
  updateLogEntry,
  updateProfile,
  upsertWeightEntry,
  writeConfig,
  writeStore,
} from "./store.js";

dotenv.config();

const app = express();
const PORT = Number(process.env.PORT || 3001);

app.use(cors());
app.use(express.json({ limit: "15mb" }));

const ProfileSchema = z.object({
  name: z.string().min(1).max(80),
  age: z.number().min(13).max(100),
  sex: z.enum(["male", "female"]),
  heightCm: z.number().min(100).max(250),
  weightKg: z.number().min(30).max(300),
  bodyFatPct: z.number().min(4).max(60).nullable(),
  activityLevel: z.enum(["sedentary", "light", "moderate", "active", "athlete"]),
  goal: z.enum([
    "lose_fast",
    "lose_steady",
    "recomp",
    "maintain",
    "gain_lean",
    "gain_bulk",
  ]),
  mode: z.enum(["gym", "everyday"]).default("gym"),
  dayType: z.enum(["training", "rest"]).default("training"),
  dietPreference: z.enum(["omnivore", "eggetarian", "vegetarian", "vegan"]),
  proteinPerKg: z.number().min(0.83).max(2.8),
  macroStrategy: z.enum([
    "balanced",
    "high_protein",
    "performance_carb",
    "low_carb",
    "custom",
  ]),
  customTargets: z
    .object({
      calories: z.number().nonnegative(),
      proteinG: z.number().nonnegative(),
      carbsG: z.number().nonnegative(),
      fatG: z.number().nonnegative(),
    })
    .nullable(),
});

const MacroSchema = z.object({
  calories: z.number().nonnegative(),
  proteinG: z.number().nonnegative(),
  carbsG: z.number().nonnegative(),
  fatG: z.number().nonnegative(),
  fiberG: z.number().nonnegative(),
});

const MicrosSchema = z
  .object({
    fiberG: z.number().nonnegative().nullable(),
    sugarG: z.number().nonnegative().nullable(),
    sodiumMg: z.number().nonnegative().nullable(),
    calciumMg: z.number().nonnegative().nullable(),
    ironMg: z.number().nonnegative().nullable(),
    vitaminCMg: z.number().nonnegative().nullable(),
    vitaminB12Mcg: z.number().nonnegative().nullable(),
  })
  .optional();

const LogEntrySchema = z.object({
  id: z.string().min(1),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  meal: z.enum(["breakfast", "lunch", "snack", "dinner"]),
  name: z.string().min(1),
  foodId: z.string().optional(),
  grams: z.number().positive(),
  calories: z.number().nonnegative(),
  proteinG: z.number().nonnegative(),
  carbsG: z.number().nonnegative(),
  fatG: z.number().nonnegative(),
  fiberG: z.number().nonnegative(),
  per100g: MacroSchema,
  microsPer100g: MicrosSchema,
  micros: MicrosSchema,
  dataSource: z
    .enum([
      "USDA FoodData Central",
      "IFCT 2017",
      "OpenFoodFacts",
      "Custom",
      "AI Estimate",
    ])
    .optional(),
  isEstimated: z.boolean().optional(),
  estimateLabel: z.enum(["estimated", "rough", "verified"]).optional(),
  source: z.enum([
    "verified_db",
    "ai_scan",
    "ai_db_matched",
    "ai_text",
    "barcode",
    "label_ocr",
    "custom",
  ]),
  confidence: z.enum(["high", "medium", "low"]).optional(),
  notes: z.string().optional(),
  createdAt: z.string(),
});

const FavoriteMealSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(120),
  meal: z.enum(["breakfast", "lunch", "snack", "dinner"]),
  items: z
    .array(
      z.object({
        name: z.string().min(1),
        foodId: z.string().optional(),
        grams: z.number().positive(),
        per100g: MacroSchema,
        microsPer100g: MicrosSchema,
        dataSource: z
          .enum([
            "USDA FoodData Central",
            "IFCT 2017",
            "OpenFoodFacts",
            "Custom",
            "AI Estimate",
          ])
          .optional(),
        source: z
          .enum([
            "verified_db",
            "ai_scan",
            "ai_db_matched",
            "ai_text",
            "barcode",
            "label_ocr",
            "custom",
          ])
          .optional(),
      })
    )
    .min(1),
  createdAt: z.string().optional(),
});

function sendGeminiRouteError(
  res: express.Response,
  context: string,
  err: unknown
): void {
  if (err instanceof z.ZodError) {
    console.warn(`[${context}] Invalid request payload:`, err.issues);
    res
      .status(400)
      .json({ error: "Please check your scan input and try again." });
    return;
  }

  if (err instanceof GeminiScanError) {
    res.status(err.statusCode).json({
      error: err.publicMessage,
      code: err.code,
      retryable: err.code === "SCANNER_BUSY",
    });
    return;
  }

  console.error(`[${context}] Unexpected scanner error:`, err);
  const mapped = mapToPublicGeminiError(err);
  res.status(mapped.statusCode).json({
    error: mapped.publicMessage,
    code: mapped.code,
    retryable: mapped.code === "SCANNER_BUSY",
  });
}

app.get("/api/health", async (_req, res) => {
  const cfg = await getEffectiveGeminiConfig();
  res.json({
    ok: true,
    appName: "Diet bro",
    hasGeminiKey: Boolean(cfg.apiKey),
    model: cfg.model,
    fallbackModel: cfg.fallbackModel,
    medicalNotice: MEDICAL_DISCLAIMER,
  });
});

app.get("/api/config", async (_req, res) => {
  const cfg = await getEffectiveGeminiConfig();
  const masked = cfg.apiKey
    ? `${cfg.apiKey.slice(0, 6)}••••${cfg.apiKey.slice(-4)}`
    : null;
  res.json({
    hasApiKey: Boolean(cfg.apiKey),
    maskedKey: masked,
    model: cfg.model,
    fallbackModel: cfg.fallbackModel,
    keySource: cfg.keySource,
  });
});

app.put("/api/config", async (req, res) => {
  try {
    const body = z
      .object({
        geminiApiKey: z.string().optional(),
        geminiModel: z.string().optional(),
        geminiFallbackModel: z.string().optional(),
      })
      .parse(req.body);
    await writeConfig(body);
    const cfg = await getEffectiveGeminiConfig();
    res.json({
      hasApiKey: Boolean(cfg.apiKey),
      maskedKey: cfg.apiKey
        ? `${cfg.apiKey.slice(0, 6)}••••${cfg.apiKey.slice(-4)}`
        : null,
      model: cfg.model,
      fallbackModel: cfg.fallbackModel,
      keySource: cfg.keySource,
    });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.post("/api/config/test", async (_req, res) => {
  try {
    const cfg = await getEffectiveGeminiConfig();
    if (!cfg.apiKey) {
      res.status(400).json({ error: "No Gemini API key configured yet." });
      return;
    }
    if (!cfg.model) {
      res
        .status(500)
        .json({ error: "GEMINI_MODEL is not configured in .env." });
      return;
    }
    const client = new GoogleGenAI({ apiKey: cfg.apiKey });
    const interaction = await client.interactions.create(
      {
        model: cfg.model,
        store: false,
        input: "Reply with OK",
      },
      { maxRetries: 0 }
    );
    res.json({
      ok: true,
      model: cfg.model,
      reply: interaction.output_text || "OK",
    });
  } catch (err) {
    console.error("[/api/config/test] Gemini connection test failed:", err);
    const mapped = mapToPublicGeminiError(
      err,
      "Could not test the Gemini connection right now. Check the server console."
    );
    res.status(mapped.statusCode).json({ error: mapped.publicMessage });
  }
});

app.get("/api/state", async (_req, res) => {
  const state = await readStore();
  res.json(state);
});

app.post("/api/profile/preview", async (req, res) => {
  try {
    const profile = ProfileSchema.parse(req.body);
    const targets = calculateTargets(profile);
    const rda = getDailyRda(
      profile.age,
      profile.sex,
      profile.weightKg,
      targets.calories
    );
    res.json({
      targets,
      rda,
      ageGuardTriggered: targets.ageGuardTriggered,
      medicalNotice: MEDICAL_DISCLAIMER,
    });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.put("/api/profile", async (req, res) => {
  try {
    const profile = ProfileSchema.parse(req.body);
    const state = await updateProfile(profile);
    res.json(state);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.get("/api/foods", async (req, res) => {
  const store = await readStore();
  const q = String(req.query.q ?? "");
  const diet = req.query.diet as DietPreference | undefined;
  const all = [...store.customFoods, ...VERIFIED_FOOD_DATABASE];
  const foods = searchFoods(q, all, diet);
  res.json({ foods, count: foods.length });
});

app.get("/api/foods/openfoodfacts", async (req, res) => {
  try {
    const q = String(req.query.q ?? "");
    const foods = await searchOpenFoodFacts(q);
    res.json({ foods });
  } catch (err) {
    res.status(502).json({ error: (err as Error).message, foods: [] });
  }
});

app.get("/api/foods/:id", async (req, res) => {
  const store = await readStore();
  const food = getFoodById(req.params.id, store.customFoods);
  if (!food) {
    res.status(404).json({ error: "Food not found" });
    return;
  }
  res.json({ food });
});

app.post("/api/logs", async (req, res) => {
  try {
    const rawEntries = Array.isArray(req.body) ? req.body : [req.body];
    const entries = z.array(LogEntrySchema).parse(rawEntries) as FoodLogEntry[];
    const state = await addLogEntries(entries);
    res.json(state);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.patch("/api/logs/:id", async (req, res) => {
  try {
    const patch = LogEntrySchema.partial().parse(req.body);
    const state = await updateLogEntry(req.params.id, patch);
    if (!state) {
      res.status(404).json({ error: "Log entry not found" });
      return;
    }
    res.json(state);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.delete("/api/logs/:id", async (req, res) => {
  const state = await deleteLogEntry(req.params.id);
  res.json(state);
});

app.post("/api/logs/copy-yesterday", async (req, res) => {
  try {
    const body = z
      .object({
        date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .default(getTodayIsoDate()),
      })
      .parse(req.body ?? {});
    const result = await copyYesterdayLogs(body.date);
    res.json({
      state: result.state,
      copiedCount: result.copiedCount,
      fromDate: result.fromDate,
      date: body.date,
    });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.get("/api/recents", async (req, res) => {
  const limit = Math.min(30, Math.max(1, Number(req.query.limit || 12)));
  const state = await readStore();
  res.json({ recents: getRecentFoods(state.logs, limit) });
});

app.get("/api/favorites", async (_req, res) => {
  const state = await readStore();
  res.json({ favoriteMeals: state.favoriteMeals });
});

app.post("/api/favorites", async (req, res) => {
  try {
    const parsed = FavoriteMealSchema.parse(req.body);
    const fav: FavoriteMeal = {
      ...parsed,
      createdAt: parsed.createdAt || new Date().toISOString(),
    };
    const state = await addFavoriteMeal(fav);
    res.json({ favoriteMeals: state.favoriteMeals, state });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.delete("/api/favorites/:id", async (req, res) => {
  const state = await deleteFavoriteMeal(req.params.id);
  res.json({ favoriteMeals: state.favoriteMeals, state });
});

app.get("/api/streaks", async (req, res) => {
  const today = String(req.query.today || getTodayIsoDate());
  const state = await readStore();
  res.json(computeStreaks(state.logs, today));
});

app.post("/api/verdict", async (req, res) => {
  try {
    const store = await readStore();
    const body = z
      .object({
        scope: z.enum(["food", "scan", "day"]).default("day"),
        date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
        foodId: z.string().optional(),
        grams: z.number().positive().optional(),
        title: z.string().optional(),
        items: z
          .array(
            z.object({
              name: z.string(),
              grams: z.number().nonnegative(),
              calories: z.number().nonnegative(),
              proteinG: z.number().nonnegative(),
              carbsG: z.number().nonnegative(),
              fatG: z.number().nonnegative(),
              fiberG: z.number().nonnegative().default(0),
              microsPer100g: MicrosSchema,
              micros: MicrosSchema,
              isEstimated: z.boolean().optional(),
            })
          )
          .optional(),
      })
      .parse(req.body ?? {});

    if (body.scope === "food") {
      if (!body.foodId) {
        res.status(400).json({ error: "foodId is required for scope 'food'." });
        return;
      }
      const food = getFoodById(body.foodId, store.customFoods);
      if (!food) {
        res.status(404).json({ error: "Food not found." });
        return;
      }
      const grams = body.grams ?? food.servings[0]?.grams ?? 100;
      const macros = scaleMacros(food.per100g, grams);
      const verdict = buildNutrientVerdict({
        profile: store.profile,
        scope: "food",
        title: `${food.name} (${grams}g)`,
        items: [
          {
            name: food.name,
            grams,
            ...macros,
            microsPer100g: food.microsPer100g,
            isEstimated: false,
          },
        ],
      });
      res.json(verdict);
      return;
    }

    if (body.scope === "scan") {
      const scanItems = body.items ?? [];
      if (scanItems.length === 0) {
        res.status(400).json({ error: "items are required for scope 'scan'." });
        return;
      }
      const verdict = buildNutrientVerdict({
        profile: store.profile,
        scope: "scan",
        title: body.title || "Scanned Meal",
        items: scanItems,
      });
      res.json(verdict);
      return;
    }

    const targetDate = body.date || getTodayIsoDate();
    const dayLogs = store.logs.filter((l) => l.date === targetDate);
    const enrichedItems = dayLogs.map((l) => {
      const matchedFood = l.foodId
        ? getFoodById(l.foodId, store.customFoods)
        : null;
      return {
        name: l.name,
        grams: l.grams,
        calories: l.calories,
        proteinG: l.proteinG,
        carbsG: l.carbsG,
        fatG: l.fatG,
        fiberG: l.fiberG,
        micros: l.micros,
        microsPer100g: l.microsPer100g ?? matchedFood?.microsPer100g,
        isEstimated:
          l.isEstimated ??
          (l.source === "ai_scan" ||
            l.source === "ai_db_matched" ||
            l.source === "ai_text"),
      };
    });

    const verdict = buildNutrientVerdict({
      profile: store.profile,
      scope: "day",
      title: `Day Summary (${targetDate})`,
      items: enrichedItems,
    });
    res.json(verdict);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.post("/api/water", async (req, res) => {
  try {
    const body = z
      .object({
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        ml: z.number().min(0).max(12000),
      })
      .parse(req.body);
    const state = await setWaterForDate(body.date, body.ml);
    res.json(state);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.post("/api/weights", async (req, res) => {
  try {
    const entry = z
      .object({
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        weightKg: z.number().min(30).max(300),
        note: z.string().optional(),
      })
      .parse(req.body);
    const state = await upsertWeightEntry(entry);
    res.json(state);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.post("/api/foods/custom", async (req, res) => {
  try {
    const food = z
      .object({
        id: z.string().min(1),
        name: z.string().min(1),
        aliases: z.array(z.string()).default([]),
        category: z
          .enum([
            "protein",
            "carbs",
            "dairy",
            "indian_meal",
            "fruit_veg",
            "fats_nuts",
            "supplement",
            "beverage",
            "packaged",
          ])
          .default("packaged"),
        cuisine: z.enum(["indian", "global"]).default("global"),
        dietTags: z
          .array(z.enum(["omnivore", "eggetarian", "vegetarian", "vegan"]))
          .default(["omnivore", "eggetarian", "vegetarian", "vegan"]),
        state: z
          .enum(["cooked", "raw", "prepared", "packaged", "drink"])
          .default("packaged"),
        per100g: MacroSchema,
        microsPer100g: MicrosSchema,
        servings: z
          .array(z.object({ label: z.string(), grams: z.number().positive() }))
          .default([{ label: "100g", grams: 100 }]),
        source: z.literal("Custom").default("Custom"),
        dataSource: z
          .enum([
            "USDA FoodData Central",
            "IFCT 2017",
            "OpenFoodFacts",
            "Custom",
            "AI Estimate",
          ])
          .default("Custom"),
        barcode: z.string().optional(),
      })
      .parse(req.body);

    const state = await addCustomFood(food);
    res.json(state);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.delete("/api/foods/custom/:id", async (req, res) => {
  const state = await deleteCustomFood(req.params.id);
  res.json(state);
});

app.get("/api/scan/barcode/:code", async (req, res) => {
  try {
    const result = await lookupBarcodeOpenFoodFacts(req.params.code);
    res.json(result);
  } catch (err) {
    res.status(404).json({ error: (err as Error).message });
  }
});

app.post("/api/scan", async (req, res) => {
  try {
    const mode = String(req.body?.mode || "photo");
    if (mode === "barcode") {
      try {
        const code = String(req.body?.barcode || "");
        const result = await lookupBarcodeOpenFoodFacts(code);
        res.json(result);
      } catch (barcodeErr) {
        res.status(404).json({ error: (barcodeErr as Error).message });
      }
      return;
    }

    const cfg = await getEffectiveGeminiConfig();
    if (!cfg.apiKey) {
      res.status(400).json({
        error:
          "Gemini API key not configured on server. Add your key in Settings or .env.",
      });
      return;
    }

    const store = await readStore();
    if (mode === "text") {
      const desc = z.string().min(2).max(600).parse(req.body?.description);
      const result = await analyzeMealTextWithGemini({
        apiKey: cfg.apiKey,
        model: cfg.model,
        fallbackModel: cfg.fallbackModel,
        description: desc,
        customFoods: store.customFoods,
      });
      res.json(result);
      return;
    }

    if (mode === "label") {
      const body = z
        .object({
          imageBase64: z.string().min(20),
          mimeType: z
            .enum([
              "image/jpeg",
              "image/png",
              "image/webp",
              "image/heic",
              "image/heif",
            ])
            .default("image/jpeg"),
        })
        .parse(req.body);
      const result = await analyzeNutritionLabelWithGemini({
        apiKey: cfg.apiKey,
        model: cfg.model,
        fallbackModel: cfg.fallbackModel,
        base64Image: body.imageBase64,
        mimeType: body.mimeType,
      });
      res.json(result);
      return;
    }

    const body = z
      .object({
        imageBase64: z.string().min(20),
        mimeType: z
          .enum([
            "image/jpeg",
            "image/png",
            "image/webp",
            "image/heic",
            "image/heif",
          ])
          .default("image/jpeg"),
        plateReference: z
          .enum([
            "auto",
            "standard_plate_26cm",
            "small_plate_20cm",
            "bowl_katori",
            "kitchen_scale",
          ])
          .default("auto"),
        userContext: z.string().optional(),
      })
      .parse(req.body);

    const result = await analyzeFoodPhotoWithGemini({
      apiKey: cfg.apiKey,
      model: cfg.model,
      fallbackModel: cfg.fallbackModel,
      base64Image: body.imageBase64,
      mimeType: body.mimeType,
      plateReference: body.plateReference,
      userContext: body.userContext,
      customFoods: store.customFoods,
    });
    res.json(result);
  } catch (err) {
    sendGeminiRouteError(res, "/api/scan", err);
  }
});

app.post("/api/scan/photo", async (req, res) => {
  try {
    const body = z
      .object({
        imageBase64: z.string().min(20),
        mimeType: z
          .enum([
            "image/jpeg",
            "image/png",
            "image/webp",
            "image/heic",
            "image/heif",
          ])
          .default("image/jpeg"),
        plateReference: z
          .enum([
            "auto",
            "standard_plate_26cm",
            "small_plate_20cm",
            "bowl_katori",
            "kitchen_scale",
          ])
          .default("auto"),
        userContext: z.string().optional(),
      })
      .parse(req.body);

    const cfg = await getEffectiveGeminiConfig();
    if (!cfg.apiKey) {
      res.status(400).json({
        error:
          "Gemini API key not configured. Enter your key above to scan food photos.",
      });
      return;
    }

    const store = await readStore();
    const result = await analyzeFoodPhotoWithGemini({
      apiKey: cfg.apiKey,
      model: cfg.model,
      fallbackModel: cfg.fallbackModel,
      base64Image: body.imageBase64,
      mimeType: body.mimeType,
      plateReference: body.plateReference,
      userContext: body.userContext,
      customFoods: store.customFoods,
    });
    res.json(result);
  } catch (err) {
    sendGeminiRouteError(res, "/api/scan/photo", err);
  }
});

app.post("/api/scan/text", async (req, res) => {
  try {
    const body = z
      .object({
        description: z.string().min(2).max(600),
      })
      .parse(req.body);

    const cfg = await getEffectiveGeminiConfig();
    if (!cfg.apiKey) {
      res.status(400).json({
        error:
          "Gemini API key not configured. Enter your key above to parse meal descriptions.",
      });
      return;
    }

    const store = await readStore();
    const result = await analyzeMealTextWithGemini({
      apiKey: cfg.apiKey,
      model: cfg.model,
      fallbackModel: cfg.fallbackModel,
      description: body.description,
      customFoods: store.customFoods,
    });
    res.json(result);
  } catch (err) {
    sendGeminiRouteError(res, "/api/scan/text", err);
  }
});

app.post("/api/scan/label", async (req, res) => {
  try {
    const body = z
      .object({
        imageBase64: z.string().min(20),
        mimeType: z
          .enum([
            "image/jpeg",
            "image/png",
            "image/webp",
            "image/heic",
            "image/heif",
          ])
          .default("image/jpeg"),
      })
      .parse(req.body);

    const cfg = await getEffectiveGeminiConfig();
    if (!cfg.apiKey) {
      res.status(400).json({
        error:
          "Gemini API key required for Nutrition Label OCR. Enter your key above.",
      });
      return;
    }

    const result = await analyzeNutritionLabelWithGemini({
      apiKey: cfg.apiKey,
      model: cfg.model,
      fallbackModel: cfg.fallbackModel,
      base64Image: body.imageBase64,
      mimeType: body.mimeType,
    });
    res.json(result);
  } catch (err) {
    sendGeminiRouteError(res, "/api/scan/label", err);
  }
});

app.get("/api/suggestions", async (req, res) => {
  const store = await readStore();
  const date = String(req.query.date || getTodayIsoDate());
  const filter = (req.query.filter as SuggestionFilter) || "all";
  const targets = calculateTargets(store.profile);
  const consumed = sumLogs(store.logs.filter((l) => l.date === date));
  const out = suggestFoodsForGoal({
    targets,
    consumed,
    dietPreference: store.profile.dietPreference,
    customFoods: store.customFoods,
    filter,
  });
  res.json({
    ...out,
    targets,
    consumed,
    medicalNotice: MEDICAL_DISCLAIMER,
  });
});

app.post("/api/suggestions", async (req, res) => {
  const store = await readStore();
  const date = String(req.body?.date || getTodayIsoDate());
  const filter = (req.body?.filter as SuggestionFilter) || "all";
  const targets = calculateTargets(store.profile);
  const consumed = sumLogs(store.logs.filter((l) => l.date === date));
  const out = suggestFoodsForGoal({
    targets,
    consumed,
    dietPreference: store.profile.dietPreference,
    customFoods: store.customFoods,
    filter,
  });
  res.json({
    ...out,
    targets,
    consumed,
    medicalNotice: MEDICAL_DISCLAIMER,
  });
});

app.post("/api/suggest/ai", async (req, res) => {
  try {
    const body = z
      .object({
        remaining: z.object({
          calories: z.number(),
          proteinG: z.number(),
          carbsG: z.number(),
          fatG: z.number(),
        }),
        cuisineFocus: z.enum(["indian", "global", "any"]).default("any"),
      })
      .parse(req.body);

    const cfg = await getEffectiveGeminiConfig();
    if (!cfg.apiKey) {
      res.status(400).json({
        error: "Gemini API key required for AI Chef meal suggestions.",
      });
      return;
    }

    const store = await readStore();
    const ideas = await generateAiMealSuggestions({
      apiKey: cfg.apiKey,
      model: cfg.model,
      fallbackModel: cfg.fallbackModel,
      profile: store.profile,
      remaining: body.remaining,
      cuisineFocus: body.cuisineFocus,
    });
    res.json({ ideas, medicalNotice: MEDICAL_DISCLAIMER });
  } catch (err) {
    sendGeminiRouteError(res, "/api/suggest/ai", err);
  }
});

app.post("/api/import", async (req, res) => {
  try {
    const body = z
      .object({
        profile: ProfileSchema,
        logs: z.array(LogEntrySchema),
        customFoods: z.array(z.any()).default([]),
        favoriteMeals: z.array(FavoriteMealSchema).default([]),
        weightHistory: z
          .array(
            z.object({
              date: z.string(),
              weightKg: z.number(),
              note: z.string().optional(),
            })
          )
          .default([]),
        waterByDate: z.record(z.number()).default({}),
      })
      .parse(req.body);
    const saved = await writeStore({
      profile: body.profile,
      logs: body.logs as FoodLogEntry[],
      customFoods: body.customFoods,
      favoriteMeals: body.favoriteMeals.map((f) => ({
        ...f,
        createdAt: f.createdAt || new Date().toISOString(),
      })),
      weightHistory: body.weightHistory,
      waterByDate: body.waterByDate,
    });
    res.json(saved);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

const distDir = path.resolve(process.cwd(), "dist");
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get("*", (_req, res) => {
    res.sendFile(path.join(distDir, "index.html"));
  });
}

if (process.env.NODE_ENV !== "test") {
  app.listen(PORT, () => {
    console.log(`Diet bro API listening on http://localhost:${PORT}`);
  });
}

export { app };
