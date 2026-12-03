import { Globe, Heart, Plus, Search, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { api, type RecentFoodItem } from "../api";
import { searchFoods, VERIFIED_FOOD_DATABASE } from "../shared/foodDatabase";
import { scaleMacros } from "../shared/nutritionEngine";
import type {
  DietPreference,
  FavoriteMeal,
  FoodItem,
  FoodLogEntry,
  MealSlot,
  VerdictResponse,
} from "../shared/types";
import { VerdictPanel } from "./VerdictPanel";
import { IndianUnitPicker } from "./IndianUnitPicker";

interface FastLogViewProps {
  selectedDate: string;
  dietPreference: DietPreference;
  customFoods: FoodItem[];
  recents: RecentFoodItem[];
  favoriteMeals: FavoriteMeal[];
  onAddLogs: (entries: FoodLogEntry[]) => Promise<void>;
  onQuickLogRecent: (recent: RecentFoodItem, meal: MealSlot) => Promise<void>;
  onQuickLogFavorite: (fav: FavoriteMeal) => Promise<void>;
  onDeleteFavorite: (id: string) => Promise<void>;
  onOpenCustomFoodModal: () => void;
}

const MEAL_LABELS: Record<MealSlot, string> = {
  breakfast: "Breakfast",
  lunch: "Lunch",
  snack: "Snack",
  dinner: "Dinner",
};

export function FastLogView({
  selectedDate,
  dietPreference,
  customFoods,
  recents,
  favoriteMeals,
  onAddLogs,
  onQuickLogRecent,
  onQuickLogFavorite,
  onDeleteFavorite,
  onOpenCustomFoodModal,
}: FastLogViewProps) {
  const [query, setQuery] = useState("");
  const [respectDiet, setRespectDiet] = useState(true);
  const [activeMeal, setActiveMeal] = useState<MealSlot>("lunch");
  const [selectedFood, setSelectedFood] = useState<FoodItem | null>(null);
  const [grams, setGrams] = useState(100);
  const [offResults, setOffResults] = useState<FoodItem[]>([]);
  const [searchingOff, setSearchingOff] = useState(false);
  const [offError, setOffError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [verdict, setVerdict] = useState<VerdictResponse | null>(null);
  const [verdictLoading, setVerdictLoading] = useState(false);

  const allLocal = useMemo(
    () => [...customFoods, ...VERIFIED_FOOD_DATABASE],
    [customFoods]
  );

  const localResults = useMemo(() => {
    if (query.trim().length < 1) return [];
    return searchFoods(
      query,
      allLocal,
      respectDiet ? dietPreference : undefined
    ).slice(0, 14);
  }, [query, allLocal, respectDiet, dietPreference]);

  const combined = useMemo(() => {
    const seen = new Set(localResults.map((f) => f.id));
    return [...localResults, ...offResults.filter((f) => !seen.has(f.id))];
  }, [localResults, offResults]);

  const previewMacros = useMemo(() => {
    if (!selectedFood) return null;
    return scaleMacros(selectedFood.per100g, grams);
  }, [selectedFood, grams]);

  useEffect(() => {
    if (!selectedFood || grams <= 0) return;
    let active = true;
    const timer = setTimeout(() => {
      if (selectedFood.source !== "OpenFoodFacts") {
        setVerdictLoading(true);
        api
          .getVerdict({
            scope: "food",
            foodId: selectedFood.id,
            grams,
          })
          .then((res) => {
            if (active) setVerdict(res);
          })
          .catch(() => {})
          .finally(() => {
            if (active) setVerdictLoading(false);
          });
      }
    }, 180);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [selectedFood, grams]);

  async function handleSearchOnline() {
    if (query.trim().length < 2) return;
    setSearchingOff(true);
    setOffError(null);
    try {
      const res = await api.searchOpenFoodFacts(query.trim());
      setOffResults(res.foods);
      if (res.foods.length === 0) {
        setOffError("No packaged matches found on Open Food Facts.");
      }
    } catch (err) {
      setOffError((err as Error).message);
    } finally {
      setSearchingOff(false);
    }
  }

  function handleSelectFood(food: FoodItem) {
    setSelectedFood(food);
    setGrams(food.servings[0]?.grams ?? 100);
  }

  async function handleConfirmAdd() {
    if (!selectedFood || grams <= 0) return;
    const macros = scaleMacros(selectedFood.per100g, grams);
    const entry: FoodLogEntry = {
      id: crypto.randomUUID(),
      date: selectedDate,
      meal: activeMeal,
      name: selectedFood.name,
      foodId: selectedFood.id,
      grams: Math.round(grams),
      ...macros,
      per100g: selectedFood.per100g,
      microsPer100g: selectedFood.microsPer100g,
      dataSource:
        selectedFood.dataSource ??
        (selectedFood.source === "OpenFoodFacts"
          ? "OpenFoodFacts"
          : selectedFood.source === "Custom"
            ? "Custom"
            : "IFCT 2017"),
      isEstimated: false,
      estimateLabel: "verified",
      source:
        selectedFood.source === "Custom"
          ? "custom"
          : selectedFood.source === "OpenFoodFacts"
            ? "barcode"
            : "verified_db",
      confidence: "high",
      createdAt: new Date().toISOString(),
    };
    setBusy(true);
    try {
      await onAddLogs([entry]);
      // Show what-you-get verdict for the logged item
      const v = await api.getVerdict({
        scope: "scan",
        title: `Added: ${selectedFood.name} (${grams}g)`,
        items: [
          {
            name: selectedFood.name,
            grams,
            ...macros,
            microsPer100g: selectedFood.microsPer100g,
            isEstimated: false,
          },
        ],
      });
      setVerdict(v);
      setSelectedFood(null);
      setQuery("");
      setOffResults([]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack-col">
      {/* Pinned Recents & Favorites for <10s logging */}
      <section className="ledger-card" aria-label="Recents and Favorites">
        <div className="card-head">
          <div>
            <h2>Quick Re-Log</h2>
            <p className="sub">
              One tap logs your usual foods and saved meals to{" "}
              <strong>{MEAL_LABELS[activeMeal]}</strong>
            </p>
          </div>
          <div className="segmented" style={{ marginBottom: 0, width: 320 }}>
            {(Object.keys(MEAL_LABELS) as MealSlot[]).map((slot) => (
              <button
                key={slot}
                type="button"
                className={`seg-tab ${activeMeal === slot ? "active" : ""}`}
                onClick={() => setActiveMeal(slot)}
              >
                {MEAL_LABELS[slot]}
              </button>
            ))}
          </div>
        </div>

        {favoriteMeals.length > 0 && (
          <div style={{ marginBottom: "0.8rem" }}>
            <span className="eyebrow">Favorite Meals</span>
            <div className="quick-rail" style={{ marginTop: "0.4rem" }}>
              {favoriteMeals.map((fav) => {
                const totalCal = fav.items.reduce(
                  (s, i) => s + scaleMacros(i.per100g, i.grams).calories,
                  0
                );
                return (
                  <div
                    key={fav.id}
                    className="quick-pill-card"
                    style={{ position: "relative" }}
                  >
                    <button
                      type="button"
                      className="btn-link"
                      style={{
                        textAlign: "left",
                        color: "var(--ink)",
                        paddingRight: 20,
                      }}
                      onClick={() => onQuickLogFavorite(fav)}
                    >
                      <Heart
                        size={12}
                        color="var(--terracotta)"
                        style={{ marginRight: 4 }}
                      />
                      {fav.name}
                    </button>
                    <span className="tabular">
                      {totalCal} kcal · {fav.items.length} item(s)
                    </span>
                    <button
                      type="button"
                      className="btn-ghost"
                      style={{
                        position: "absolute",
                        top: 4,
                        right: 4,
                        padding: 4,
                      }}
                      aria-label={`Delete ${fav.name}`}
                      onClick={() => onDeleteFavorite(fav.id)}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div>
          <span className="eyebrow">Recent Foods</span>
          {recents.length === 0 ? (
            <p className="sub small" style={{ marginTop: "0.35rem" }}>
              Your recently logged foods will show up here for 1-tap re-logging.
            </p>
          ) : (
            <div className="quick-rail" style={{ marginTop: "0.4rem" }}>
              {recents.map((r) => {
                const m = scaleMacros(r.per100g, r.grams);
                return (
                  <button
                    key={r.key}
                    type="button"
                    className="quick-pill-card"
                    onClick={() => onQuickLogRecent(r, activeMeal)}
                  >
                    <strong>+ {r.name}</strong>
                    <span className="tabular">
                      {r.grams}g · {m.calories} kcal · {m.proteinG}g P
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </section>

      <div className="split-layout">
        {/* Search as you type */}
        <section className="ledger-card" aria-label="Search foods">
          <div className="card-head">
            <div>
              <h2>Search Foods</h2>
              <p className="sub">
                USDA FoodData Central & IFCT 2017 reference entries
              </p>
            </div>
            <button
              type="button"
              className="btn-outline small"
              onClick={onOpenCustomFoodModal}
            >
              + Custom Food
            </button>
          </div>

          <div className="inline-row" style={{ marginBottom: "0.65rem" }}>
            <div className="search-bar">
              <Search size={15} aria-hidden="true" />
              <input
                type="search"
                placeholder="Type roti, chawal, paneer, anda, dahi, dal, oats..."
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  if (offResults.length > 0) setOffResults([]);
                }}
                aria-label="Search foods as you type"
              />
            </div>
            <button
              type="button"
              className="btn-outline small"
              disabled={searchingOff || query.trim().length < 2}
              onClick={handleSearchOnline}
            >
              <Globe size={14} />
              {searchingOff ? "Searching..." : "Packaged"}
            </button>
          </div>

          <label className="inline-row sub small" style={{ marginBottom: "0.75rem", cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={respectDiet}
              onChange={(e) => setRespectDiet(e.target.checked)}
            />
            <span>Show only {dietPreference} foods</span>
          </label>

          {offError && <p className="notice-calm">{offError}</p>}

          {selectedFood && previewMacros && (
            <div className="ledger-card sand" style={{ marginBottom: "0.85rem" }}>
              <div className="diary-top">
                <div>
                  <strong>{selectedFood.name}</strong>
                  <div className="inline-row" style={{ marginTop: 4 }}>
                    <span className="badge-verified">
                      {selectedFood.dataSource || selectedFood.source}
                    </span>
                    <span className="sub small">{selectedFood.state}</span>
                  </div>
                </div>
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() => setSelectedFood(null)}
                >
                  Close
                </button>
              </div>

              <div className="chip-row" style={{ margin: "0.65rem 0" }}>
                {selectedFood.servings.map((s) => (
                  <button
                    key={s.label}
                    type="button"
                    className={`chip ${grams === s.grams ? "active" : ""}`}
                    onClick={() => setGrams(s.grams)}
                  >
                    {s.label}
                  </button>
                ))}
              </div>

              <div style={{ marginBottom: "0.65rem" }}>
                <IndianUnitPicker onSelectGrams={setGrams} compact />
              </div>

              <div className="stack-col" style={{ gap: "0.5rem" }}>
                <div className="inline-row">
                  <input
                    type="range"
                    min={10}
                    max={400}
                    step={5}
                    value={Math.min(400, grams)}
                    onChange={(e) => setGrams(Number(e.target.value))}
                    style={{ flex: 1 }}
                    aria-label="Portion weight in grams"
                  />
                  <input
                    type="number"
                    min={1}
                    max={2500}
                    value={grams}
                    onChange={(e) =>
                      setGrams(Math.max(1, Number(e.target.value) || 1))
                    }
                    style={{ width: 78 }}
                  />
                  <span>g</span>
                </div>

                <div className="inline-row tabular">
                  <strong>{previewMacros.calories} kcal</strong>
                  <span>·</span>
                  <span>{previewMacros.proteinG}g Protein</span>
                  <span>·</span>
                  <span>{previewMacros.carbsG}g Carbs</span>
                  <span>·</span>
                  <span>{previewMacros.fatG}g Fat</span>
                </div>

                <button
                  type="button"
                  className="btn-primary full"
                  disabled={busy}
                  onClick={handleConfirmAdd}
                >
                  <Plus size={15} />
                  {busy
                    ? "Logging..."
                    : `Log ${grams}g to ${MEAL_LABELS[activeMeal]}`}
                </button>
              </div>
            </div>
          )}

          {query.trim().length === 0 ? (
            <p className="sub small">
              Start typing a food name to search verified nutrition entries.
            </p>
          ) : (
            <ul className="food-list">
              {combined.map((food) => {
                const defaultG = food.servings[0]?.grams ?? 100;
                const m = scaleMacros(food.per100g, defaultG);
                return (
                  <li key={food.id}>
                    <button
                      type="button"
                      className={`food-row-btn ${
                        selectedFood?.id === food.id ? "active" : ""
                      }`}
                      onClick={() => handleSelectFood(food)}
                    >
                      <div>
                        <strong>{food.name}</strong>
                        <div className="sub small">
                          {food.servings[0]?.label ?? "100g"} ·{" "}
                          {food.dataSource || food.source}
                        </div>
                      </div>
                      <div className="tabular" style={{ textAlign: "right" }}>
                        <strong>{m.calories} kcal</strong>
                        <div className="sub small">
                          {m.proteinG}g P · {m.carbsG}g C
                        </div>
                      </div>
                    </button>
                  </li>
                );
              })}
              {combined.length === 0 && (
                <li className="sub small">
                  No local match for &ldquo;{query}&rdquo;. Try{" "}
                  <strong>Packaged</strong> for barcodes/brands.
                </li>
              )}
            </ul>
          )}
        </section>

        {/* What You Get live preview */}
        <div>
          {verdict || verdictLoading ? (
            <VerdictPanel verdict={verdict} loading={verdictLoading} />
          ) : (
            <section className="ledger-card sand">
              <span className="eyebrow">What you get</span>
              <h2 style={{ margin: "0.2rem 0 0.4rem" }}>
                Nutrient Breakdown
              </h2>
              <p className="sub">
                Pick any food or log a meal to see exact % of your daily ICMR-NIN
                vitamins, minerals, fiber, and macros.
              </p>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
