import { ANALYSIS_AGENTS, type StoredFinding } from "@ocr/shared";
import { humanize, pct } from "../lib/format";
import { Badge } from "./Badge";

const STATUS_TONE: Record<StoredFinding["status"], string> = { PASS: "ok", FLAG: "warn", ERROR: "bad" };
const SEVERITY_TONE: Record<string, string> = { INFO: "muted", LOW: "info", MEDIUM: "warn", HIGH: "bad", CRITICAL: "bad" };

function OutputFacts({ f }: { f: StoredFinding }) {
  if (f.status === "ERROR" || !f.output) return null;
  const o = f.output as Record<string, any>;
  switch (f.agent) {
    case "DocumentCompleteness":
      return (
        <p className="facts">
          Required: {o.required.map(humanize).join(", ")}. Missing: {o.missing.length ? o.missing.map(humanize).join(", ") : "none"}.
          {o.expiredDocumentIds.length ? ` Out of date: ${o.expiredDocumentIds.join(", ")}.` : ""}
        </p>
      );
    case "IdentityConsistency":
      return (
        <p className="facts">
          Name {o.nameConsistent ? "✓" : "✗"} · DOB {o.dobConsistent ? "✓" : "✗"} · Address {o.addressConsistent ? "✓" : "✗"}
        </p>
      );
    case "RiskIndicator":
      return (
        <p className="facts">
          Risk score <strong>{o.riskScore}</strong> ({o.riskLevel}) · {o.watchlistHits.length} watchlist hit(s)
        </p>
      );
    default:
      return null;
  }
}

export function Findings({ findings, settled }: { findings: StoredFinding[]; settled: boolean }) {
  return (
    <section>
      <h3 className="section-title">Agent findings</h3>
      <div className="findings">
        {ANALYSIS_AGENTS.map((agent) => {
          const f = findings.find((x) => x.agent === agent);
          if (!f) {
            return (
              <article key={agent} className="card finding missing">
                <header><h4>{agent}</h4><Badge tone={settled ? "bad" : "muted"}>{settled ? "no finding" : "pending"}</Badge></header>
                <p className="muted small">{settled ? "This agent did not produce a valid finding; see the trace." : "Waiting for the agent…"}</p>
              </article>
            );
          }
          return (
            <article key={agent} className={`card finding ${f.status === "ERROR" ? "failed" : f.status.toLowerCase()}`}>
              <header>
                <h4>{agent}</h4>
                <Badge tone={STATUS_TONE[f.status]}>{f.status}</Badge>
              </header>
              <p>{f.summary}</p>
              <OutputFacts f={f} />
              {f.issues.length > 0 && (
                <ul className="issues">
                  {f.issues.map((i, idx) => (
                    <li key={idx}>
                      <Badge tone={SEVERITY_TONE[i.severity] ?? "muted"}>{i.severity}</Badge>
                      <span><span className="mono small">{i.code}</span> {i.message}</span>
                    </li>
                  ))}
                </ul>
              )}
              <footer className="muted small">
                {f.status === "ERROR"
                  ? `Failed after ${f.attempt} attempt(s) · excluded from the recommendation`
                  : `Confidence ${pct(f.confidence)} · attempt ${f.attempt}`}
              </footer>
            </article>
          );
        })}
      </div>
    </section>
  );
}
