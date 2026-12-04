import { IdentityConsistencyFinding, type IdentityConsistencyOutput } from "@ocr/shared";
import { AnalysisInput, parseLlmJson, type Agent } from "./types";
import { checkIdentity } from "./tools";
import { judgmentPrompt } from "./prompts";

export const identityConsistencyAgent: Agent<AnalysisInput, IdentityConsistencyOutput> = {
  name: "IdentityConsistency",
  goal: "Check that name, date of birth and address agree across the application and its documents.",
  inputSchema: AnalysisInput,
  outputSchema: IdentityConsistencyFinding,

  async run({ case: c }, ctx) {
    const evidence = checkIdentity(c);
    const res = await ctx.llm.complete({
      agent: this.name,
      system: judgmentPrompt(this.goal),
      prompt: JSON.stringify(evidence),
      payload: evidence,
      meta: { runId: ctx.runId, caseId: ctx.caseId, attempt: ctx.attempt, simulation: c.simulation },
      signal: ctx.signal,
    });
    const by = (f: string) => !evidence.mismatches.some((m) => m.field === f);
    return {
      ...parseLlmJson(res.text),
      agent: this.name,
      runId: ctx.runId,
      caseId: ctx.caseId,
      createdAt: ctx.now(),
      output: {
        nameConsistent: by("fullName"),
        dobConsistent: by("dateOfBirth"),
        addressConsistent: by("address"),
        mismatches: evidence.mismatches.map(({ similarity: _s, ...m }) => m),
      },
    };
  },
};
