import { z } from "zod";
import {
  DocumentCompletenessFinding,
  IdentityConsistencyFinding,
  OnboardingCase,
  RiskIndicatorFinding,
  type AgentFinding,
  type AgentName,
} from "@ocr/shared";
import type { LlmClient } from "../llm/LlmClient";

export interface AgentContext {
  runId: string;
  caseId: string;
  attempt: number;
  llm: LlmClient;
  /** Aborted when the attempt times out; agents should pass it to the LLM. */
  signal: AbortSignal;
  now(): string;
}

/**
 * An agent analyses and recommends. It never writes to the database and never
 * decides: it returns a finding which the Supervisor validates against
 * outputSchema before anything is stored.
 */
export interface Agent<I = unknown, O = unknown> {
  name: AgentName;
  goal: string;
  inputSchema: z.ZodType<I>;
  outputSchema: z.ZodType<AgentFinding<O>>;
  /** Returns an unvalidated finding; the Supervisor is the gatekeeper. */
  run(input: I, ctx: AgentContext): Promise<unknown>;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyAgent = Agent<any, any>;

export const AnalysisInput = z.object({ case: OnboardingCase });
export type AnalysisInput = z.infer<typeof AnalysisInput>;

export const RecommendationInput = z.object({
  case: OnboardingCase,
  findings: z.object({
    DocumentCompleteness: DocumentCompletenessFinding,
    IdentityConsistency: IdentityConsistencyFinding,
    RiskIndicator: RiskIndicatorFinding,
  }),
});
export type RecommendationInput = z.infer<typeof RecommendationInput>;

export class AgentOutputInvalidError extends Error {
  readonly retryable = true;
  constructor(
    message: string,
    readonly issues: string[] = [],
  ) {
    super(message);
    this.name = "AgentOutputInvalidError";
  }
}

/** Parse the model's JSON. Malformed JSON is an invalid output (retryable). */
export function parseLlmJson(text: string): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(text);
    if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>;
  } catch {
    /* fall through */
  }
  throw new AgentOutputInvalidError("LLM response was not a JSON object", [text.slice(0, 200)]);
}
