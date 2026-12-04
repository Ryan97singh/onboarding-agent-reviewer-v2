import { z } from "zod";
import { Id } from "./common";
import { OnboardingCase } from "./case";
import { AutonomyMode, type WorkflowRun } from "./workflow";
import { Decision } from "./recommendation";
import type { AgentFinding, StoredFindingStatus } from "./agentFinding";
import type { AuditEvent } from "./audit";
import type { PolicyEvaluation } from "./policy";

// ---------- requests ----------

/** id and reference are generated when omitted. Only synthetic cases are accepted. */
export const CreateCaseRequest = OnboardingCase.extend({
  id: Id.regex(/^[a-z0-9_-]+$/i, "letters, digits, _ and - only").optional(),
  reference: z.string().min(1).optional(),
});
export type CreateCaseRequest = z.input<typeof CreateCaseRequest>;

export const StartRunRequest = z.object({ mode: AutonomyMode });
export type StartRunRequest = z.infer<typeof StartRunRequest>;

const Reviewer = z.string().trim().min(1).max(100);

/** approve = accept the recommendation as-is; override = choose a different decision, with a reason. */
export const DecisionRequest = z.discriminatedUnion("action", [
  z.object({ action: z.literal("approve"), reviewer: Reviewer, note: z.string().trim().max(2000).optional() }),
  z.object({
    action: z.literal("override"),
    reviewer: Reviewer,
    decision: Decision,
    reason: z.string().trim().min(10, "give a reason of at least 10 characters").max(2000),
  }),
]);
export type DecisionRequest = z.infer<typeof DecisionRequest>;

// ---------- responses ----------

export interface CaseSummary {
  case: OnboardingCase;
  latestRun: WorkflowRun | null;
  runCount: number;
}

export interface CaseDetail {
  case: OnboardingCase;
  runs: WorkflowRun[];
}

/**
 * A persisted finding. status ERROR means the agent failed after all attempts:
 * confidence 0, an AGENT_FAILED issue, and output null.
 */
export interface StoredFinding extends Omit<AgentFinding<unknown>, "status"> {
  status: StoredFindingStatus;
  id: string;
  /** Attempts made (0 if the agent never got to run, e.g. budget exhausted). */
  attempt: number;
}

export interface RunDetail {
  run: WorkflowRun;
  case: OnboardingCase;
  findings: StoredFinding[];
  audit: AuditEvent[];
  policy: PolicyEvaluation | null;
}

export interface ApiError {
  error: { code: string; message: string; details?: unknown };
}
