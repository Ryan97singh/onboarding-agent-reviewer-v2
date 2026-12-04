import type { FindingIssue, Recommendation } from "@ocr/shared";
import { TransientLlmError, type LlmClient, type LlmRequest, type LlmResponse } from "./LlmClient";
import type {
  DocumentEvidence,
  IdentityEvidence,
  RecommendationEvidence,
  RiskEvidence,
} from "../agents/tools";

type Judgment = { status: "PASS" | "FLAG"; confidence: number; summary: string; issues: FindingIssue[] };

/**
 * Deterministic stand-in for a model: same request in, same JSON out.
 * Honors `meta.simulation.transientFailures` by failing the first N attempts
 * of the named agent, so retries can be exercised with synthetic data.
 */
export class MockLlm implements LlmClient {
  readonly model = "mock-llm-v1";

  constructor(private readonly opts: { latencyMs?: number } = {}) {}

  async complete(req: LlmRequest): Promise<LlmResponse> {
    if (this.opts.latencyMs) await delay(this.opts.latencyMs, req.signal);

    const flaky = req.meta.simulation?.transientFailures.find((f) => f.agent === req.agent);
    if (flaky && req.meta.attempt <= flaky.times) {
      throw new TransientLlmError(`Simulated transient failure for ${req.agent} (attempt ${req.meta.attempt})`);
    }

    const body = this.respond(req);
    return { text: JSON.stringify(body), model: this.model };
  }

  private respond(req: LlmRequest): Judgment | Recommendation {
    switch (req.agent) {
      case "DocumentCompleteness":
        return judgeDocuments(req.payload as DocumentEvidence);
      case "IdentityConsistency":
        return judgeIdentity(req.payload as IdentityEvidence);
      case "RiskIndicator":
        return judgeRisk(req.payload as RiskEvidence);
      case "Recommendation":
        return recommend(req.payload as RecommendationEvidence);
    }
  }
}

function judgeDocuments(e: DocumentEvidence): Judgment {
  const issues: FindingIssue[] = [
    ...e.missing.map((m) => ({
      code: "MISSING_DOCUMENT",
      severity: "HIGH" as const,
      message: `Required ${m.replaceAll("_", " ").toLowerCase()} was not provided`,
      evidence: { requirement: m },
    })),
    ...e.expired.map((d) => ({
      code: "EXPIRED_DOCUMENT",
      severity: "MEDIUM" as const,
      message: `Document ${d.documentId} (${d.type}) is ${d.reason}`,
      evidence: { ...d },
    })),
  ];
  return issues.length
    ? { status: "FLAG", confidence: 0.95, summary: `${issues.length} document issue(s) found`, issues }
    : { status: "PASS", confidence: 0.97, summary: "All required documents present and current", issues };
}

function judgeIdentity(e: IdentityEvidence): Judgment {
  const issues: FindingIssue[] = e.mismatches.map((m) => {
    if (m.field === "fullName") {
      const variant = m.similarity >= 0.8;
      return {
        code: "NAME_MISMATCH",
        severity: variant ? ("MEDIUM" as const) : ("HIGH" as const),
        message: `Name on ${m.documentId} ("${m.actual}") differs from applicant ("${m.expected}")${variant ? ", possibly a variant or typo" : ""}`,
        evidence: { ...m },
      };
    }
    if (m.field === "dateOfBirth") {
      return { code: "DOB_MISMATCH", severity: "HIGH" as const, message: `Date of birth on ${m.documentId} differs from application`, evidence: { ...m } };
    }
    return { code: "ADDRESS_MISMATCH", severity: "MEDIUM" as const, message: `Address on ${m.documentId} differs from application`, evidence: { ...m } };
  });
  return issues.length
    ? { status: "FLAG", confidence: 0.9, summary: `${issues.length} identity inconsistency(ies) across documents`, issues }
    : { status: "PASS", confidence: 0.95, summary: "Name, date of birth and address consistent across documents", issues };
}

function judgeRisk(e: RiskEvidence): Judgment {
  const issues: FindingIssue[] = e.hits.map((h) => {
    const confirmedSanction = h.listName.includes("SANCTIONS") && h.score >= 0.95;
    return {
      code: confirmedSanction ? "SANCTIONS_HIT" : "WATCHLIST_POSSIBLE_MATCH",
      severity: confirmedSanction ? ("CRITICAL" as const) : ("HIGH" as const),
      message: `Applicant matches ${h.listName} entry ${h.entryId} ("${h.matchedName}", score ${h.score.toFixed(2)}${h.dobMatch ? ", DOB matches" : ""})`,
      evidence: { ...h },
    };
  });
  return e.riskLevel === "LOW"
    ? { status: "PASS", confidence: 0.92, summary: `Low risk (score ${e.riskScore}); no watchlist matches`, issues }
    : { status: "FLAG", confidence: 0.9, summary: `${e.riskLevel} risk (score ${e.riskScore}); ${issues.length} watchlist match(es)`, issues };
}

function recommend(e: RecommendationEvidence): Recommendation {
  const findings = Object.values(e.findings);
  const issues = findings.flatMap((f) => f.issues);
  const has = (...codes: string[]) => issues.some((i) => codes.includes(i.code));
  const reasons = issues.map((i) => `${i.code}: ${i.message}`);

  if (has("SANCTIONS_HIT")) {
    return {
      decision: "REJECT",
      confidence: 0.9,
      rationale: "Applicant matches a sanctions list entry; onboarding cannot proceed without compliance review.",
      reasons,
      requiresHumanReview: true,
    };
  }
  if (has("MISSING_DOCUMENT", "EXPIRED_DOCUMENT")) {
    return {
      decision: "REQUEST_INFO",
      confidence: 0.9,
      rationale: "Required documents are missing or out of date; request them from the applicant.",
      reasons,
      requiresHumanReview: false,
    };
  }
  if (findings.some((f) => f.status === "FLAG")) {
    return {
      decision: "REFER",
      confidence: 0.75,
      rationale: "Checks raised inconsistencies that need a human reviewer's judgment.",
      reasons,
      requiresHumanReview: true,
    };
  }
  return {
    decision: "APPROVE",
    confidence: 0.95,
    rationale: "Documents complete, identity consistent and risk low.",
    reasons: ["All checks passed: documents complete, identity consistent, low risk"],
    requiresHumanReview: false,
  };
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(t);
      reject(signal.reason ?? new Error("aborted"));
    }, { once: true });
  });
}
