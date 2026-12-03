import { Check, Plus, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { api, type SuggestionsApiResponse } from "../api";
import type { SuggestionFilter } from "../shared/foodSuggester";
import type {
  AiMealIdea,
  FoodLogEntry,
  MealSlot,
  SuggestionItem,
} from "../shared/types";

interface SuggestionsViewProps {
  selectedDate: string;
  hasGeminiKey: boolean;
  onAddLogs: (entries: FoodLogEntry[]) => Promise<void>;
}

const FILTERS: Array<{ id: SuggestionFilter; label: string }> = [
  { id: "all", label: "Best Fit" },
  { id: "combos", label: "Meal Combos" },
  { id: "indian", label: "Indian Home Food" },
  { id: "high_protein", label: "Protein Rich" },
  { id: "quick", label: "Quick & Easy" },
];

export function SuggestionsView({
  selectedDate,
  hasGeminiKey,
  onAddLogs,
}: SuggestionsViewProps) {
  const [filter, setFilter] = useState<SuggestionFilter>("all");
  const [meal, setMeal] = useState<MealSlot>("snack");
  const [data, setData] = useState<SuggestionsApiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loggedId, setLoggedId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [aiIdeas, setAiIdeas] = useState<AiMealIdea[]>([]);
  const [loadingAi, setLoadingAi] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    api
      .getSuggestions(selectedDate, filter)
      .then((res) => {
        if (active) setData(res);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedDate, filter]);

  async function handleLogSuggestion(sugg: SuggestionItem) {
    setBusyId(sugg.id);
    try {
      const entries: FoodLogEntry[] = sugg.items.map((item) => ({
        id: crypto.randomUUID(),
        date: selectedDate,
        meal,
        name: item.food.name,
        foodId: item.food.id,
        grams: item.grams,
        calories: item.macros.calories,
        proteinG: item.macros.proteinG,
        carbsG: item.macros.carbsG,
        fatG: item.macros.fatG,
        fiberG: item.macros.fiberG,
        per100g: item.food.per100g,
        microsPer100g: item.food.microsPer100g,
        dataSource: item.food.dataSource ?? "IFCT 2017",
        isEstimated: false,
        estimateLabel: "verified",
        source: item.food.source === "Custom" ? "custom" : "verified_db",
        confidence: "high",
        notes: `Suggested (${sugg.fitScore}% fit)`,
        createdAt: new Date().toISOString(),
      }));
      await onAddLogs(entries);
      setLoggedId(sugg.id);
      const refreshed = await api.getSuggestions(selectedDate, filter);
      setData(refreshed);
      setTimeout(() => setLoggedId(null), 2000);
    } finally {
      setBusyId(null);
    }
  }

  async function handleAskGemini() {
    if (!data) return;
    setLoadingAi(true);
    setAiError(null);
    try {
      const res = await api.getAiMealSuggestions({
        remaining: data.remaining,
        cuisineFocus: filter === "indian" ? "indian" : "any",
      });
      setAiIdeas(res.ideas);
    } catch (err) {
      setAiError((err as Error).message);
    } finally {
      setLoadingAi(false);
    }
  }

  async function handleLogAiIdea(idea: AiMealIdea, idx: number) {
    const id = `ai-idea-${idx}`;
    setBusyId(id);
    try {
      const totalGrams = Math.max(
        1,
        idea.ingredients.reduce((sum, i) => sum + i.grams, 0)
      );
      const factor = 100 / totalGrams;
      await onAddLogs([
        {
          id: crypto.randomUUID(),
          date: selectedDate,
          meal,
          name: idea.title,
          grams: totalGrams,
          calories: idea.calories,
          proteinG: idea.proteinG,
          carbsG: idea.carbsG,
          fatG: idea.fatG,
          fiberG: 0,
          per100g: {
            calories: Math.round(idea.calories * factor),
            proteinG: Math.round(idea.proteinG * factor * 10) / 10,
            carbsG: Math.round(idea.carbsG * factor * 10) / 10,
            fatG: Math.round(idea.fatG * factor * 10) / 10,
            fiberG: 0,
          },
          dataSource: "AI Estimate",
          isEstimated: true,
          estimateLabel: "estimated",
          source: "ai_text",
          notes: idea.ingredients.map((i) => `${i.name} ${i.grams}g`).join(", "),
          createdAt: new Date().toISOString(),
        },
      ]);
      setLoggedId(id);
      setTimeout(() => setLoggedId(null), 2000);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="ledger-card" aria-label="Food suggestions to finish your goal">
      <div className="card-head">
        <div>
          <span className="eyebrow">Goal Completion</span>
          <h2>What to Eat Next</h2>
          <p className="sub">
            {data?.statusSummary || "Calculating your remaining balance..."}
          </p>
        </div>

        <div className="inline-row">
          <select
            value={meal}
            onChange={(e) => setMeal(e.target.value as MealSlot)}
            aria-label="Target meal slot"
          >
            <option value="breakfast">Breakfast</option>
            <option value="lunch">Lunch</option>
            <option value="snack">Snack</option>
            <option value="dinner">Dinner</option>
          </select>

          {hasGeminiKey && (
            <button
              type="button"
              className="btn-secondary small"
              disabled={loadingAi || !data}
              onClick={handleAskGemini}
            >
              <Sparkles size={14} />
              {loadingAi ? "Thinking..." : "Gemini Meal Ideas"}
            </button>
          )}
        </div>
      </div>

      {data && (
        <div className="stat-pair tabular" style={{ marginBottom: "0.9rem" }}>
          <div className="stat-tile">
            <span>Remaining Calories</span>
            <strong>{data.remaining.calories} kcal</strong>
          </div>
          <div className="stat-tile">
            <span>Protein Left</span>
            <strong>{data.remaining.proteinG}g</strong>
          </div>
          <div className="stat-tile">
            <span>Carbs Left</span>
            <strong>{data.remaining.carbsG}g</strong>
          </div>
          <div className="stat-tile">
            <span>Fat Headroom</span>
            <strong>{data.remaining.fatG}g</strong>
          </div>
        </div>
      )}

      {aiError && <p className="notice-calm">{aiError}</p>}

      {aiIdeas.length > 0 && (
        <div style={{ marginBottom: "1rem" }}>
          <h3 style={{ marginBottom: "0.5rem" }}>Gemini Custom Meal Ideas</h3>
          <div className="coverage-grid" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))" }}>
            {aiIdeas.map((idea, idx) => {
              const id = `ai-idea-${idx}`;
              return (
                <article key={id} className="diary-item">
                  <div className="diary-top">
                    <span className="badge-estimated">AI Estimated</span>
                    <span className="sub small">{idea.prepMinutes} min</span>
                  </div>
                  <strong>{idea.title}</strong>
                  <ul className="diary-list">
                    {idea.ingredients.map((ing) => (
                      <li key={ing.name} className="inline-row sub small" style={{ justifyContent: "space-between" }}>
                        <span>{ing.name}</span>
                        <strong className="tabular">{ing.grams}g</strong>
                      </li>
                    ))}
                  </ul>
                  <div className="inline-row tabular">
                    <strong>{idea.calories} kcal</strong>
                    <span className="sub small">{idea.proteinG}g P</span>
                    <span className="sub small">{idea.carbsG}g C</span>
                  </div>
                  <p className="sub small">{idea.whyItFits}</p>
                  <button
                    type="button"
                    className="btn-primary full"
                    disabled={busyId === id}
                    onClick={() => handleLogAiIdea(idea, idx)}
                  >
                    {loggedId === id ? (
                      <>
                        <Check size={14} /> Logged
                      </>
                    ) : (
                      <>
                        <Plus size={14} /> Log to {meal}
                      </>
                    )}
                  </button>
                </article>
              );
            })}
          </div>
        </div>
      )}

      <div className="chip-row" role="tablist" aria-label="Suggestion filter" style={{ marginBottom: "0.85rem" }}>
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            role="tab"
            aria-selected={filter === f.id}
            className={`chip ${filter === f.id ? "active" : ""}`}
            onClick={() => setFilter(f.id)}
          >
            {f.label}
          </button>
        ))}
      </div>

      {loading && !data ? (
        <p className="sub">Finding portions that fit your remaining targets...</p>
      ) : (
        <div
          className="coverage-grid"
          style={{ gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))" }}
        >
          {data?.suggestions.map((sugg) => (
            <article key={sugg.id} className="diary-item">
              <div className="diary-top">
                <span className="badge-verified">{sugg.tag}</span>
                <span className="status-pill status-covered tabular">
                  {sugg.fitScore}% fit
                </span>
              </div>

              <div>
                <strong>{sugg.title}</strong>
                <div className="sub small" style={{ color: "var(--terracotta)", fontWeight: 600 }}>
                  {sugg.subtitle}
                </div>
              </div>

              <ul className="diary-list">
                {sugg.items.map((item) => (
                  <li
                    key={item.food.id}
                    className="inline-row sub small"
                    style={{ justifyContent: "space-between" }}
                  >
                    <span>
                      {item.food.name.split("(")[0].trim()} ({item.grams}g)
                    </span>
                    <span className="tabular">
                      {item.macros.calories} kcal · {item.macros.proteinG}g P
                    </span>
                  </li>
                ))}
              </ul>

              <div className="inline-row tabular">
                <strong>{sugg.totals.calories} kcal</strong>
                <span className="sub small">{sugg.totals.proteinG}g P</span>
                <span className="sub small">{sugg.totals.carbsG}g C</span>
                <span className="sub small">{sugg.totals.fatG}g F</span>
              </div>

              <p className="sub small" style={{ flex: 1 }}>
                {sugg.reason}
              </p>

              <button
                type="button"
                className="btn-primary full"
                disabled={busyId === sugg.id}
                onClick={() => handleLogSuggestion(sugg)}
              >
                {loggedId === sugg.id ? (
                  <>
                    <Check size={15} /> Logged to {meal}
                  </>
                ) : (
                  <>
                    <Plus size={15} /> Log to {meal}
                  </>
                )}
              </button>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
