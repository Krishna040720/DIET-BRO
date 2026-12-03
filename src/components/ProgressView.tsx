import { Bell, Droplets, Flame, TrendingDown, TrendingUp } from "lucide-react";
import { useMemo, useState } from "react";
import {
  computeWeightTrend,
  round1,
  shiftIsoDate,
  sumLogs,
} from "../shared/nutritionEngine";
import type {
  FoodLogEntry,
  NutritionTargets,
  StreakSummary,
  UserProfile,
  WeightEntry,
} from "../shared/types";
import type { MealReminderConfig } from "../utils/mealReminders";

interface ProgressViewProps {
  profile: UserProfile;
  targets: NutritionTargets;
  logs: FoodLogEntry[];
  weightHistory: WeightEntry[];
  waterMl: number;
  todayDate: string;
  streaks: StreakSummary | null;
  reminders: MealReminderConfig[];
  onUpdateReminders: (next: MealReminderConfig[]) => void;
  onTestReminder: () => void;
  onLogWeight: (entry: WeightEntry) => Promise<void>;
  onAdjustWater: (deltaMl: number) => Promise<void>;
  onOpenOnboarding: () => void;
}

export function ProgressView({
  profile,
  targets,
  logs,
  weightHistory,
  waterMl,
  todayDate,
  streaks,
  reminders,
  onUpdateReminders,
  onTestReminder,
  onLogWeight,
  onAdjustWater,
  onOpenOnboarding,
}: ProgressViewProps) {
  const [newWeightKg, setNewWeightKg] = useState<number>(profile.weightKg);
  const [weightDate, setWeightDate] = useState<string>(todayDate);
  const [weightNote, setWeightNote] = useState<string>("");
  const [notifStatus, setNotifStatus] = useState<string>(() =>
    typeof Notification !== "undefined" ? Notification.permission : "unsupported"
  );

  async function handleEnableNotifications() {
    if (typeof Notification === "undefined") {
      setNotifStatus("unsupported");
      return;
    }
    const perm = await Notification.requestPermission();
    setNotifStatus(perm);
  }

  const trend = useMemo(
    () => computeWeightTrend(weightHistory),
    [weightHistory]
  );

  // Compute 7-day weekly averages across active logged days in the last 7 days
  const weeklyStats = useMemo(() => {
    const days: string[] = [];
    for (let i = 6; i >= 0; i--) {
      days.push(shiftIsoDate(todayDate, -i));
    }
    const perDay = days.map((d) => {
      const entries = logs.filter((l) => l.date === d);
      return { date: d, count: entries.length, totals: sumLogs(entries) };
    });
    const active = perDay.filter((d) => d.count > 0);
    const denom = Math.max(1, active.length);
    return {
      activeDays: active.length,
      avgCalories: Math.round(
        active.reduce((s, d) => s + d.totals.calories, 0) / denom
      ),
      avgProteinG: round1(
        active.reduce((s, d) => s + d.totals.proteinG, 0) / denom
      ),
      avgCarbsG: round1(
        active.reduce((s, d) => s + d.totals.carbsG, 0) / denom
      ),
      avgFatG: round1(active.reduce((s, d) => s + d.totals.fatG, 0) / denom),
      avgFiberG: round1(
        active.reduce((s, d) => s + d.totals.fiberG, 0) / denom
      ),
      perDay,
    };
  }, [logs, todayDate]);

  const chartPoints = useMemo(() => {
    const pts = trend.sorted.slice(-14);
    if (pts.length < 2) return null;
    const minW = Math.min(...pts.map((p) => p.weightKg)) - 0.5;
    const maxW = Math.max(...pts.map((p) => p.weightKg)) + 0.5;
    const span = Math.max(1, maxW - minW);
    const coords = pts.map((p, idx) => {
      const x = 16 + (idx / (pts.length - 1)) * 268;
      const y = 92 - ((p.weightKg - minW) / span) * 70;
      return { x, y, ...p };
    });
    const pathD = coords
      .map(
        (c, i) => `${i === 0 ? "M" : "L"}${c.x.toFixed(1)},${c.y.toFixed(1)}`
      )
      .join(" ");
    return { coords, pathD };
  }, [trend.sorted]);

  async function handleSubmitWeight(e: React.FormEvent) {
    e.preventDefault();
    if (!Number.isFinite(newWeightKg) || newWeightKg < 30) return;
    await onLogWeight({
      date: weightDate,
      weightKg: round1(newWeightKg),
      note: weightNote.trim() || undefined,
    });
    setWeightNote("");
  }

  const last14Dates = useMemo(() => {
    const arr: string[] = [];
    for (let i = 13; i >= 0; i--) {
      arr.push(shiftIsoDate(todayDate, -i));
    }
    return arr;
  }, [todayDate]);

  const activeDateSet = new Set(logs.map((l) => l.date));

  return (
    <div className="stack-col">
      {/* Streaks + Water + Profile Summary */}
      <div className="split-layout equal">
        <section className="ledger-card" aria-label="Logging Streaks">
          <div className="card-head">
            <div>
              <span className="eyebrow">Consistency</span>
              <h2>Daily Streak</h2>
            </div>
            <Flame size={20} color="var(--terracotta)" />
          </div>

          <div className="stat-pair tabular" style={{ marginBottom: "0.85rem" }}>
            <div className="stat-tile">
              <span>Current Streak</span>
              <strong>{streaks?.currentStreak ?? 0} days</strong>
            </div>
            <div className="stat-tile">
              <span>Longest Streak</span>
              <strong>{streaks?.longestStreak ?? 0} days</strong>
            </div>
            <div className="stat-tile">
              <span>Total Active Days</span>
              <strong>{streaks?.totalDaysLogged ?? 0}</strong>
            </div>
          </div>

          <span className="sub small">Last 14 days</span>
          <div className="streak-dots" style={{ marginTop: "0.4rem" }}>
            {last14Dates.map((d) => {
              const active = activeDateSet.has(d);
              const dayNum = d.slice(-2);
              return (
                <div
                  key={d}
                  className={`streak-day ${active ? "active" : ""}`}
                  title={d}
                >
                  {dayNum}
                </div>
              );
            })}
          </div>
        </section>

        <section className="ledger-card" aria-label="Hydration and Body Setup">
          <div className="card-head">
            <div>
              <span className="eyebrow">Hydration & Profile</span>
              <h2>Daily Water & Body Plan</h2>
            </div>
            <button
              type="button"
              className="btn-outline small"
              onClick={onOpenOnboarding}
            >
              Edit Body & Mode
            </button>
          </div>

          <div className="stat-pair tabular" style={{ marginBottom: "0.85rem" }}>
            <div className="stat-tile">
              <span>Today&apos;s Water</span>
              <strong>{round1(waterMl / 1000)} L</strong>
              <small>Target {targets.waterLiters} L</small>
            </div>
            <div className="stat-tile">
              <span>Active Mode</span>
              <strong style={{ textTransform: "capitalize" }}>
                {profile.mode}
              </strong>
              <small>
                {profile.age}y · {profile.heightCm}cm · {profile.weightKg}kg
              </small>
            </div>
          </div>

          <div className="inline-row">
            <button
              type="button"
              className="btn-primary small"
              onClick={() => onAdjustWater(250)}
            >
              <Droplets size={14} /> +250 ml
            </button>
            <button
              type="button"
              className="btn-outline small"
              onClick={() => onAdjustWater(500)}
            >
              +500 ml
            </button>
            <button
              type="button"
              className="btn-ghost"
              disabled={waterMl <= 0}
              onClick={() => onAdjustWater(-250)}
            >
              -250 ml
            </button>
          </div>
        </section>
      </div>

      {/* Weekly Averages + Weight Chart */}
      <div className="split-layout equal">
        <section className="ledger-card" aria-label="7-Day Weekly Averages">
          <div className="card-head">
            <div>
              <span className="eyebrow">7-Day Average</span>
              <h2>Weekly Nutrition Averages</h2>
              <p className="sub small">
                {weeklyStats.activeDays === 0
                  ? "Log meals to see your 7-day average."
                  : `Averaged across ${weeklyStats.activeDays} logged day${
                      weeklyStats.activeDays === 1 ? "" : "s"
                    } in the last 7 days`}
              </p>
            </div>
          </div>

          <div className="stat-pair tabular">
            <div className="stat-tile">
              <span>Avg Calories</span>
              <strong>{weeklyStats.avgCalories} kcal</strong>
              <small>Target {targets.calories}</small>
            </div>
            <div className="stat-tile">
              <span>Avg Protein</span>
              <strong>{weeklyStats.avgProteinG}g</strong>
              <small>Target {targets.proteinG}g</small>
            </div>
            <div className="stat-tile">
              <span>Avg Carbs</span>
              <strong>{weeklyStats.avgCarbsG}g</strong>
              <small>Target {targets.carbsG}g</small>
            </div>
            <div className="stat-tile">
              <span>Avg Fiber</span>
              <strong>{weeklyStats.avgFiberG}g</strong>
              <small>Avg Fat {weeklyStats.avgFatG}g</small>
            </div>
          </div>
        </section>

        <section className="ledger-card" aria-label="Weight Chart and Check-in">
          <div className="card-head">
            <div>
              <span className="eyebrow">Weight Log</span>
              <h2>Weight Trend</h2>
              <p className="sub tabular">
                Latest:{" "}
                <strong>
                  {trend.latestKg ?? profile.weightKg} kg
                </strong>
                {trend.delta7dKg !== null && (
                  <>
                    {" "}
                    · Recent change:{" "}
                    <span className="inline-row" style={{ display: "inline-flex", gap: 3 }}>
                      {trend.delta7dKg < 0 ? (
                        <TrendingDown size={14} />
                      ) : (
                        <TrendingUp size={14} />
                      )}
                      {trend.delta7dKg > 0 ? "+" : ""}
                      {trend.delta7dKg} kg
                    </span>
                  </>
                )}
              </p>
            </div>
          </div>

          {chartPoints ? (
            <svg
              className="weight-chart"
              viewBox="0 0 300 110"
              role="img"
              aria-label="Weight history trend chart"
            >
              <path
                d={chartPoints.pathD}
                fill="none"
                stroke="var(--terracotta)"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {chartPoints.coords.map((pt) => (
                <g key={pt.date}>
                  <circle cx={pt.x} cy={pt.y} r="3.5" fill="var(--terracotta)" />
                  <title>
                    {pt.date}: {pt.weightKg} kg
                  </title>
                </g>
              ))}
            </svg>
          ) : (
            <p className="sub small" style={{ marginBottom: "0.75rem" }}>
              Log 2 or more weigh-ins to plot your trend line.
            </p>
          )}

          <form
            onSubmit={handleSubmitWeight}
            className="inline-row"
            style={{ marginTop: "0.75rem" }}
          >
            <input
              type="date"
              value={weightDate}
              onChange={(e) => setWeightDate(e.target.value)}
              aria-label="Weight date"
            />
            <input
              type="number"
              min={30}
              max={300}
              step={0.1}
              value={newWeightKg}
              onChange={(e) => setNewWeightKg(Number(e.target.value))}
              style={{ width: 88 }}
              aria-label="Weight in kg"
            />
            <input
              type="text"
              placeholder="Note (e.g. morning)"
              value={weightNote}
              onChange={(e) => setWeightNote(e.target.value)}
              style={{ flex: 1 }}
            />
            <button type="submit" className="btn-primary small">
              Log kg
            </button>
          </form>
        </section>
      </div>

      {/* Meal-Time Reminders */}
      <section className="ledger-card" aria-label="Meal-Time Reminders">
        <div className="card-head">
          <div>
            <span className="eyebrow">Daily Rhythm</span>
            <h2>Meal-Time Reminders</h2>
            <p className="sub small">
              Gentle nudges at your usual meal hours — fires inside the app and
              as browser notifications when permitted.
            </p>
          </div>
          <div className="inline-row">
            {notifStatus !== "granted" && notifStatus !== "unsupported" && (
              <button
                type="button"
                className="btn-outline small"
                onClick={handleEnableNotifications}
              >
                <Bell size={13} /> Enable Notifications
              </button>
            )}
            <button
              type="button"
              className="btn-ghost"
              onClick={onTestReminder}
            >
              Test reminder
            </button>
          </div>
        </div>

        <div className="form-grid">
          {reminders.map((rem) => (
            <div
              key={rem.meal}
              className="diary-item"
              style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}
            >
              <label className="inline-row" style={{ cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={rem.enabled}
                  onChange={(e) =>
                    onUpdateReminders(
                      reminders.map((r) =>
                        r.meal === rem.meal
                          ? { ...r, enabled: e.target.checked }
                          : r
                      )
                    )
                  }
                />
                <strong>{rem.label}</strong>
              </label>

              <input
                type="time"
                value={rem.time}
                onChange={(e) =>
                  onUpdateReminders(
                    reminders.map((r) =>
                      r.meal === rem.meal ? { ...r, time: e.target.value } : r
                    )
                  )
                }
                aria-label={`${rem.label} reminder time`}
              />
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
