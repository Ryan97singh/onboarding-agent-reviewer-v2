import { z } from "zod";
import { AutonomyMode } from "./workflow";
import { Decision } from "./recommendation";

export const PolicyAction = z.enum(["AUTO_EXECUTE", "AWAIT_HUMAN"]);
export type PolicyAction = z.infer<typeof PolicyAction>;

/** Result of the autonomy policy for a run's recommendation. */
export const PolicyEvaluation = z.object({
  mode: AutonomyMode,
  decision: Decision,
  action: PolicyAction,
  /** Why the run was (or was not) allowed to execute without a human. */
  reasons: z.array(z.string()),
});
export type PolicyEvaluation = z.infer<typeof PolicyEvaluation>;

/** The real-world action that follows a final decision (simulated). */
export const DECISION_ACTIONS = {
  APPROVE: "ONBOARD_CUSTOMER",
  REJECT: "DECLINE_APPLICATION",
  REQUEST_INFO: "REQUEST_DOCUMENTS",
  REFER: "REFER_TO_COMPLIANCE",
} as const satisfies Record<Decision, string>;
