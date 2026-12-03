import { useState } from "react";
import {
  convertIndianUnitToGrams,
  INDIAN_PORTION_UNITS,
  type IndianPortionUnitId,
} from "../shared/indianPortions";

interface IndianUnitPickerProps {
  onSelectGrams: (grams: number) => void;
  compact?: boolean;
}

const UNIT_IDS: IndianPortionUnitId[] = [
  "katori",
  "roti",
  "glass",
  "chammach",
  "plate",
];

export function IndianUnitPicker({
  onSelectGrams,
  compact = false,
}: IndianUnitPickerProps) {
  const [activeUnit, setActiveUnit] = useState<IndianPortionUnitId | null>(null);

  return (
    <div className="stack-col" style={{ gap: "0.35rem" }}>
      <div className="chip-row">
        {!compact && (
          <span className="sub small" style={{ alignSelf: "center" }}>
            Indian measures:
          </span>
        )}
        {UNIT_IDS.map((id) => {
          const def = INDIAN_PORTION_UNITS[id];
          const isActive = activeUnit === id;
          return (
            <button
              key={id}
              type="button"
              className={`chip ${isActive ? "active" : ""}`}
              title={def.hindiHint}
              onClick={() => {
                setActiveUnit(isActive ? null : id);
                onSelectGrams(def.gramsPerUnit);
              }}
            >
              {def.label.split(" (")[0]}
            </button>
          );
        })}
      </div>

      {activeUnit && (
        <div className="chip-row">
          <span className="sub small" style={{ alignSelf: "center" }}>
            {INDIAN_PORTION_UNITS[activeUnit].hindiHint}:
          </span>
          {INDIAN_PORTION_UNITS[activeUnit].defaultSteps.map((qty) => {
            const g = convertIndianUnitToGrams(activeUnit, qty);
            return (
              <button
                key={qty}
                type="button"
                className="mini-step"
                onClick={() => onSelectGrams(g)}
              >
                {qty}× ({g}g)
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
