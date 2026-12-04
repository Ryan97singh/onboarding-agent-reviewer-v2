/**
 * End-to-end workflow scenarios through the production wiring
 * (Supervisor -> autonomy policy -> ActionExecutor) with the deterministic
 * MockLlm, an in-memory SQLite database and the five synthetic seed cases.
 */
import { beforeEach, describe, expect, it } from "vitest";
import type { AuditEvent, AutonomyMode } from "@ocr/shared";
import { openDb } from "./db/db";
import { Repo } from "./db/repo";
import { seed } from "./db/seed";
import { MockLlm } from "./llm/MockLlm";
import { defaultAgents, type AgentRegistry } from "./agents";
import { createWorkflow } from "./workflow/createWorkflow";

let repo: Repo;
let sleeps: number[];

beforeEach(() => {
  repo = new Repo(openDb(":memory:"));
  seed(repo);
  sleeps = [];
});

const workflow = (agents?: AgentRegistry) =>
  createWorkflow(repo, new MockLlm(), { agents, sleep: async (ms) => void sleeps.push(ms) });

const auditOf = (runId: string) => repo.listAudit(runId);
const types = (events: AuditEvent[]) => events.map((e) => e.type);
const states = (events: AuditEvent[]) => events.filter((e) => e.type === "STATE_CHANGED").map((e) => e.payload.to);
const decisionsCount = () => (repo.db.prepare("SELECT COUNT(*) AS n FROM decisions").get() as { n: number }).n;

describe("sanctions hit -> REJECT", () => {
  it.each<AutonomyMode>(["HUMAN_APPROVAL", "EXCEPTION_ONLY"])("recommends REJECT and waits for a human (%s)", async (mode) => {
    const run = await workflow().supervisor.runCase("case_sanctions_hit", mode);

    expect(run.recommendation).toMatchObject({ decision: "REJECT", requiresHumanReview: true });
    // An adverse action is never auto-executed, even in EXCEPTION_ONLY.
    expect(run.state).toBe("AWAITING_HUMAN");
    expect(run.finalDecision).toBeNull();
    expect(decisionsCount()).toBe(0);

    const risk = repo.listFindings(run.id).find((f) => f.agent === "RiskIndicator")!;
    expect(risk.status).toBe("FLAG");
    expect(risk.output).toMatchObject({ riskLevel: "HIGH", watchlistHits: [{ entryId: "WL-0001" }] });
    expect(risk.issues).toMatchObject([{ code: "SANCTIONS_HIT", severity: "CRITICAL" }]);

    const policy = auditOf(run.id).find((e) => e.type === "POLICY_EVALUATED")!;
    expect(policy.payload).toMatchObject({ action: "AWAIT_HUMAN", decision: "REJECT" });
  });

  it("a reviewer can confirm the rejection, but cannot approve", async () => {
    const { supervisor, executor } = workflow();
    const run = await supervisor.runCase("case_sanctions_hit", "HUMAN_APPROVAL");
    expect(() =>
      executor.applyHumanDecision(run.id, { action: "override", reviewer: "rev_1", decision: "APPROVE", reason: "Looks like a different person" }),
    ).toThrow(/critical issues/);
    const done = executor.applyHumanDecision(run.id, { action: "approve", reviewer: "rev_1" });
    expect(done).toMatchObject({ state: "COMPLETED", finalDecision: { decision: "REJECT", decidedBy: "HUMAN" } });
  });
});

