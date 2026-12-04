import { describe, expect, it } from "vitest";
import type { Recommendation } from "@ocr/shared";
import { checkHumanDecision, evaluatePolicy, type PolicyInput } from "./autonomyPolicy";

const rec = (over: Partial<Recommendation> = {}): Recommendation => ({
  decision: "APPROVE", confidence: 0.95, rationale: "ok", reasons: ["ok"], requiresHumanReview: false, ...over,
});
const pass = (agent: string) => ({ agent, status: "PASS" as const, issues: [] });
const input = (over: Partial<PolicyInput> = {}): PolicyInput => ({
  mode: "EXCEPTION_ONLY", recommendation: rec(), degraded: false,
  findings: [pass("DocumentCompleteness"), pass("IdentityConsistency"), pass("RiskIndicator"), pass("Recommendation")],
  ...over,
});

describe("evaluatePolicy", () => {
  it("HUMAN_APPROVAL always waits for a human", () => {
    expect(evaluatePolicy(input({ mode: "HUMAN_APPROVAL" })).action).toBe("AWAIT_HUMAN");
  });

  it("EXCEPTION_ONLY auto-executes a clean, confident approval", () => {
    expect(evaluatePolicy(input())).toMatchObject({ action: "AUTO_EXECUTE", decision: "APPROVE" });
  });

  it("EXCEPTION_ONLY auto-executes a confident REQUEST_INFO even with a flagged document finding", () => {
    const findings = [{ agent: "DocumentCompleteness", status: "FLAG" as const, issues: [{ code: "MISSING_DOCUMENT", severity: "HIGH" as const, message: "m" }] }];
    expect(evaluatePolicy(input({ recommendation: rec({ decision: "REQUEST_INFO", confidence: 0.9 }), findings })).action).toBe("AUTO_EXECUTE");
  });

  it.each([
    ["REJECT is adverse", input({ recommendation: rec({ decision: "REJECT" }) }), /never executed without a human/],
    ["REFER", input({ recommendation: rec({ decision: "REFER" }) }), /never executed without a human/],
    ["degraded", input({ degraded: true }), /degraded/],
    ["low confidence", input({ recommendation: rec({ confidence: 0.89 }) }), /below 0.9/],
    ["asked for review", input({ recommendation: rec({ requiresHumanReview: true }) }), /asked for human review/],
    ["critical issue", input({ findings: [{ agent: "RiskIndicator", status: "PASS", issues: [{ code: "SANCTIONS_HIT", severity: "CRITICAL", message: "m" }] }] }), /SANCTIONS_HIT/],
    ["approve with a flag", input({ findings: [{ agent: "IdentityConsistency", status: "FLAG", issues: [] }] }), /flagged findings: IdentityConsistency/],
  ])("EXCEPTION_ONLY sends %s to a human", (_label, i, reason) => {
    const p = evaluatePolicy(i);
    expect(p.action).toBe("AWAIT_HUMAN");
    expect(p.reasons.join(" ")).toMatch(reason);
  });

  it("does not cite confidence for decisions that are never auto-executed", () => {
    const p = evaluatePolicy(input({ recommendation: rec({ decision: "REFER", confidence: 0.75 }) }));
    expect(p.reasons.join(" ")).not.toMatch(/Confidence/);
  });
});

describe("checkHumanDecision", () => {
  const sanctions = [{ issues: [{ code: "SANCTIONS_HIT", severity: "CRITICAL" as const, message: "m" }] }];
  it("blocks approval with critical issues but allows other decisions", () => {
    expect(checkHumanDecision("APPROVE", sanctions).allowed).toBe(false);
    expect(checkHumanDecision("REJECT", sanctions).allowed).toBe(true);
    expect(checkHumanDecision("APPROVE", []).allowed).toBe(true);
  });
});
