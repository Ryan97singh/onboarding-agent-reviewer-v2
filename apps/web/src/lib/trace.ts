import { ANALYSIS_AGENTS, type AgentName, type AuditEvent } from "@ocr/shared";

export type AttemptOutcome = "RUNNING" | "SUCCEEDED" | "TIMEOUT" | "ERROR" | "OUTPUT_INVALID";
export type LaneStatus = "PENDING" | "RUNNING" | "SUCCEEDED" | "FAILED" | "SKIPPED";

export interface Attempt {
  n: number;
  outcome: AttemptOutcome;
  ms?: number;
  reason?: string;
}

export interface AgentLane {
  agent: AgentName;
  status: LaneStatus;
  attempts: Attempt[];
  totalMs: number;
  failReason?: string;
}

const OUTCOME: Partial<Record<AuditEvent["type"], AttemptOutcome>> = {
  AGENT_SUCCEEDED: "SUCCEEDED",
  AGENT_TIMEOUT: "TIMEOUT",
  AGENT_ERROR: "ERROR",
  AGENT_OUTPUT_INVALID: "OUTPUT_INVALID",
};

/** Fold the audit trail into one lane per agent: attempts, outcome and time spent. */
export function buildLanes(audit: AuditEvent[], runSettled: boolean): AgentLane[] {
  const order: AgentName[] = [...ANALYSIS_AGENTS, "Recommendation"];
  const degraded = audit.some((e) => e.type === "DEGRADED_TO_REFER" || e.type === "RECOMMENDATION_MADE");
  return order.map((agent) => {
    const attempts: Attempt[] = [];
    let failReason: string | undefined;
    for (const e of audit) {
      if (e.type === "AGENT_STARTED" && e.actor === agent) {
        attempts.push({ n: Number(e.payload.attempt), outcome: "RUNNING" });
      } else if (e.actor === agent && OUTCOME[e.type]) {
        const a = attempts.find((x) => x.n === Number(e.payload.attempt));
        if (a) {
          a.outcome = OUTCOME[e.type]!;
          a.ms = Number(e.payload.durationMs ?? 0);
          a.reason = e.payload.reason as string | undefined;
        }
      } else if (e.type === "AGENT_FAILED" && e.payload.agent === agent) {
        failReason = String(e.payload.reason ?? "failed");
      }
    }
    const last = attempts.at(-1);
    let status: LaneStatus;
    if (failReason) status = "FAILED";
    else if (last?.outcome === "SUCCEEDED") status = "SUCCEEDED";
    else if (last) status = runSettled && last.outcome !== "RUNNING" ? "FAILED" : "RUNNING";
    else status = runSettled || (agent === "Recommendation" && degraded) ? "SKIPPED" : "PENDING";
    return { agent, status, attempts, totalMs: attempts.reduce((s, a) => s + (a.ms ?? 0), 0), failReason };
  });
}

/** One line of text per audit event for the timeline. */
export function describeEvent(e: AuditEvent): string {
  const p = e.payload as Record<string, unknown>;
  switch (e.type) {
    case "RUN_CREATED": return `Run created in ${p.autonomyMode} mode (model ${p.model})`;
    case "STATE_CHANGED": return `${p.from} → ${p.to}: ${p.reason}`;
    case "AGENT_STARTED": return `${e.actor} attempt ${p.attempt} started (timeout ${p.timeoutMs}ms)`;
    case "AGENT_SUCCEEDED": return `${e.actor} attempt ${p.attempt} succeeded in ${p.durationMs}ms: ${p.status}, ${p.issueCount} issue(s)`;
    case "AGENT_TIMEOUT": return `${e.actor} attempt ${p.attempt} timed out after ${p.durationMs}ms`;
    case "AGENT_ERROR": return `${e.actor} attempt ${p.attempt} errored (${p.kind}): ${p.reason}`;
    case "AGENT_OUTPUT_INVALID": return `${e.actor} attempt ${p.attempt} returned invalid output`;
    case "AGENT_RETRY": return `Retrying ${p.agent} in ${p.backoffMs}ms (attempt ${p.nextAttempt})`;
    case "AGENT_FAILED": return `${p.agent} failed: ${p.reason}`;
    case "BUDGET_EXHAUSTED": return `Budget exhausted for ${p.agent}: ${p.reason}`;
    case "DEGRADED_TO_REFER": return `Degraded to REFER: ${(p.failedAgents as string[] | undefined)?.join(", ") || "Recommendation"} failed`;
    case "RECOMMENDATION_MADE": return `Recommendation: ${p.decision} (confidence ${p.confidence})${p.degraded ? " — degraded" : ""}`;
    case "POLICY_EVALUATED": return `Policy (${p.mode}): ${p.action === "AUTO_EXECUTE" ? "auto-execute" : "await human"}`;
    case "HUMAN_DECISION": return `${e.actor} chose to ${p.action}: ${p.decision}${p.note ? ` — "${p.note}"` : ""}`;
    case "ACTION_EXECUTED": return `Executed ${p.action} (${p.decision}, by ${p.decidedBy})`;
  }
}

export type Tone = "ok" | "warn" | "bad" | "info" | "muted";
export function eventTone(type: AuditEvent["type"]): Tone {
  if (type === "AGENT_SUCCEEDED" || type === "ACTION_EXECUTED") return "ok";
  if (type === "AGENT_RETRY" || type === "AGENT_TIMEOUT" || type === "AGENT_ERROR" || type === "AGENT_OUTPUT_INVALID" || type === "DEGRADED_TO_REFER") return "warn";
  if (type === "AGENT_FAILED" || type === "BUDGET_EXHAUSTED") return "bad";
  if (type === "AGENT_STARTED") return "muted";
  return "info";
}
