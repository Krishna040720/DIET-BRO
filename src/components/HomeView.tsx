import {
  Calendar,
  Camera,
  ChevronLeft,
  ChevronRight,
  Copy,
  Droplets,
  Flame,
  Heart,
  Plus,
  Sparkles,
  Trash2,
} from "lucide-react";
import { useEffect, useState } from "react";
import { api, type RecentFoodItem } from "../api";
import { round1, scaleMacros, shiftIsoDate } from "../shared/nutritionEngine";
import type {
  DayType,
  FavoriteMeal,
  FoodLogEntry,
  MacroValues,
  MealSlot,
  NutritionTargets,
  StreakSummary,
  UserProfile,
  VerdictResponse,
} from "../shared/types";
import { VerdictPanel } from "./VerdictPanel";

interface HomeViewProps {
  profile: UserProfile;
  selectedDate: string;
  todayDate: string;
  onChangeDate: (date: string) => void;
  targets: NutritionTargets;
  consumed: MacroValues;
  dayLogs: FoodLogEntry[];
  waterMl: number;
  streaks: StreakSummary | null;
  recents: RecentFoodItem[];
  favoriteMeals: FavoriteMeal[];
  onSwitchDayType: (dayType: DayType) => Promise<void>;
  onAdjustWater: (deltaMl: number) => Promise<void>;
  onQuickLogRecent: (recent: RecentFoodItem) => Promise<void>;
  onQuickLogFavorite: (fav: FavoriteMeal) => Promise<void>;
  onCopyYesterday: () => Promise<number>;
  onUpdateLog: (id: string, patch: Partial<FoodLogEntry>) => Promise<void>;
  onDeleteLog: (id: string) => Promise<void>;
  onSaveFavoriteFromMeal: (meal: MealSlot, entries: FoodLogEntry[]) => Promise<void>;
  onNavigate: (tab: "scan" | "log" | "suggestions" | "progress") => void;
}

const MEAL_LABELS: Record<MealSlot, string> = {
  breakfast: "Breakfast",
  lunch: "Lunch",
  snack: "Snacks",
  dinner: "Dinner",
};

