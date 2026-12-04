import type { PolicyEvaluation, Recommendation } from "@ocr/shared";
import { pct } from "../lib/format";
import { DecisionBadge } from "./Badge";

interface Props {
  rec: Recommendation;
  degraded: boolean;
  policy: PolicyEvaluation | null;
}

export function RecommendationCard({ rec, degraded, policy }: Props) {
  return (
    <section className={`card recommendation${degraded ? " degraded" : ""}`}>
      <h3>Recommendation</h3>
      <div className="rec-head">
        <DecisionBadge decision={rec.decision} large />
        <span className="muted">confidence {pct(rec.confidence)}</span>
        {rec.requiresHumanReview && <span className="badge tone-warn">human review requested</span>}
        {degraded && <span className="badge tone-bad">degraded</span>}
      </div>
      <p className="rationale">{rec.rationale}</p>
      <ul className="reasons">
        {rec.reasons.map((r, i) => <li key={i}>{r}</li>)}
      </ul>
      {policy && (
        <div className="policy">
          <strong>Autonomy policy ({policy.mode === "HUMAN_APPROVAL" ? "human approval" : "exception only"}):</strong>{" "}
          {policy.action === "AUTO_EXECUTE" ? "executed automatically" : "sent to a reviewer"}
          <ul>{policy.reasons.map((r, i) => <li key={i}>{r}</li>)}</ul>
        </div>
      )}
    </section>
  );
}
