import { RiskIndicatorFinding, type RiskIndicatorOutput } from "@ocr/shared";
import { AnalysisInput, parseLlmJson, type Agent } from "./types";
import { assessRisk } from "./tools";
import { judgmentPrompt } from "./prompts";

export const riskIndicatorAgent: Agent<AnalysisInput, RiskIndicatorOutput> = {
  name: "RiskIndicator",
  goal: "Screen the applicant against the (synthetic) sanctions/PEP watchlist and score onboarding risk.",
  inputSchema: AnalysisInput,
  outputSchema: RiskIndicatorFinding,

  async run({ case: c }, ctx) {
    const evidence = assessRisk(c);
    const res = await ctx.llm.complete({
      agent: this.name,
      system: judgmentPrompt(this.goal),
      prompt: JSON.stringify(evidence),
      payload: evidence,
      meta: { runId: ctx.runId, caseId: ctx.caseId, attempt: ctx.attempt, simulation: c.simulation },
      signal: ctx.signal,
    });
    return {
      ...parseLlmJson(res.text),
      agent: this.name,
      runId: ctx.runId,
      caseId: ctx.caseId,
      createdAt: ctx.now(),
      output: {
        riskScore: evidence.riskScore,
        riskLevel: evidence.riskLevel,
        watchlistHits: evidence.hits.map(({ dobMatch: _d, ...h }) => h),
      },
    };
  },
};
