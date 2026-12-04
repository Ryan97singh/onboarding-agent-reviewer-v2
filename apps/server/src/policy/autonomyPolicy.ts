import type {
  AutonomyMode,
  Decision,
  FindingIssue,
  PolicyEvaluation,
  Recommendation,
} from "@ocr/shared";

export interface PolicyConfig {
  /** Decisions a machine may execute in EXCEPTION_ONLY mode. Adverse actions are excluded. */
  autoExecutable: readonly Decision[];
  minConfidence: Partial<Record<Decision, number>>;
}

export const DEFAULT_POLICY: PolicyConfig = {
  autoExecutable: ["APPROVE", "REQUEST_INFO"],
  minConfidence: { APPROVE: 0.9, REQUEST_INFO: 0.85 },
};

export interface PolicyInput {
  mode: AutonomyMode;
  recommendation: Recommendation;
  /** True when the run fell back to REFER because an agent failed. */
  degraded: boolean;
  findings: { agent: string; status: "PASS" | "FLAG" | "ERROR"; issues: FindingIssue[] }[];
}

/**
 * Pure function: may this recommendation be executed without a human?
 * HUMAN_APPROVAL never auto-executes. EXCEPTION_ONLY auto-executes only
 * low-risk, high-confidence, non-adverse outcomes; everything else is an
 * exception for a human.
 */
export function evaluatePolicy(input: PolicyInput, config: PolicyConfig = DEFAULT_POLICY): PolicyEvaluation {
  const { mode, recommendation: rec, degraded, findings } = input;
  const base = { mode, decision: rec.decision };

  if (mode === "HUMAN_APPROVAL") {
    return { ...base, action: "AWAIT_HUMAN", reasons: ["HUMAN_APPROVAL mode: every decision needs a reviewer"] };
  }

  const blockers: string[] = [];
  if (degraded) blockers.push("Automated review was incomplete (degraded run)");
  const executable = config.autoExecutable.includes(rec.decision);
  if (!executable) blockers.push(`${rec.decision} is never executed without a human`);
  if (rec.requiresHumanReview) blockers.push("Recommendation asked for human review");
  const min = config.minConfidence[rec.decision] ?? 1;
  if (executable && rec.confidence < min) blockers.push(`Confidence ${rec.confidence} is below ${min} for ${rec.decision}`);
  const critical = findings.flatMap((f) => f.issues).filter((i) => i.severity === "CRITICAL");
  if (critical.length) blockers.push(`Critical issues present: ${critical.map((i) => i.code).join(", ")}`);
  if (rec.decision === "APPROVE") {
    const flagged = findings.filter((f) => f.agent !== "Recommendation" && f.status !== "PASS").map((f) => f.agent);
    if (flagged.length) blockers.push(`Approval with flagged findings: ${flagged.join(", ")}`);
  }

  return blockers.length
    ? { ...base, action: "AWAIT_HUMAN", reasons: blockers }
    : { ...base, action: "AUTO_EXECUTE", reasons: [`EXCEPTION_ONLY: ${rec.decision} at confidence ${rec.confidence} meets policy`] };
}

/**
 * Guardrail on human decisions: nobody approves through the tool when a
 * critical issue (e.g. a sanctions hit) is on file; that needs a process
 * outside this system.
 */
export function checkHumanDecision(
  decision: Decision,
  findings: { issues: FindingIssue[] }[],
): { allowed: true } | { allowed: false; reason: string } {
  const critical = findings.flatMap((f) => f.issues).filter((i) => i.severity === "CRITICAL");
  if (decision === "APPROVE" && critical.length) {
    return { allowed: false, reason: `Cannot approve with critical issues on file: ${critical.map((i) => i.code).join(", ")}` };
  }
  return { allowed: true };
}
