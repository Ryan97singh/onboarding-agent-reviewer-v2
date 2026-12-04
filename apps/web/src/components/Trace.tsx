import type { AuditEvent } from "@ocr/shared";
import { buildLanes, describeEvent, eventTone, type LaneStatus } from "../lib/trace";
import { Badge } from "./Badge";

const LANE_TONE: Record<LaneStatus, string> = { PENDING: "muted", RUNNING: "info", SUCCEEDED: "ok", FAILED: "bad", SKIPPED: "muted" };
const OUTCOME_TONE: Record<string, string> = { SUCCEEDED: "ok", RUNNING: "info", TIMEOUT: "warn", ERROR: "warn", OUTPUT_INVALID: "warn" };

export function Trace({ audit, settled }: { audit: AuditEvent[]; settled: boolean }) {
  const lanes = buildLanes(audit, settled);
  const t0 = audit[0] ? Date.parse(audit[0].createdAt) : 0;

  return (
    <section className="card">
      <h3>Execution trace</h3>
      <div className="table-scroll">
      <table className="table lanes">
        <thead>
          <tr><th>Agent</th><th>Status</th><th>Attempts</th><th className="num">Time</th></tr>
        </thead>
        <tbody>
          {lanes.map((l) => (
            <tr key={l.agent}>
              <td>
                {l.agent}
                {l.agent !== "Recommendation" && <span className="muted small"> · parallel</span>}
              </td>
              <td><Badge tone={LANE_TONE[l.status]}>{l.status.toLowerCase()}</Badge></td>
              <td>
                <span className="attempts">
                  {l.attempts.length === 0 && <span className="muted">—</span>}
                  {l.attempts.map((a) => (
                    <span key={a.n} className={`attempt tone-${OUTCOME_TONE[a.outcome]}`} title={a.reason ?? a.outcome}>
                      #{a.n} {a.outcome.toLowerCase().replace("_", " ")}{a.ms !== undefined ? ` · ${a.ms}ms` : ""}
                    </span>
                  ))}
                </span>
                {l.failReason && <span className="error small block">{l.failReason}</span>}
              </td>
              <td className="num mono">{l.attempts.length ? `${l.totalMs}ms` : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>

      <details className="timeline-wrap" open>
        <summary>Audit timeline ({audit.length} events)</summary>
        <ol className="timeline">
          {audit.map((e) => (
            <li key={e.id} className={`tl tone-${eventTone(e.type)}`}>
              <span className="tl-dot" aria-hidden />
              <span className="tl-time mono">+{Math.max(0, Date.parse(e.createdAt) - t0)}ms</span>
              <span className="tl-type mono">{e.type}</span>
              <span className="tl-text">{describeEvent(e)}</span>
            </li>
          ))}
        </ol>
      </details>
    </section>
  );
}
