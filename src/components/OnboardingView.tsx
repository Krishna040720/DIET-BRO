import { Dumbbell, Leaf } from "lucide-react";
import { useEffect, useState } from "react";
import { api, type ProfilePreviewResponse } from "../api";
import {
  ACTIVITY_MULTIPLIERS,
  GOAL_CONFIGS,
  round1,
} from "../shared/nutritionEngine";
import type {
  ActivityLevel,
  AppMode,
  DietPreference,
  GoalType,
  Sex,
  UserProfile,
} from "../shared/types";

interface OnboardingViewProps {
  initialProfile: UserProfile;
  onComplete: (profile: UserProfile) => Promise<void>;
  onCancel?: () => void;
}

export function OnboardingView({
  initialProfile,
  onComplete,
  onCancel,
}: OnboardingViewProps) {
  const [draft, setDraft] = useState<UserProfile>(initialProfile);
  const [heightUnit, setHeightUnit] = useState<"cm" | "ftin">("cm");
  const [weightUnit, setWeightUnit] = useState<"kg" | "lbs">("kg");
  const [preview, setPreview] = useState<ProfilePreviewResponse | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const totalInches = Math.round(draft.heightCm / 2.54);
  const feet = Math.floor(totalInches / 12);
  const inches = totalInches % 12;

  function setFtIn(nextFt: number, nextIn: number) {
    const cm = round1((nextFt * 12 + nextIn) * 2.54);
    setDraft((d) => ({ ...d, heightCm: Math.max(100, Math.min(250, cm)) }));
  }

  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      api
        .previewProfile(draft)
        .then((res) => {
          if (active) {
            setPreview(res);
            setPreviewError(null);
          }
        })
        .catch((err) => {
          if (active) setPreviewError((err as Error).message);
        });
    }, 120);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [draft]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await onComplete(draft);
    } finally {
      setSaving(false);
    }
  }

  function handleSelectMode(mode: AppMode) {
    setDraft((d) => ({
      ...d,
      mode,
      proteinPerKg: mode === "gym" ? 2.0 : 1.25,
    }));
  }

  return (
    <div className="onboarding-wrap">
      <div className="ledger-card">
        <div className="card-head">
          <div>
            <span className="eyebrow">Welcome to Diet bro</span>
            <h2>Set up your daily guide</h2>
            <p className="sub">
              Pick how you like to track — same food diary, tailored home screen.
              You can switch modes anytime.
            </p>
          </div>
          {onCancel && (
            <button type="button" className="btn-ghost" onClick={onCancel}>
              Back
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="stack-col">
          <div className="mode-choice-grid" role="radiogroup" aria-label="Tracking mode">
            <button
              type="button"
              className={`mode-card ${draft.mode === "gym" ? "active" : ""}`}
              onClick={() => handleSelectMode("gym")}
            >
              <div className="inline-row">
                <Dumbbell size={18} />
                <h3>Gym mode</h3>
              </div>
              <p className="sub small">
                Protein left today front-and-center, plus Training vs. Rest day
                calorie and carb targets.
              </p>
            </button>

            <button
              type="button"
              className={`mode-card ${draft.mode === "everyday" ? "active" : ""}`}
              onClick={() => handleSelectMode("everyday")}
            >
              <div className="inline-row">
                <Leaf size={18} />
                <h3>Everyday mode</h3>
              </div>
              <p className="sub small">
                Calories plus clear vitamin, mineral & fiber bars showing what
                today&apos;s food covers and what is low.
              </p>
            </button>
          </div>

          <div className="split-layout">
            <div className="stack-col">
              <div className="form-grid">
                <label className="field">
                  <span>Your Name</span>
                  <input
                    type="text"
                    required
                    value={draft.name}
                    onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  />
                </label>

                <label className="field">
                  <span>Sex</span>
                  <select
                    value={draft.sex}
                    onChange={(e) =>
                      setDraft({ ...draft, sex: e.target.value as Sex })
                    }
                  >
                    <option value="male">Male</option>
                    <option value="female">Female</option>
                  </select>
                </label>

                <label className="field">
                  <span>Age</span>
                  <input
                    type="number"
                    required
                    min={13}
                    max={100}
                    value={draft.age}
                    onChange={(e) =>
                      setDraft({ ...draft, age: Number(e.target.value) || 18 })
                    }
                  />
                </label>

                <div className="field">
                  <div className="field-top">
                    <span>Height</span>
                    <button
                      type="button"
                      className="btn-link"
                      onClick={() =>
                        setHeightUnit((u) => (u === "cm" ? "ftin" : "cm"))
                      }
                    >
                      {heightUnit === "cm" ? "Use ft/in" : "Use cm"}
                    </button>
                  </div>
                  {heightUnit === "cm" ? (
                    <input
                      type="number"
                      required
                      min={100}
                      max={250}
                      step={0.5}
                      value={draft.heightCm}
                      onChange={(e) =>
                        setDraft({ ...draft, heightCm: Number(e.target.value) })
                      }
                    />
                  ) : (
                    <div className="inline-row">
                      <input
                        type="number"
                        min={3}
                        max={8}
                        style={{ width: 70 }}
                        value={feet}
                        onChange={(e) => setFtIn(Number(e.target.value), inches)}
                      />
                      <span>ft</span>
                      <input
                        type="number"
                        min={0}
                        max={11}
                        style={{ width: 70 }}
                        value={inches}
                        onChange={(e) => setFtIn(feet, Number(e.target.value))}
                      />
                      <span>in</span>
                    </div>
                  )}
                </div>

                <div className="field">
                  <div className="field-top">
                    <span>Weight ({weightUnit})</span>
                    <button
                      type="button"
                      className="btn-link"
                      onClick={() =>
                        setWeightUnit((u) => (u === "kg" ? "lbs" : "kg"))
                      }
                    >
                      {weightUnit === "kg" ? "Use lbs" : "Use kg"}
                    </button>
                  </div>
                  <input
                    type="number"
                    required
                    min={weightUnit === "kg" ? 30 : 66}
                    max={weightUnit === "kg" ? 300 : 660}
                    step={0.1}
                    value={
                      weightUnit === "kg"
                        ? draft.weightKg
                        : round1(draft.weightKg * 2.20462)
                    }
                    onChange={(e) => {
                      const raw = Number(e.target.value);
                      const kg =
                        weightUnit === "kg" ? raw : round1(raw / 2.20462);
                      setDraft({ ...draft, weightKg: kg });
                    }}
                  />
                </div>

                <label className="field">
                  <span>Food Preference</span>
                  <select
                    value={draft.dietPreference}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        dietPreference: e.target.value as DietPreference,
                      })
                    }
                  >
                    <option value="omnivore">All foods (Veg + Non-Veg)</option>
                    <option value="eggetarian">Vegetarian + Eggs</option>
                    <option value="vegetarian">Vegetarian</option>
                    <option value="vegan">Vegan</option>
                  </select>
                </label>
              </div>

              <div className="form-grid">
                <label className="field">
                  <span>Activity Level</span>
                  <select
                    value={draft.activityLevel}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        activityLevel: e.target.value as ActivityLevel,
                      })
                    }
                  >
                    {(
                      Object.keys(ACTIVITY_MULTIPLIERS) as ActivityLevel[]
                    ).map((lvl) => (
                      <option key={lvl} value={lvl}>
                        {ACTIVITY_MULTIPLIERS[lvl].label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="field">
                  <span>Goal</span>
                  <select
                    value={draft.goal}
                    onChange={(e) => {
                      const nextGoal = e.target.value as GoalType;
                      setDraft({
                        ...draft,
                        goal: nextGoal,
                        proteinPerKg:
                          draft.mode === "gym"
                            ? GOAL_CONFIGS[nextGoal].defaultProteinPerKg
                            : 1.25,
                      });
                    }}
                  >
                    {(Object.keys(GOAL_CONFIGS) as GoalType[]).map((g) => (
                      <option key={g} value={g}>
                        {GOAL_CONFIGS[g].label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </div>

            {/* Live Preview from /api/profile/preview */}
            <div className="ledger-card sand">
              <span className="eyebrow">Live Daily Target Preview</span>
              {preview ? (
                <div className="stack-col" style={{ marginTop: "0.6rem" }}>
                  <div className="stat-pair tabular">
                    <div className="stat-tile">
                      <span>Daily Calories</span>
                      <strong>{preview.targets.calories} kcal</strong>
                      <small>TDEE {preview.targets.tdee} kcal</small>
                    </div>
                    <div className="stat-tile">
                      <span>Protein</span>
                      <strong>{preview.targets.proteinG}g</strong>
                      <small>{preview.targets.proteinCalPct}% of energy</small>
                    </div>
                    <div className="stat-tile">
                      <span>Carbs</span>
                      <strong>{preview.targets.carbsG}g</strong>
                      <small>Fats {preview.targets.fatG}g</small>
                    </div>
                    <div className="stat-tile">
                      <span>Water & Fiber</span>
                      <strong>{preview.targets.waterLiters}L</strong>
                      <small>{preview.rda.fiberG}g fiber/day</small>
                    </div>
                  </div>

                  {draft.mode === "gym" && (
                    <p className="sub small tabular">
                      Training day:{" "}
                      <strong>{preview.targets.trainingDayCalories} kcal</strong> ·
                      Rest day:{" "}
                      <strong>{preview.targets.restDayCalories} kcal</strong>
                    </p>
                  )}

                  <p className="sub small tabular">
                    ICMR-NIN highlights for age {draft.age}: Calcium{" "}
                    <strong>{preview.rda.calciumMg} mg</strong> · Iron{" "}
                    <strong>{preview.rda.ironMg} mg</strong> · Vit C{" "}
                    <strong>{preview.rda.vitaminCMg} mg</strong> · B12{" "}
                    <strong>{preview.rda.vitaminB12Mcg} mcg</strong>
                  </p>

                  {(preview.ageGuardTriggered || preview.targets.safetyNote) && (
                    <p className="notice-calm">
                      {preview.targets.safetyNote}
                    </p>
                  )}
                </div>
              ) : (
                <p className="sub">
                  {previewError || "Calculating your personal targets..."}
                </p>
              )}
            </div>
          </div>

          <button type="submit" className="btn-primary full" disabled={saving}>
            {saving ? "Saving your setup..." : "Start Tracking with Diet bro"}
          </button>

          <p className="sub small" style={{ textAlign: "center" }}>
            Informational estimates only — not medical advice. For any health
            condition, please check with a doctor or registered dietitian.
          </p>
        </form>
      </div>
    </div>
  );
}
