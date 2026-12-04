import { z } from "zod";

export const IsoDateTime = z.iso.datetime();
export const IsoDate = z.iso.date();
export const Id = z.string().min(1);

export const AgentName = z.enum([
  "DocumentCompleteness",
  "IdentityConsistency",
  "RiskIndicator",
  "Recommendation",
]);
export type AgentName = z.infer<typeof AgentName>;

/** Agents that run in parallel before the Recommendation agent. */
export const ANALYSIS_AGENTS = [
  "DocumentCompleteness",
  "IdentityConsistency",
  "RiskIndicator",
] as const satisfies readonly AgentName[];
