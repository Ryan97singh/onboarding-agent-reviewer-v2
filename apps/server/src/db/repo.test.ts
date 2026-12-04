import { beforeEach, describe, expect, it } from "vitest";
import { SEED_CASES } from "@ocr/shared";
import { openDb } from "./db";
import { InvalidTransitionError, Repo } from "./repo";
import { seed } from "./seed";

let t = 0;
const clock = { now: () => new Date(Date.UTC(2026, 10, 1, 9, 0, t++)).toISOString() };

let repo: Repo;
beforeEach(() => {
  t = 0;
  repo = new Repo(openDb(":memory:"), clock);
  seed(repo);
});

describe("cases + seed", () => {
  it("seeds 5 cases and is idempotent", () => {
    seed(repo);
    expect(repo.listCases().map((c) => c.reference)).toEqual(["ONB-1001", "ONB-1002", "ONB-1003", "ONB-1004", "ONB-1005"]);
    expect(repo.getCase("case_flaky")).toEqual(SEED_CASES.flaky);
    expect(repo.getCase("nope")).toBeNull();
  });
});

describe("workflow runs", () => {
  it("follows the state machine and stamps completedAt on terminal states", () => {
    const run = repo.createRun("case_clean", "HUMAN_APPROVAL");
    expect(run).toMatchObject({ state: "CREATED", completedAt: null, recommendation: null, finalDecision: null });
    repo.transitionRun(run.id, "RUNNING");
    repo.transitionRun(run.id, "AWAITING_HUMAN");
    const done = repo.transitionRun(run.id, "COMPLETED");
    expect(done.state).toBe("COMPLETED");
    expect(done.completedAt).not.toBeNull();
  });

  it("rejects illegal transitions and unknown runs", () => {
    const run = repo.createRun("case_clean", "EXCEPTION_ONLY");
    expect(() => repo.transitionRun(run.id, "COMPLETED")).toThrow(InvalidTransitionError);
    repo.transitionRun(run.id, "RUNNING");
    const failed = repo.transitionRun(run.id, "FAILED", { error: "boom" });
    expect(failed.error).toBe("boom");
    expect(() => repo.transitionRun(run.id, "RUNNING")).toThrow(InvalidTransitionError);
    expect(() => repo.transitionRun("run_missing", "RUNNING")).toThrow(InvalidTransitionError);
  });

  it("rejects runs for unknown cases (FK)", () => {
    expect(() => repo.createRun("case_missing", "HUMAN_APPROVAL")).toThrow();
  });

  it("filters runs by case and state", () => {
    const a = repo.createRun("case_clean", "HUMAN_APPROVAL");
    repo.createRun("case_flaky", "HUMAN_APPROVAL");
    repo.transitionRun(a.id, "RUNNING");
    expect(repo.listRuns({ caseId: "case_clean" }).map((r) => r.id)).toEqual([a.id]);
    expect(repo.listRuns({ state: "RUNNING" }).map((r) => r.id)).toEqual([a.id]);
    expect(repo.listRuns()).toHaveLength(2);
  });
});

describe("findings, recommendation, decision", () => {
  it("round-trips and hydrates onto the run", () => {
    const run = repo.createRun("case_clean", "HUMAN_APPROVAL");
    repo.saveFinding(
      {
        agent: "RiskIndicator", runId: run.id, caseId: "case_clean", status: "PASS", confidence: 0.9,
        summary: "low risk", issues: [], output: { riskScore: 5, riskLevel: "LOW", watchlistHits: [] }, createdAt: clock.now(),
      },
      2,
    );
    const [f] = repo.listFindings(run.id);
    expect(f).toMatchObject({ agent: "RiskIndicator", attempt: 2, output: { riskScore: 5 } });

    const rec = { decision: "APPROVE" as const, confidence: 0.9, rationale: "clean", reasons: ["all pass"], requiresHumanReview: false };
    repo.saveRecommendation(run.id, rec);
    repo.saveDecision(run.id, { decision: "APPROVE", decidedBy: "HUMAN", actor: "reviewer_1", decidedAt: clock.now() });

    const hydrated = repo.getRun(run.id)!;
    expect(hydrated.recommendation).toEqual(rec);
    expect(hydrated.finalDecision).toMatchObject({ decision: "APPROVE", decidedBy: "HUMAN" });
  });

  it("allows only one finding per agent per run and one decision per run", () => {
    const run = repo.createRun("case_clean", "HUMAN_APPROVAL");
    const f = {
      agent: "RiskIndicator" as const, runId: run.id, caseId: "case_clean", status: "PASS" as const, confidence: 0.9,
      summary: "x", issues: [], output: {}, createdAt: clock.now(),
    };
    repo.saveFinding(f, 1);
    expect(() => repo.saveFinding(f, 2)).toThrow(/UNIQUE/);
    const d = { decision: "APPROVE" as const, decidedBy: "SYSTEM" as const, actor: "action-executor", decidedAt: clock.now() };
    repo.saveDecision(run.id, d);
    expect(() => repo.saveDecision(run.id, d)).toThrow(/UNIQUE/);
  });
});

describe("audit events", () => {
  it("appends in order and is immutable", () => {
    const run = repo.createRun("case_clean", "HUMAN_APPROVAL");
    repo.appendAudit({ runId: run.id, caseId: "case_clean", type: "RUN_CREATED", actor: "supervisor" });
    repo.appendAudit({ runId: run.id, caseId: "case_clean", type: "AGENT_RETRY", actor: "supervisor", payload: { attempt: 2 } });
    expect(repo.listAudit(run.id).map((e) => e.type)).toEqual(["RUN_CREATED", "AGENT_RETRY"]);
    expect(() => repo.db.exec("UPDATE audit_events SET actor = 'x'")).toThrow(/append-only/);
    expect(() => repo.db.exec("DELETE FROM audit_events")).toThrow(/append-only/);
  });

  it("rolls back a failed transaction", () => {
    const run = repo.createRun("case_clean", "HUMAN_APPROVAL");
    expect(() =>
      repo.transaction(() => {
        repo.appendAudit({ runId: run.id, caseId: "case_clean", type: "RUN_CREATED", actor: "supervisor" });
        throw new Error("abort");
      }),
    ).toThrow("abort");
    expect(repo.listAudit(run.id)).toEqual([]);
  });
});
