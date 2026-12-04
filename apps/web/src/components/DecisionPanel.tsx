import { useState } from "react";
import { Decision, type FinalDecision, type RunDetail } from "@ocr/shared";
import { api, describeError } from "../lib/api";
import { DECISION_LABEL, time } from "../lib/format";
import { DecisionBadge } from "./Badge";

const REVIEWER_KEY = "ocr.reviewer";
const MIN_REASON = 10;

export function DecisionPanel({ detail, onDecided }: { detail: RunDetail; onDecided(d: RunDetail): void }) {
  const recommended = detail.run.recommendation!.decision;
  const alternatives = Decision.options.filter((d) => d !== recommended);

  const [reviewer, setReviewer] = useState(() => localStorage.getItem(REVIEWER_KEY) ?? "");
  const [mode, setMode] = useState<"approve" | "override">("approve");
  const [note, setNote] = useState("");
  const [override, setOverride] = useState<Decision>(alternatives[0]!);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reviewerOk = reviewer.trim().length > 0;
  const reasonOk = reason.trim().length >= MIN_REASON;
  const canSubmit = reviewerOk && (mode === "approve" || reasonOk) && !busy;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    localStorage.setItem(REVIEWER_KEY, reviewer.trim());
    try {
      const body =
        mode === "approve"
          ? { action: "approve" as const, reviewer: reviewer.trim(), ...(note.trim() ? { note: note.trim() } : {}) }
          : { action: "override" as const, reviewer: reviewer.trim(), decision: override, reason: reason.trim() };
      onDecided(await api.decide(detail.run.id, body));
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card decision-panel">
      <h3>Your decision</h3>
      <p className="muted small">Agents only recommend. Your decision is executed by the ActionExecutor and recorded in the audit trail.</p>
      <form onSubmit={submit}>
        <label className="label" htmlFor="reviewer">Reviewer</label>
        <input id="reviewer" value={reviewer} onChange={(e) => setReviewer(e.target.value)} placeholder="e.g. rev_alex" autoComplete="off" />

        <div role="radiogroup" aria-label="Decision type" className="segmented full">
          <button type="button" role="radio" aria-checked={mode === "approve"} className={mode === "approve" ? "active" : ""} onClick={() => setMode("approve")}>
            Approve recommendation
          </button>
          <button type="button" role="radio" aria-checked={mode === "override"} className={mode === "override" ? "active" : ""} onClick={() => setMode("override")}>
            Override
          </button>
        </div>

        {mode === "approve" ? (
          <>
            <label className="label" htmlFor="note">Note (optional)</label>
            <textarea id="note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
          </>
        ) : (
          <>
            <label className="label" htmlFor="override">Decision instead of {DECISION_LABEL[recommended]}</label>
            <select id="override" value={override} onChange={(e) => setOverride(e.target.value as Decision)}>
              {alternatives.map((d) => <option key={d} value={d}>{DECISION_LABEL[d]}</option>)}
            </select>
            <label className="label" htmlFor="reason">Reason (required)</label>
            <textarea id="reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} aria-describedby="reason-help" />
            <p id="reason-help" className={`hint${reason && !reasonOk ? " warn-text" : ""}`}>
              {reason.trim().length}/{MIN_REASON} characters minimum
            </p>
          </>
        )}

        {error && <p className="error" role="alert">{error}</p>}
        <button type="submit" className="btn btn-primary" disabled={!canSubmit}>
          {busy ? "Submitting…" : mode === "approve" ? `Accept recommendation (${DECISION_LABEL[recommended]})` : `Override to ${DECISION_LABEL[override]}`}
        </button>
        {!reviewerOk && <p className="hint">Enter your reviewer name to decide.</p>}
      </form>
    </section>
  );
}

export function FinalDecisionCard({ d, recommended }: { d: FinalDecision; recommended?: Decision }) {
  const overridden = recommended && recommended !== d.decision;
  return (
    <section className="card final">
      <h3>Final decision</h3>
      <div className="rec-head">
        <DecisionBadge decision={d.decision} large />
        <span>by <strong>{d.decidedBy === "SYSTEM" ? "system (auto-executed)" : d.actor}</strong></span>
        {overridden && <span className="badge tone-warn">overrode {DECISION_LABEL[recommended]}</span>}
      </div>
      {d.note && <p className="rationale">“{d.note}”</p>}
      <p className="muted small">{time(d.decidedAt)}</p>
    </section>
  );
}
