import { Check, Download, KeyRound, Settings, Upload, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, type GeminiConfigStatus } from "../api";
import type { AppStateData, FoodItem } from "../shared/types";

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  configStatus: GeminiConfigStatus | null;
  onConfigUpdated: (cfg: GeminiConfigStatus) => void;
  appState: AppStateData;
  onStateReplaced: (state: AppStateData) => void;
}

export function SettingsModal({
  open,
  onClose,
  configStatus,
  onConfigUpdated,
  appState,
  onStateReplaced,
}: SettingsModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "ok" | "err";
    msg: string;
  } | null>(null);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && !dlg.open) {
      setFeedback(null);
      dlg.showModal();
    } else if (!open && dlg.open) {
      dlg.close();
    }
  }, [open, configStatus]);

  async function handleSaveConfig(e: React.FormEvent) {
    e.preventDefault();
    if (!apiKeyInput.trim()) return;
    setSaving(true);
    setFeedback(null);
    try {
      const updated = await api.saveConfig({
        geminiApiKey: apiKeyInput.trim(),
      });
      onConfigUpdated(updated);
      setApiKeyInput("");
      setFeedback({
        type: "ok",
        msg: "Saved on server only (data/config.json).",
      });
    } catch (err) {
      setFeedback({ type: "err", msg: (err as Error).message });
    } finally {
      setSaving(false);
    }
  }

  async function handleTestConnection() {
    setTesting(true);
    setFeedback(null);
    try {
      const res = await api.testConfig();
      setFeedback({
        type: "ok",
        msg: `Connected to ${res.model} (${res.reply}).`,
      });
    } catch (err) {
      setFeedback({ type: "err", msg: (err as Error).message });
    } finally {
      setTesting(false);
    }
  }

  function handleExportBackup() {
    const blob = new Blob([JSON.stringify(appState, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `dietbro-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleImportFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as AppStateData;
      const saved = await api.importBackup(parsed);
      onStateReplaced(saved);
      setFeedback({ type: "ok", msg: "Backup restored." });
    } catch (err) {
      setFeedback({ type: "err", msg: (err as Error).message });
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="modal-dialog"
      onCancel={onClose}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose();
      }}
    >
      <div className="modal-head">
        <div className="inline-row">
          <Settings size={17} aria-hidden="true" />
          <h2>Diet bro Settings</h2>
        </div>
        <button
          type="button"
          className="icon-btn"
          onClick={onClose}
          aria-label="Close settings"
        >
          <X size={16} />
        </button>
      </div>

      <form onSubmit={handleSaveConfig} className="stack-col">
        <div className="ledger-card sand">
          <div className="inline-row" style={{ marginBottom: "0.35rem" }}>
            <KeyRound size={15} />
            <strong>Gemini API Key (Server Only)</strong>
          </div>
          <p className="sub small" style={{ marginBottom: "0.65rem" }}>
            Status:{" "}
            <strong>
              {configStatus?.hasApiKey
                ? `Ready (${configStatus.maskedKey} via ${configStatus.keySource})`
                : "Not configured"}
            </strong>
          </p>

          <label className="field" style={{ marginBottom: "0.6rem" }}>
            <span>Enter or Replace Gemini Key</span>
            <input
              type="password"
              placeholder="AIza..."
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
            />
          </label>

          <div className="field" style={{ marginBottom: "0.65rem" }}>
            <span>Scanner Models (.env)</span>
            <p className="sub small" style={{ margin: "0.15rem 0 0" }}>
              Primary (<code>GEMINI_MODEL</code>):{" "}
              <strong>{configStatus?.model || "Not set in .env"}</strong>
              <br />
              Backup (<code>GEMINI_FALLBACK_MODEL</code>):{" "}
              <strong>
                {configStatus?.fallbackModel || "Not set in .env"}
              </strong>
            </p>
          </div>

          <div className="inline-row">
            <button
              type="submit"
              className="btn-primary small"
              disabled={saving || !apiKeyInput.trim()}
            >
              <Check size={14} />
              {saving ? "Saving..." : "Save Key"}
            </button>
            <button
              type="button"
              className="btn-outline small"
              onClick={handleTestConnection}
              disabled={testing || !configStatus?.hasApiKey}
            >
              {testing ? "Testing..." : "Test Connection"}
            </button>
          </div>
        </div>

        <div className="ledger-card sand">
          <strong style={{ display: "block", marginBottom: "0.25rem" }}>
            Data Backup
          </strong>
          <p className="sub small" style={{ marginBottom: "0.65rem" }}>
            Export or restore your profile, favorites, food logs, and weights.
          </p>
          <div className="inline-row">
            <button
              type="button"
              className="btn-outline small"
              onClick={handleExportBackup}
            >
              <Download size={14} />
              Export JSON
            </button>
            <label className="btn-outline small file-label">
              <Upload size={14} />
              Import JSON
              <input
                type="file"
                accept="application/json"
                hidden
                onChange={handleImportFile}
              />
            </label>
          </div>
        </div>

        {feedback && (
          <p className={feedback.type === "ok" ? "notice-sage" : "notice-calm"}>
            {feedback.msg}
          </p>
        )}
      </form>
    </dialog>
  );
}

interface CustomFoodModalProps {
  open: boolean;
  onClose: () => void;
  onSaveCustomFood: (food: FoodItem) => Promise<void>;
}

export function CustomFoodModal({
  open,
  onClose,
  onSaveCustomFood,
}: CustomFoodModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState("");
  const [servingLabel, setServingLabel] = useState("1 serving");
  const [servingGrams, setServingGrams] = useState(100);
  const [calories, setCalories] = useState(0);
  const [proteinG, setProteinG] = useState(0);
  const [carbsG, setCarbsG] = useState(0);
  const [fatG, setFatG] = useState(0);
  const [fiberG, setFiberG] = useState(0);
  const [cuisine, setCuisine] = useState<"indian" | "global">("indian");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && !dlg.open) dlg.showModal();
    else if (!open && dlg.open) dlg.close();
  }, [open]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || servingGrams <= 0) return;
    const factor = 100 / servingGrams;
    const food: FoodItem = {
      id: `custom-${crypto.randomUUID().slice(0, 8)}`,
      name: name.trim(),
      aliases: [name.trim().toLowerCase()],
      category: "packaged",
      cuisine,
      dietTags: ["omnivore", "eggetarian", "vegetarian", "vegan"],
      state: "prepared",
      per100g: {
        calories: Math.round(calories * factor),
        proteinG: Math.round(proteinG * factor * 10) / 10,
        carbsG: Math.round(carbsG * factor * 10) / 10,
        fatG: Math.round(fatG * factor * 10) / 10,
        fiberG: Math.round(fiberG * factor * 10) / 10,
      },
      microsPer100g: {
        fiberG: Math.round(fiberG * factor * 10) / 10,
        sugarG: null,
        sodiumMg: null,
        calciumMg: null,
        ironMg: null,
        vitaminCMg: null,
        vitaminB12Mcg: null,
      },
      servings: [
        { label: `${servingLabel} (${servingGrams}g)`, grams: servingGrams },
        { label: "100g", grams: 100 },
      ],
      source: "Custom",
      dataSource: "Custom",
    };
    setSaving(true);
    try {
      await onSaveCustomFood(food);
      setName("");
      onClose();
    } finally {
      setSaving(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="modal-dialog"
      onCancel={onClose}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose();
      }}
    >
      <div className="modal-head">
        <h2>Add Custom Food</h2>
        <button
          type="button"
          className="icon-btn"
          onClick={onClose}
          aria-label="Close"
        >
          <X size={16} />
        </button>
      </div>

      <form onSubmit={handleSubmit} className="stack-col">
        <div className="form-grid">
          <label className="field">
            <span>Food Name</span>
            <input
              type="text"
              required
              placeholder="e.g. Home Paneer Roll"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label className="field">
            <span>Cuisine</span>
            <select
              value={cuisine}
              onChange={(e) =>
                setCuisine(e.target.value as "indian" | "global")
              }
            >
              <option value="indian">Indian</option>
              <option value="global">Global</option>
            </select>
          </label>
          <label className="field">
            <span>Serving Label</span>
            <input
              type="text"
              required
              value={servingLabel}
              onChange={(e) => setServingLabel(e.target.value)}
            />
          </label>
          <label className="field">
            <span>Serving Weight (g)</span>
            <input
              type="number"
              required
              min={1}
              max={2000}
              value={servingGrams}
              onChange={(e) => setServingGrams(Number(e.target.value))}
            />
          </label>
        </div>

        <p className="sub small">
          Enter nutrition per <strong>{servingGrams}g</strong> serving:
        </p>

        <div className="form-grid">
          <label className="field">
            <span>Calories</span>
            <input
              type="number"
              required
              min={0}
              value={calories}
              onChange={(e) => setCalories(Number(e.target.value))}
            />
          </label>
          <label className="field">
            <span>Protein (g)</span>
            <input
              type="number"
              required
              min={0}
              step={0.1}
              value={proteinG}
              onChange={(e) => setProteinG(Number(e.target.value))}
            />
          </label>
          <label className="field">
            <span>Carbs (g)</span>
            <input
              type="number"
              required
              min={0}
              step={0.1}
              value={carbsG}
              onChange={(e) => setCarbsG(Number(e.target.value))}
            />
          </label>
          <label className="field">
            <span>Fat (g)</span>
            <input
              type="number"
              required
              min={0}
              step={0.1}
              value={fatG}
              onChange={(e) => setFatG(Number(e.target.value))}
            />
          </label>
          <label className="field">
            <span>Fiber (g)</span>
            <input
              type="number"
              min={0}
              step={0.1}
              value={fiberG}
              onChange={(e) => setFiberG(Number(e.target.value))}
            />
          </label>
        </div>

        <button type="submit" className="btn-primary full" disabled={saving}>
          {saving ? "Saving..." : "Save Custom Food"}
        </button>
      </form>
    </dialog>
  );
}
