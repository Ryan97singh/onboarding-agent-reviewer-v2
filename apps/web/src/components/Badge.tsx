import type { Decision, RunState } from "@ocr/shared";
import { DECISION_LABEL, STATE_LABEL } from "../lib/format";

const STATE_TONE: Record<RunState, string> = {
  CREATED: "muted",
  RUNNING: "info",
  AWAITING_HUMAN: "warn",
  COMPLETED: "ok",
  FAILED: "bad",
};
const DECISION_TONE: Record<Decision, string> = { APPROVE: "ok", REQUEST_INFO: "info", REFER: "warn", REJECT: "bad" };

export function StateBadge({ state }: { state: RunState }) {
  return <span className={`badge tone-${STATE_TONE[state]}`}>{state === "RUNNING" && <span className="spinner" aria-hidden />}{STATE_LABEL[state]}</span>;
}

export function DecisionBadge({ decision, large }: { decision: Decision; large?: boolean }) {
  return <span className={`badge tone-${DECISION_TONE[decision]}${large ? " badge-lg" : ""}`}>{DECISION_LABEL[decision]}</span>;
}

export function Badge({ tone, children }: { tone: string; children: React.ReactNode }) {
  return <span className={`badge tone-${tone}`}>{children}</span>;
}
