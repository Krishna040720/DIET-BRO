import { Info } from "lucide-react";
import type { NutrientVerdictRow, VerdictResponse } from "../shared/types";

interface VerdictPanelProps {
  verdict: VerdictResponse | null;
  loading?: boolean;
  onClose?: () => void;
}

const STATUS_TEXT: Record<NutrientVerdictRow["status"], string> = {
  covered: "Well covered",
  moderate: "Getting there",
  low: "Still low",
  within_limit: "Within limit",
  above_limit: "Above daily guide",
  unknown: "Unpublished",
};

function barFillClass(row: NutrientVerdictRow): string {
  if (row.status === "covered" || row.status === "within_limit") {
    return "fill-sage";
  }
  if (row.status === "moderate") return "fill-lake";
  return "fill-turmeric";
}

export function VerdictPanel({ verdict, loading, onClose }: VerdictPanelProps) {
  if (loading) {
    return (
      <section className="ledger-card" aria-label="What you get">
        <p className="sub">Calculating daily coverage and micronutrients...</p>
      </section>
    );
  }

  if (!verdict) return null;

  return (
    <section className="ledger-card" aria-label="What you get verdict">
      <div className="card-head">
        <div>
          <span className="eyebrow">What you get</span>
          <h2>{verdict.title}</h2>
        </div>
        <div className="inline-row">
          {verdict.hasEstimatedData && (
            <span className="badge-estimated">Includes estimated values</span>
          )}
          {onClose && (
            <button type="button" className="btn-ghost" onClick={onClose}>
              Dismiss
            </button>
          )}
        </div>
      </div>

      <p className="verdict-quote">{verdict.summary}</p>

      {verdict.estimateNotice && (
        <p className="notice-calm" style={{ marginBottom: "0.85rem" }}>
          <Info size={14} style={{ verticalAlign: "-2px", marginRight: 6 }} />
          {verdict.estimateNotice}
        </p>
      )}

      <div className="coverage-grid">
        {verdict.nutrients.map((row) => {
          const pct = row.percentOfDaily;
          const barWidth =
            pct === null ? 0 : Math.min(100, Math.max(0, pct));

          return (
            <div key={row.key} className="coverage-tile">
              <div className="coverage-tile-top">
                <strong>{row.label}</strong>
                <span className={`status-pill status-${row.status}`}>
                  {STATUS_TEXT[row.status]}
                </span>
              </div>

              <div className="bar-head tabular">
                <span>
                  {row.amount === null ? (
                    <span className="sub small">Unpublished</span>
                  ) : (
                    <>
                      <strong>{row.amount}</strong> {row.unit}
                    </>
                  )}
                </span>
                <span className="sub small">
                  {pct === null
                    ? `Need ${row.dailyNeed} ${row.unit}`
                    : `${pct}% of ${row.dailyNeed}${row.unit}`}
                </span>
              </div>

              <div className="track thin">
                <div
                  className={`fill ${barFillClass(row)}`}
                  style={{ width: `${barWidth}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>

      <p className="sub small" style={{ marginTop: "0.85rem" }}>
        Daily vitamin & mineral needs follow ICMR-NIN Indian RDA by your age &
        sex. {verdict.medicalNotice}
      </p>
    </section>
  );
}
