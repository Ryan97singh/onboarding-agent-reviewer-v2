import type { Decision, RunState } from "@ocr/shared";

export const DECISION_LABEL: Record<Decision, string> = {
  APPROVE: "Approve",
  REJECT: "Reject",
  REQUEST_INFO: "Request info",
  REFER: "Refer",
};

export const STATE_LABEL: Record<RunState, string> = {
  CREATED: "Created",
  RUNNING: "Running",
  AWAITING_HUMAN: "Awaiting human",
  COMPLETED: "Completed",
  FAILED: "Failed",
};

export const pct = (n: number) => `${Math.round(n * 100)}%`;

export const time = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });

export const humanize = (s: string) => s.replaceAll("_", " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
