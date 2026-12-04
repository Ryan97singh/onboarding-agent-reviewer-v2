import { z } from "zod";
import { Id, IsoDateTime } from "./common";

export const AuditEventType = z.enum([
  "RUN_CREATED",
  "STATE_CHANGED",
  "AGENT_STARTED",
  "AGENT_SUCCEEDED",
  "AGENT_RETRY",
  "AGENT_TIMEOUT",
  "AGENT_OUTPUT_INVALID",
  "AGENT_ERROR",
  "AGENT_FAILED",
  "BUDGET_EXHAUSTED",
  "DEGRADED_TO_REFER",
  "RECOMMENDATION_MADE",
  "POLICY_EVALUATED",
  "HUMAN_DECISION",
  "ACTION_EXECUTED",
]);
export type AuditEventType = z.infer<typeof AuditEventType>;

/** Append-only. `actor` is "supervisor", an agent name, "action-executor" or a reviewer id. */
export const AuditEvent = z.object({
  id: Id,
  runId: Id,
  caseId: Id,
  type: AuditEventType,
  actor: z.string().min(1),
  payload: z.record(z.string(), z.unknown()),
  createdAt: IsoDateTime,
});
export type AuditEvent = z.infer<typeof AuditEvent>;
