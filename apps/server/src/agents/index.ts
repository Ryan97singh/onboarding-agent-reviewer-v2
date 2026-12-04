import type { AgentName } from "@ocr/shared";
import type { AnyAgent } from "./types";
import { documentCompletenessAgent } from "./documentCompleteness";
import { identityConsistencyAgent } from "./identityConsistency";
import { riskIndicatorAgent } from "./riskIndicator";
import { recommendationAgent } from "./recommendation";

export type AgentRegistry = Record<AgentName, AnyAgent>;

export const defaultAgents = (): AgentRegistry => ({
  DocumentCompleteness: documentCompletenessAgent,
  IdentityConsistency: identityConsistencyAgent,
  RiskIndicator: riskIndicatorAgent,
  Recommendation: recommendationAgent,
});

export * from "./types";
export { documentCompletenessAgent, identityConsistencyAgent, riskIndicatorAgent, recommendationAgent };