describe("an agent that always throws -> ERROR finding, REFER, AWAITING_HUMAN", () => {
  const throwingIdentity = (): AgentRegistry => {
    const agents = defaultAgents();
    return {
      ...agents,
      IdentityConsistency: {
        ...agents.IdentityConsistency,
        run: async () => {
          throw new Error("identity service unavailable");
        },
      },
    };
  };

  it.each<AutonomyMode>(["HUMAN_APPROVAL", "EXCEPTION_ONLY"])("degrades the run safely (%s)", async (mode) => {
    const run = await workflow(throwingIdentity()).supervisor.runCase("case_clean", mode);

    // Error finding for the failing agent; the others still report.
    const findings = repo.listFindings(run.id);
    const failed = findings.find((f) => f.agent === "IdentityConsistency")!;
    expect(failed).toMatchObject({
      status: "ERROR",
      confidence: 0,
      attempt: 3,
      output: null,
      issues: [{ code: "AGENT_FAILED", severity: "HIGH", message: expect.stringContaining("identity service unavailable") }],
    });
    expect(findings.filter((f) => f.status !== "ERROR").map((f) => f.agent).sort()).toEqual(["DocumentCompleteness", "RiskIndicator"]);

    // Recommendation agent is skipped; the Supervisor refers the case.
    expect(findings.some((f) => f.agent === "Recommendation")).toBe(false);
    expect(run.recommendation).toMatchObject({ decision: "REFER", confidence: 0, requiresHumanReview: true });
    expect(run.recommendation?.reasons.join(" ")).toMatch(/IdentityConsistency failed after 3 attempt/);

    // Even in EXCEPTION_ONLY, nothing executes: a human must look.
    expect(run.state).toBe("AWAITING_HUMAN");
    expect(run.finalDecision).toBeNull();
    expect(run.error).toBeNull();

    // 3 attempts, 2 backoffs, all audited.
    const audit = auditOf(run.id);
    const identity = audit.filter((e) => e.actor === "IdentityConsistency" || e.payload.agent === "IdentityConsistency");
    expect(types(identity)).toEqual([
      "AGENT_STARTED", "AGENT_ERROR", "AGENT_RETRY",
      "AGENT_STARTED", "AGENT_ERROR", "AGENT_RETRY",
      "AGENT_STARTED", "AGENT_ERROR", "AGENT_FAILED",
    ]);
    expect(sleeps).toEqual([200, 400]);
    expect(types(audit)).toContain("DEGRADED_TO_REFER");
    expect(states(audit)).toEqual(["RUNNING", "AWAITING_HUMAN"]);
  });

  it("the policy reports the run as degraded, and a human can still decide", async () => {
    const { supervisor, executor } = workflow(throwingIdentity());
    const run = await supervisor.runCase("case_clean", "EXCEPTION_ONLY");
    expect(executor.evaluate(run.id).reasons.join(" ")).toMatch(/degraded/);
    const done = executor.applyHumanDecision(run.id, {
      action: "override", reviewer: "rev_1", decision: "APPROVE", reason: "Checked identity documents manually",
    });
    expect(done.finalDecision).toMatchObject({ decision: "APPROVE", decidedBy: "HUMAN" });
  });

  it("a failing Recommendation agent also leaves an ERROR finding and refers", async () => {
    const agents = defaultAgents();
    const run = await workflow({
      ...agents,
      Recommendation: { ...agents.Recommendation, run: async () => { throw new Error("model overloaded"); } },
    }).supervisor.runCase("case_clean", "EXCEPTION_ONLY");
    expect(repo.listFindings(run.id).find((f) => f.agent === "Recommendation")?.status).toBe("ERROR");
    expect(run).toMatchObject({ state: "AWAITING_HUMAN", recommendation: { decision: "REFER" }, finalDecision: null });
  });
});

describe("EXCEPTION_ONLY auto-completes the clean case", () => {
  it("executes APPROVE without a human and completes the run", async () => {
    const run = await workflow().supervisor.runCase("case_clean", "EXCEPTION_ONLY");

    expect(run.state).toBe("COMPLETED");
    expect(run.completedAt).not.toBeNull();
    expect(run.recommendation?.decision).toBe("APPROVE");
    expect(run.finalDecision).toMatchObject({ decision: "APPROVE", decidedBy: "SYSTEM", actor: "action-executor" });
    expect(repo.listFindings(run.id).every((f) => f.status === "PASS")).toBe(true);

    const audit = auditOf(run.id);
    expect(states(audit)).toEqual(["RUNNING", "COMPLETED"]); // never AWAITING_HUMAN
    expect(audit.find((e) => e.type === "POLICY_EVALUATED")?.payload).toMatchObject({ action: "AUTO_EXECUTE" });
    expect(audit.find((e) => e.type === "ACTION_EXECUTED")?.payload).toMatchObject({ action: "ONBOARD_CUSTOMER", decidedBy: "SYSTEM" });
    expect(types(audit)).not.toContain("HUMAN_DECISION");
  });

  it("the same clean case waits for a human under HUMAN_APPROVAL", async () => {
    const run = await workflow().supervisor.runCase("case_clean", "HUMAN_APPROVAL");
    expect(run).toMatchObject({ state: "AWAITING_HUMAN", finalDecision: null, recommendation: { decision: "APPROVE" } });
  });
});

describe("the flaky case succeeds on retry", () => {
  it.each<[AutonomyMode, string]>([
    ["HUMAN_APPROVAL", "AWAITING_HUMAN"],
    ["EXCEPTION_ONLY", "COMPLETED"],
  ])("RiskIndicator fails once, the retry succeeds, the run is not degraded (%s)", async (mode, endState) => {
    const run = await workflow().supervisor.runCase("case_flaky", mode);

    const risk = repo.listFindings(run.id).find((f) => f.agent === "RiskIndicator")!;
    expect(risk).toMatchObject({ status: "PASS", attempt: 2 });
    expect(repo.listFindings(run.id).some((f) => f.status === "ERROR")).toBe(false);

    const audit = auditOf(run.id);
    const riskEvents = audit.filter((e) => e.actor === "RiskIndicator" || e.payload.agent === "RiskIndicator");
    expect(types(riskEvents)).toEqual(["AGENT_STARTED", "AGENT_ERROR", "AGENT_RETRY", "AGENT_STARTED", "AGENT_SUCCEEDED"]);
    expect(riskEvents[1]!.payload).toMatchObject({ attempt: 1, kind: "LLM_TRANSIENT" });
    expect(sleeps).toEqual([200]);

    // The retry is invisible to the outcome: same result as the clean case.
    expect(types(audit)).not.toContain("DEGRADED_TO_REFER");
    expect(run.recommendation?.decision).toBe("APPROVE");
    expect(run.state).toBe(endState);
  });
});
