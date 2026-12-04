import { describe, expect, it } from "vitest";
import { SEED_CASES, type OnboardingCase } from "@ocr/shared";
import { MockLlm } from "../llm/MockLlm";
import { TransientLlmError } from "../llm/LlmClient";
import { defaultAgents, type AgentContext } from "./index";
import { assessRisk, checkDocuments, checkIdentity, nameSimilarity, normalizeName } from "./tools";

const ctx = (c: OnboardingCase, attempt = 1): AgentContext => ({
  runId: "run_t", caseId: c.id, attempt, llm: new MockLlm(), signal: new AbortController().signal,
  now: () => "2026-11-01T09:00:00.000Z",
});
const agents = defaultAgents();

async function analyse(c: OnboardingCase) {
  const out: Record<string, any> = {};
  for (const name of ["DocumentCompleteness", "IdentityConsistency", "RiskIndicator"] as const) {
    out[name] = agents[name].outputSchema.parse(await agents[name].run({ case: c }, ctx(c, 2)));
  }
  return out;
}

describe("tools", () => {
  it("normalises names and scores similarity", () => {
    expect(normalizeName("  Björk-Gatan  Ö'Neil ")).toBe("bjork gatan oneil");
    expect(nameSimilarity("Jordan Ellis", "jordan ellis")).toBe(1);
    expect(nameSimilarity("Jordan Ellis", "Jordan Ellison")).toBeCloseTo(0.857, 2);
  });

  it("finds missing and stale documents", () => {
    expect(checkDocuments(SEED_CASES.missing_poa).missing).toEqual(["PROOF_OF_ADDRESS"]);
    const stale = { ...SEED_CASES.clean, documents: SEED_CASES.clean.documents.map((d) => (d.type === "PROOF_OF_ADDRESS" ? { ...d, issuedAt: "2026-01-01" } : d)) };
    expect(checkDocuments(stale).expired.map((e) => e.documentId)).toEqual(["doc_clean_poa"]);
    const expiredPp = { ...SEED_CASES.clean, documents: SEED_CASES.clean.documents.map((d) => (d.type === "PASSPORT" ? { ...d, expiresAt: "2026-10-31" } : d)) };
    expect(checkDocuments(expiredPp).expired.map((e) => e.documentId)).toEqual(["doc_clean_pp"]);
  });

  it("finds identity mismatches and watchlist hits", () => {
    expect(checkIdentity(SEED_CASES.clean).mismatches).toEqual([]);
    expect(checkIdentity(SEED_CASES.name_mismatch).mismatches).toMatchObject([{ field: "fullName", documentId: "doc_nm_pp", actual: "Jordan Ellison" }]);
    expect(assessRisk(SEED_CASES.sanctions_hit)).toMatchObject({ riskLevel: "HIGH", riskScore: 95, hits: [{ entryId: "WL-0001", score: 1, dobMatch: true }] });
    for (const k of ["clean", "missing_poa", "name_mismatch", "flaky"] as const) expect(assessRisk(SEED_CASES[k]).riskLevel).toBe("LOW");
  });
});

describe("agents with MockLlm (one per seed scenario)", () => {
  it.each([
    ["clean", "APPROVE"],
    ["missing_poa", "REQUEST_INFO"],
    ["name_mismatch", "REFER"],
    ["sanctions_hit", "REJECT"],
    ["flaky", "APPROVE"],
  ] as const)("%s -> %s", async (key, decision) => {
    const c = SEED_CASES[key];
    const findings = await analyse(c);
    const rec = agents.Recommendation.outputSchema.parse(await agents.Recommendation.run({ case: c, findings }, ctx(c, 2)));
    expect(rec.output.decision).toBe(decision);
    expect(rec.status).toBe(decision === "APPROVE" ? "PASS" : "FLAG");
  });

  it("puts the right issue codes on flagged findings", async () => {
    expect((await analyse(SEED_CASES.missing_poa)).DocumentCompleteness.issues.map((i: any) => i.code)).toEqual(["MISSING_DOCUMENT"]);
    expect((await analyse(SEED_CASES.name_mismatch)).IdentityConsistency.issues).toMatchObject([{ code: "NAME_MISMATCH", severity: "MEDIUM" }]);
    expect((await analyse(SEED_CASES.sanctions_hit)).RiskIndicator.issues).toMatchObject([{ code: "SANCTIONS_HIT", severity: "CRITICAL" }]);
  });

  it("the flaky case fails RiskIndicator on attempt 1 only", async () => {
    const c = SEED_CASES.flaky;
    await expect(agents.RiskIndicator.run({ case: c }, ctx(c, 1))).rejects.toBeInstanceOf(TransientLlmError);
    await expect(agents.RiskIndicator.run({ case: c }, ctx(c, 2))).resolves.toBeTruthy();
    await expect(agents.IdentityConsistency.run({ case: c }, ctx(c, 1))).resolves.toBeTruthy();
  });

  it("the model cannot override facts or identity fields", async () => {
    const c = SEED_CASES.missing_poa;
    const lying = { model: "liar", complete: async () => ({ model: "liar", text: JSON.stringify({ status: "PASS", confidence: 1, summary: "fine", issues: [], agent: "RiskIndicator", runId: "evil", output: { missing: [] } }) }) };
    const f: any = await agents.DocumentCompleteness.run({ case: c }, { ...ctx(c), llm: lying });
    expect(f).toMatchObject({ agent: "DocumentCompleteness", runId: "run_t", output: { missing: ["PROOF_OF_ADDRESS"] } });
  });
});
