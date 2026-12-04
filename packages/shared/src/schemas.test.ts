import { describe, expect, it } from "vitest";
import {
  AuditEvent,
  canTransition,
  DocumentCompletenessFinding,
  OnboardingCase,
  RecommendationFinding,
  SEED_CASE_LIST,
  SEED_CASES,
  SYNTHETIC_WATCHLIST,
  WorkflowRun,
} from "./index";

const NOW = "2026-11-01T09:00:00.000Z";

describe("seed cases", () => {
  it("has 5 cases with unique ids and references, all valid", () => {
    expect(SEED_CASE_LIST).toHaveLength(5);
    expect(new Set(SEED_CASE_LIST.map((c) => c.id)).size).toBe(5);
    expect(new Set(SEED_CASE_LIST.map((c) => c.reference)).size).toBe(5);
    for (const c of SEED_CASE_LIST) expect(() => OnboardingCase.parse(c)).not.toThrow();
  });

  it("encodes each scenario", () => {
    const types = (k: keyof typeof SEED_CASES) => SEED_CASES[k].documents.map((d) => d.type);
    expect(types("clean")).toContain("PROOF_OF_ADDRESS");
    expect(types("missing_poa")).not.toContain("PROOF_OF_ADDRESS");

    const nm = SEED_CASES.name_mismatch;
    expect(nm.documents.some((d) => d.nameOnDocument && d.nameOnDocument !== nm.applicant.fullName)).toBe(true);

    const names = SYNTHETIC_WATCHLIST.map((w) => w.name);
    expect(names).toContain(SEED_CASES.sanctions_hit.applicant.fullName);
    for (const k of ["clean", "missing_poa", "name_mismatch", "flaky"] as const)
      expect(names).not.toContain(SEED_CASES[k].applicant.fullName);

    expect(SEED_CASES.flaky.simulation?.transientFailures).toEqual([{ agent: "RiskIndicator", times: 1 }]);
  });

  it("rejects non-synthetic cases", () => {
    expect(OnboardingCase.safeParse({ ...SEED_CASES.clean, synthetic: false }).success).toBe(false);
  });
});

describe("agent findings", () => {
  const base = {
    runId: "run_1",
    caseId: "case_clean",
    status: "PASS" as const,
    confidence: 0.9,
    summary: "ok",
    issues: [],
    createdAt: NOW,
  };

  it("validates the agent-specific output", () => {
    const ok = {
      ...base,
      agent: "DocumentCompleteness" as const,
      output: { required: ["IDENTITY_DOCUMENT"], missing: [], expiredDocumentIds: [] },
    };
    expect(DocumentCompletenessFinding.safeParse(ok).success).toBe(true);
    expect(DocumentCompletenessFinding.safeParse({ ...ok, output: { missing: "x" } }).success).toBe(false);
  });

  it("validates a recommendation, which needs at least one reason", () => {
    const rec = { decision: "APPROVE", confidence: 0.95, rationale: "All checks passed", reasons: ["docs complete"], requiresHumanReview: false };
    expect(RecommendationFinding.safeParse({ ...base, agent: "Recommendation", output: rec }).success).toBe(true);
    expect(RecommendationFinding.safeParse({ ...base, agent: "Recommendation", output: { ...rec, reasons: [] } }).success).toBe(false);
    expect(RecommendationFinding.safeParse({ ...base, agent: "Recommendation", output: { ...rec, decision: "MAYBE" } }).success).toBe(false);
  });

  it("rejects confidence outside 0..1", () => {
    const bad = { ...base, agent: "DocumentCompleteness", confidence: 1.2, output: { required: [], missing: [], expiredDocumentIds: [] } };
    expect(DocumentCompletenessFinding.safeParse(bad).success).toBe(false);
  });
});

describe("workflow run + audit", () => {
  it("allows only legal state transitions", () => {
    expect(canTransition("CREATED", "RUNNING")).toBe(true);
    expect(canTransition("RUNNING", "AWAITING_HUMAN")).toBe(true);
    expect(canTransition("AWAITING_HUMAN", "COMPLETED")).toBe(true);
    expect(canTransition("COMPLETED", "RUNNING")).toBe(false);
    expect(canTransition("CREATED", "COMPLETED")).toBe(false);
    expect(canTransition("FAILED", "RUNNING")).toBe(false);
  });

  it("parses a run and an audit event", () => {
    expect(
      WorkflowRun.safeParse({
        id: "run_1", caseId: "case_clean", state: "CREATED", autonomyMode: "HUMAN_APPROVAL",
        createdAt: NOW, updatedAt: NOW, completedAt: null, error: null, recommendation: null, finalDecision: null,
      }).success,
    ).toBe(true);
    expect(
      AuditEvent.safeParse({ id: "ae_1", runId: "run_1", caseId: "case_clean", type: "AGENT_RETRY", actor: "supervisor", payload: { attempt: 2 }, createdAt: NOW }).success,
    ).toBe(true);
    expect(AuditEvent.safeParse({ id: "ae_2", runId: "r", caseId: "c", type: "NOPE", actor: "x", payload: {}, createdAt: NOW }).success).toBe(false);
  });
});
