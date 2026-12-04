import type { CaseSummary } from "@ocr/shared";
import { DecisionBadge, StateBadge } from "./Badge";

interface Props {
  cases: CaseSummary[] | null;
  error: string | null;
  onRetry(): void;
  selectedId: string | null;
  onSelect(id: string): void;
}

export function CaseList({ cases, error, onRetry, selectedId, onSelect }: Props) {
  if (!cases && error) {
    return (
      <div className="pad">
        <p className="error" role="alert">{error}</p>
        <button className="btn" onClick={onRetry}>Retry</button>
      </div>
    );
  }
  if (!cases) return <p className="muted pad">Loading cases…</p>;
  if (!cases.length) return <p className="muted pad">No cases yet. Create one from a sample above.</p>;
  return (
    <ul className="case-list">
      {cases.map(({ case: c, latestRun, runCount }) => (
        <li key={c.id}>
          <button
            className={`case-item${c.id === selectedId ? " selected" : ""}`}
            onClick={() => onSelect(c.id)}
            aria-current={c.id === selectedId ? "true" : undefined}
          >
            <span className="case-item-top">
              <strong>{c.applicant.fullName}</strong>
              {latestRun ? <StateBadge state={latestRun.state} /> : <span className="badge tone-muted">Not run</span>}
            </span>
            <span className="case-item-sub">
              <span className="mono">{c.reference}</span>
              <span>· {runCount} run{runCount === 1 ? "" : "s"}</span>
              {latestRun?.finalDecision && <DecisionBadge decision={latestRun.finalDecision.decision} />}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
