import { DocumentCompletenessFinding, type DocumentCompletenessOutput } from "@ocr/shared";
import { AnalysisInput, parseLlmJson, type Agent } from "./types";
import { checkDocuments } from "./tools";
import { judgmentPrompt } from "./prompts";

export const documentCompletenessAgent: Agent<AnalysisInput, DocumentCompletenessOutput> = {
  name: "DocumentCompleteness",
  goal: "Confirm the applicant supplied every required document and that each is current.",
  inputSchema: AnalysisInput,
  outputSchema: DocumentCompletenessFinding,

  async run({ case: c }, ctx) {
    const evidence = checkDocuments(c);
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
      // Fixed fields last: the model cannot override identity or facts.
      agent: this.name,
      runId: ctx.runId,
      caseId: ctx.caseId,
      createdAt: ctx.now(),
      output: { required: evidence.required, missing: evidence.missing, expiredDocumentIds: evidence.expired.map((e) => e.documentId) },
    };
  },
};
