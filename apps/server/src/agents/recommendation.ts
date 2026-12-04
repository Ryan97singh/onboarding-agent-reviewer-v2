import { RecommendationFinding, type Recommendation } from "@ocr/shared";
import { parseLlmJson, RecommendationInput, type Agent } from "./types";
import type { RecommendationEvidence } from "./tools";
import { RECOMMENDATION_PROMPT } from "./prompts";

export const recommendationAgent: Agent<RecommendationInput, Recommendation> = {
  name: "Recommendation",
  goal: "Combine the three analysis findings into one recommended outcome with reasons. Recommend only; never decide.",
  inputSchema: RecommendationInput,
  outputSchema: RecommendationFinding,

  async run({ case: c, findings }, ctx) {
    const evidence: RecommendationEvidence = {
      case: { id: c.id, reference: c.reference, applicantName: c.applicant.fullName },
      findings: Object.fromEntries(
        Object.entries(findings).map(([k, f]) => [k, { status: f.status, confidence: f.confidence, summary: f.summary, issues: f.issues }]),
      ),
    };
    const res = await ctx.llm.complete({
      agent: this.name,
      system: RECOMMENDATION_PROMPT,
      prompt: JSON.stringify(evidence),
      payload: evidence,
      meta: { runId: ctx.runId, caseId: ctx.caseId, attempt: ctx.attempt, simulation: c.simulation },
      signal: ctx.signal,
    });
    const rec = parseLlmJson(res.text);
    return {
      agent: this.name,
      runId: ctx.runId,
      caseId: ctx.caseId,
      status: rec.decision === "APPROVE" ? "PASS" : "FLAG",
      confidence: rec.confidence,
      summary: rec.rationale,
      issues: [],
      output: rec,
      createdAt: ctx.now(),
    };
  },
};