export function HomeView({
  profile,
  selectedDate,
  todayDate,
  onChangeDate,
  targets,
  consumed,
  dayLogs,
  waterMl,
  streaks,
  recents,
  favoriteMeals,
  onSwitchDayType,
  onAdjustWater,
  onQuickLogRecent,
  onQuickLogFavorite,
  onCopyYesterday,
  onUpdateLog,
  onDeleteLog,
  onSaveFavoriteFromMeal,
  onNavigate,
}: HomeViewProps) {
  const [dayVerdict, setDayVerdict] = useState<VerdictResponse | null>(null);
  const [showFullVerdict, setShowFullVerdict] = useState(false);
  const [copyMsg, setCopyMsg] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    api
      .getVerdict({ scope: "day", date: selectedDate })
      .then((res) => {
        if (active) setDayVerdict(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [selectedDate, dayLogs, profile.mode, profile.dayType]);

  const calLeft = Math.round(targets.calories - consumed.calories);
  const protLeft = round1(Math.max(0, targets.proteinG - consumed.proteinG));
  const protDone = consumed.proteinG >= targets.proteinG;

  const calPct = Math.min(
    100,
    Math.round((consumed.calories / Math.max(1, targets.calories)) * 100)
  );
  const protPct = Math.min(
    100,
    Math.round((consumed.proteinG / Math.max(1, targets.proteinG)) * 100)
  );
  const carbPct = Math.min(
    100,
    Math.round((consumed.carbsG / Math.max(1, targets.carbsG)) * 100)
  );
  const fatPct = Math.min(
    100,
    Math.round((consumed.fatG / Math.max(1, targets.fatG)) * 100)
  );

  async function handleCopyYesterdayClick() {
    setBusyId("copy-yest");
    setCopyMsg(null);
    try {
      const count = await onCopyYesterday();
      setCopyMsg(
        count > 0
          ? `Added ${count} item${count === 1 ? "" : "s"} from yesterday.`
          : "Nothing logged yesterday to copy yet."
      );
      setTimeout(() => setCopyMsg(null), 3000);
    } finally {
      setBusyId(null);
    }
  }

  async function handleStepGrams(entry: FoodLogEntry, nextGrams: number) {
    const clamped = Math.max(5, Math.round(nextGrams));
    const scaled = scaleMacros(entry.per100g, clamped);
    setBusyId(entry.id);
    try {
      await onUpdateLog(entry.id, { grams: clamped, ...scaled });
    } finally {
      setBusyId(null);
    }
  }

  const groupedLogs: Record<MealSlot, FoodLogEntry[]> = {
    breakfast: [],
    lunch: [],
    snack: [],
    dinner: [],
  };
  for (const l of dayLogs) {
    groupedLogs[l.meal]?.push(l);
  }

  return (
    <div className="stack-col">
      {/* Mode-adaptive Hero */}
      <section className="home-hero" aria-label="Daily Home Summary">
        <div className="hero-toolbar">
          <div className="date-nav">
            <button
              type="button"
              className="icon-btn"
              onClick={() => onChangeDate(shiftIsoDate(selectedDate, -1))}
              aria-label="Previous day"
            >
              <ChevronLeft size={16} />
            </button>
            <label className="date-pill">
              <Calendar size={14} aria-hidden="true" />
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => e.target.value && onChangeDate(e.target.value)}
                aria-label="Diary date"
              />
            </label>
            <button
              type="button"
              className="icon-btn"
              onClick={() => onChangeDate(shiftIsoDate(selectedDate, 1))}
              aria-label="Next day"
            >
              <ChevronRight size={16} />
            </button>
            {selectedDate !== todayDate && (
              <button
                type="button"
                className="btn-ghost"
                onClick={() => onChangeDate(todayDate)}
              >
                Today
              </button>
            )}
          </div>

          <div className="inline-row">
            {profile.mode === "gym" && (
              <div
                className="day-type-toggle"
                role="group"
                aria-label="Gym day type"
              >
                <button
                  type="button"
                  className={profile.dayType === "training" ? "active" : ""}
                  onClick={() => onSwitchDayType("training")}
                >
                  Training Day
                </button>
                <button
                  type="button"
                  className={profile.dayType === "rest" ? "active" : ""}
                  onClick={() => onSwitchDayType("rest")}
                >
                  Rest Day
                </button>
              </div>
            )}

            <button
              type="button"
              className="btn-outline small tabular"
              onClick={() => onAdjustWater(250)}
              title="Tap to add 250 ml water"
            >
              <Droplets size={13} />
              {round1(waterMl / 1000)}L / {targets.waterLiters}L (+250ml)
            </button>

            {streaks && streaks.currentStreak > 0 && (
              <span className="status-pill status-covered tabular">
                <Flame size={12} style={{ marginRight: 4 }} />
                {streaks.currentStreak}d streak
              </span>
            )}
          </div>
        </div>

        {profile.mode === "gym" ? (
          <div className="gym-hero-grid">
            <div className="gym-protein-callout">
              <span className="eyebrow">Protein left today</span>
              <div className={`giant-stat tabular ${protDone ? "sage" : ""}`}>
                {protDone ? "Goal hit" : `${protLeft}g`}
              </div>
              <p className="sub tabular">
                {consumed.proteinG}g eaten of {targets.proteinG}g target
              </p>
              <div className="track" style={{ marginTop: "0.4rem" }}>
                <div
                  className="fill fill-lake"
                  style={{ width: `${protPct}%` }}
                />
              </div>
            </div>

            <div className="macro-bars">
              <div className="bar-row">
                <div className="bar-head tabular">
                  <strong>Calories</strong>
                  <span>
                    <strong>{consumed.calories}</strong> / {targets.calories} kcal{" "}
                    <span className="sub small">
                      (
                      {calLeft >= 0
                        ? `${calLeft} left`
                        : `${Math.abs(calLeft)} above target`}
                      )
                    </span>
                  </span>
                </div>
                <div className="track">
                  <div
                    className="fill fill-terracotta"
                    style={{ width: `${calPct}%` }}
                  />
                </div>
              </div>

              <div className="bar-row">
                <div className="bar-head tabular">
                  <strong>Carbs</strong>
                  <span>
                    <strong>{consumed.carbsG}g</strong> / {targets.carbsG}g
                  </span>
                </div>
                <div className="track">
                  <div
                    className="fill fill-turmeric"
                    style={{ width: `${carbPct}%` }}
                  />
                </div>
              </div>

              <div className="bar-row">
                <div className="bar-head tabular">
                  <strong>Fats</strong>
                  <span>
                    <strong>{consumed.fatG}g</strong> / {targets.fatG}g
                  </span>
                </div>
                <div className="track">
                  <div
                    className="fill fill-sage"
                    style={{ width: `${fatPct}%` }}
                  />
                </div>
              </div>

              <p className="sub small tabular">
                {profile.dayType === "training" ? "Training" : "Rest"} target:{" "}
                {targets.calories} kcal · ~{targets.proteinPerMealG}g
                protein/meal
              </p>
            </div>
          </div>
        ) : (
          <div>
            <div className="everyday-hero-top">
              <div>
                <span className="eyebrow">Today&apos;s Nourishment</span>
                <div className="everyday-kcal-big tabular">
                  {consumed.calories}{" "}
                  <span className="sub" style={{ fontSize: "1rem" }}>
                    / {targets.calories} kcal
                  </span>
                </div>
              </div>
              <p className="sub tabular">
                {calLeft >= 0
                  ? `${calLeft} kcal room left today`
                  : `${Math.abs(calLeft)} kcal extra today — easy to balance`}
              </p>
            </div>

            {dayVerdict && (
              <p className="verdict-quote">{dayVerdict.summary}</p>
            )}

            {dayVerdict && (
              <div className="coverage-grid">
                {dayVerdict.nutrients
                  .filter((n) =>
                    [
                      "protein",
                      "fiber",
                      "calcium",
                      "iron",
                      "vitaminC",
                      "vitaminB12",
                    ].includes(n.key)
                  )
                  .map((row) => (
                    <div key={row.key} className="coverage-tile">
                      <div className="coverage-tile-top">
                        <strong>{row.label}</strong>
                        <span className={`status-pill status-${row.status}`}>
                          {row.percentOfDaily === null
                            ? "Unknown"
                            : `${row.percentOfDaily}%`}
                        </span>
                      </div>
                      <div className="track thin">
                        <div
                          className={`fill ${
                            row.status === "covered"
                              ? "fill-sage"
                              : row.status === "moderate"
                                ? "fill-lake"
                                : "fill-turmeric"
                          }`}
                          style={{
                            width: `${Math.min(100, row.percentOfDaily ?? 0)}%`,
                          }}
                        />
                      </div>
                    </div>
                  ))}
              </div>
            )}
          </div>
        )}

        <div className="quick-strip">
          <button
            type="button"
            className="btn-primary"
            onClick={() => onNavigate("scan")}
          >
            <Camera size={15} />
            Scan Food
          </button>
          <button
            type="button"
            className="btn-outline"
            onClick={() => onNavigate("log")}
          >
            <Plus size={15} />
            Quick Log
          </button>
          <button
            type="button"
            className="btn-outline"
            disabled={busyId === "copy-yest"}
            onClick={handleCopyYesterdayClick}
          >
            <Copy size={14} />
            {busyId === "copy-yest" ? "Copying..." : "Same as yesterday"}
          </button>
          <button
            type="button"
            className="btn-outline"
            onClick={() => onNavigate("suggestions")}
          >
            <Sparkles size={14} />
            What to eat next
          </button>
          <button
            type="button"
            className="btn-ghost"
            onClick={() => setShowFullVerdict((v) => !v)}
          >
            {showFullVerdict ? "Hide full verdict" : "See What You Get →"}
          </button>
        </div>

        {copyMsg && (
          <p className="notice-sage" style={{ marginTop: "0.75rem" }}>
            {copyMsg}
          </p>
        )}
      </section>

      {showFullVerdict && dayVerdict && (
        <VerdictPanel
          verdict={dayVerdict}
          onClose={() => setShowFullVerdict(false)}
        />
      )}

      {/* 1-Tap Recents & Favorites */}
      {(recents.length > 0 || favoriteMeals.length > 0) && (
        <section className="ledger-card" aria-label="1-tap recent and favorite foods">
          <div className="card-head" style={{ marginBottom: "0.65rem" }}>
            <div>
              <h2>Tap to Re-Log in 2 Seconds</h2>
              <p className="sub small">
                Your usual foods and saved favorite meals
              </p>
            </div>
          </div>

          <div className="quick-rail">
            {favoriteMeals.map((fav) => {
              const totalKcal = fav.items.reduce(
                (s, i) => s + scaleMacros(i.per100g, i.grams).calories,
                0
              );
              return (
                <button
                  key={fav.id}
                  type="button"
                  className="quick-pill-card"
                  onClick={() => onQuickLogFavorite(fav)}
                >
                  <div className="inline-row" style={{ gap: 4 }}>
                    <Heart size={12} color="var(--terracotta)" />
                    <strong>{fav.name}</strong>
                  </div>
                  <span className="tabular">
                    {totalKcal} kcal · {fav.items.length} item(s)
                  </span>
                </button>
              );
            })}

            {recents.slice(0, 8).map((r) => {
              const m = scaleMacros(r.per100g, r.grams);
              return (
                <button
                  key={r.key}
                  type="button"
                  className="quick-pill-card"
                  onClick={() => onQuickLogRecent(r)}
                >
                  <strong>+ {r.name}</strong>
                  <span className="tabular">
                    {r.grams}g · {m.calories} kcal · {m.proteinG}g P
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Today's Meals Ledger */}
      <section className="ledger-card" aria-label="Today's logged meals">
        <div className="card-head">
          <div>
            <h2>Today&apos;s Meals</h2>
            <p className="sub">
              {dayLogs.length === 0
                ? "Ready when you are — scan a plate or tap Quick Log above."
                : `${dayLogs.length} item${dayLogs.length === 1 ? "" : "s"} logged`}
            </p>
          </div>
        </div>

        {(Object.keys(MEAL_LABELS) as MealSlot[]).map((slot) => {
          const items = groupedLogs[slot];
          if (items.length === 0) return null;
          const slotCal = items.reduce((s, i) => s + i.calories, 0);
          const slotP = round1(items.reduce((s, i) => s + i.proteinG, 0));
          const slotC = round1(items.reduce((s, i) => s + i.carbsG, 0));

          return (
            <div key={slot} style={{ marginBottom: "1rem" }}>
              <div className="bar-head" style={{ marginBottom: "0.45rem" }}>
                <div className="inline-row">
                  <strong>{MEAL_LABELS[slot]}</strong>
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={() => onSaveFavoriteFromMeal(slot, items)}
                    title="Save this meal as a 1-tap favorite"
                  >
                    <Heart size={12} /> Save favorite
                  </button>
                </div>
                <span className="sub small tabular">
                  {slotCal} kcal · {slotP}g P · {slotC}g C
                </span>
              </div>

              <ul className="diary-list">
                {items.map((entry) => {
                  const isAi =
                    entry.isEstimated ||
                    entry.source === "ai_scan" ||
                    entry.source === "ai_db_matched" ||
                    entry.source === "ai_text";
                  const isRough =
                    entry.estimateLabel === "rough" ||
                    entry.source === "ai_scan";

                  return (
                    <li key={entry.id} className="diary-item">
                      <div className="diary-top">
                        <div className="inline-row">
                          <strong>{entry.name}</strong>
                          {isRough ? (
                            <span className="badge-rough">
                              Estimated · Rough
                            </span>
                          ) : isAi ? (
                            <span className="badge-estimated">Estimated</span>
                          ) : (
                            <span className="badge-verified">
                              {entry.dataSource || "Verified"}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          className="icon-btn soft"
                          disabled={busyId === entry.id}
                          onClick={() => onDeleteLog(entry.id)}
                          aria-label={`Delete ${entry.name}`}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>

                      <div className="diary-bottom">
                        <div className="inline-row">
                          <button
                            type="button"
                            className="mini-step"
                            disabled={busyId === entry.id}
                            onClick={() =>
                              handleStepGrams(entry, entry.grams - 10)
                            }
                          >
                            -10g
                          </button>
                          <span className="tabular">
                            <strong>{entry.grams}g</strong>
                          </span>
                          <button
                            type="button"
                            className="mini-step"
                            disabled={busyId === entry.id}
                            onClick={() =>
                              handleStepGrams(entry, entry.grams + 10)
                            }
                          >
                            +10g
                          </button>
                        </div>

                        <div className="inline-row tabular">
                          <strong>{entry.calories} kcal</strong>
                          <span className="sub small">{entry.proteinG}g P</span>
                          <span className="sub small">{entry.carbsG}g C</span>
                          <span className="sub small">{entry.fatG}g F</span>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </section>
    </div>
  );
}
