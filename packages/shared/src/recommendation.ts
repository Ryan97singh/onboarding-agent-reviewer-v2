import { z } from "zod";
import { agentFindingSchema } from "./agentFinding";

export const Decision = z.enum(["APPROVE", "REJECT", "REQUEST_INFO", "ESCALATE"]);
export type Decision = z.infer<typeof Decision>;

/** Output of the Recommendation agent. A recommendation, never a decision. */
export const Recommendation = z.object({
  decision: Decision,
  confidence: z.number().min(0).max(1),
  rationale: z.string().min(1),
  reasons: z.array(z.string().min(1)).min(1),
  /** Agent's view; the autonomy policy makes the final call on routing. */
  requiresHumanReview: z.boolean(),
});
export type Recommendation = z.infer<typeof Recommendation>;

export const RecommendationFinding = agentFindingSchema(Recommendation);
