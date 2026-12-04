import { z } from "zod";
import { Id, IsoDateTime } from "./common";
import { Decision, Recommendation } from "./recommendation";

export const RunState = z.enum(["CREATED", "RUNNING", "AWAITING_HUMAN", "COMPLETED", "FAILED"]);
export type RunState = z.infer<typeof RunState>;

export const RUN_TRANSITIONS: Record<RunState, readonly RunState[]> = {
  CREATED: ["RUNNING", "FAILED"],
  RUNNING: ["AWAITING_HUMAN", "COMPLETED", "FAILED"],
  AWAITING_HUMAN: ["COMPLETED", "FAILED"],
  COMPLETED: [],
  FAILED: [],
};

export const canTransition = (from: RunState, to: RunState): boolean =>
  RUN_TRANSITIONS[from].includes(to);

export const AutonomyMode = z.enum(["HUMAN_APPROVAL", "EXCEPTION_ONLY"]);
export type AutonomyMode = z.infer<typeof AutonomyMode>;

/** Written only by ActionExecutor. */
export const FinalDecision = z.object({
  decision: Decision,
  decidedBy: z.enum(["SYSTEM", "HUMAN"]),
  actor: z.string().min(1),
  note: z.string().optional(),
  decidedAt: IsoDateTime,
});
export type FinalDecision = z.infer<typeof FinalDecision>;

export const WorkflowRun = z.object({
  id: Id,
  caseId: Id,
  state: RunState,
  autonomyMode: AutonomyMode,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  completedAt: IsoDateTime.nullable(),
  error: z.string().nullable(),
  recommendation: Recommendation.nullable(),
  finalDecision: FinalDecision.nullable(),
});
export type WorkflowRun = z.infer<typeof WorkflowRun>;
