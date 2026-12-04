import { beforeEach, describe, expect, it } from "vitest";
import { SEED_CASES, type AuditEvent } from "@ocr/shared";
import { openDb } from "../db/db";
import { Repo } from "../db/repo";
import { seed } from "../db/seed";
import { MockLlm } from "../llm/MockLlm";
import { PermanentLlmError } from "../llm/LlmClient";
import { defaultAgents, type AgentRegistry, type AnyAgent } from "../agents";
import { Supervisor, type SupervisorDeps } from "./Supervisor";

let repo: Repo;
let sleeps: number[];

beforeEach(() => {
  repo = new Repo(openDb(":memory:"));
  seed(repo);
  sleeps = [];
});

const make = (over: Partial<SupervisorDeps> = {}) =>
  new Supervisor({ repo, llm: new MockLlm(), sleep: async (ms) => void sleeps.push(ms), ...over });

const types = (events: AuditEvent[]) => events.map((e) => e.type);
const forAgent = (events: AuditEvent[], agent: string) =>
  events.filter((e) => e.actor === agent || e.payload.agent === agent).map((e) => e.type);

/** Replace one agent's run() while keeping its schemas. */
const withRun = (name: keyof AgentRegistry, run: AnyAgent["run"]): AgentRegistry => {
  const agents = defaultAgents();
  return { ...agents, [name]: { ...agents[name], run } };
};
const never = () => new Promise<never>(() => {});

describe("happy paths (seed scenarios)", () => {
  it.each([
    ["case_clean", "APPROVE"],
    ["case_missing_poa", "REQUEST_INFO"],
    ["case_name_mismatch", "REFER"],
    ["case_sanctions_hit", "REJECT"],
  ])("%s -> %s, awaiting human, 4 findings, full audit", async (caseId, decision) => {
    const run = await make().runCase(caseId, "HUMAN_APPROVAL");
    expect(run.state).toBe("AWAITING_HUMAN");
    expect(run.recommendation?.decision).toBe(decision);
    expect(run.finalDecision).toBeNull();
    expect(repo.listFindings(run.id).map((f) => f.agent).sort()).toEqual(["DocumentCompleteness", "IdentityConsistency", "Recommendation", "RiskIndicator"]);

    const audit = repo.listAudit(run.id);
    expect(types(audit)[0]).toBe("RUN_CREATED");
    expect(types(audit).filter((t) => t === "AGENT_SUCCEEDED")).toHaveLength(4);
    expect(audit.filter((e) => e.type === "STATE_CHANGED").map((e) => e.payload.to)).toEqual(["RUNNING", "AWAITING_HUMAN"]);
    expect(types(audit)).toContain("RECOMMENDATION_MADE");
    expect(types(audit)).not.toContain("DEGRADED_TO_REFER");
    // Recommendation only runs after all three analysis agents finished.
    const recStart = audit.findIndex((e) => e.type === "AGENT_STARTED" && e.actor === "Recommendation");
    const lastAnalysis = audit.map((e) => e.type === "AGENT_SUCCEEDED" && e.actor !== "Recommendation").lastIndexOf(true);
    expect(recStart).toBeGreaterThan(lastAnalysis);
  });

  it("never writes a final decision", async () => {
    for (const c of Object.values(SEED_CASES)) await make().runCase(c.id, "EXCEPTION_ONLY");
    expect((repo.db.prepare("SELECT COUNT(*) AS n FROM decisions").get() as { n: number }).n).toBe(0);
  });
});

describe("retries", () => {
  it("flaky case: transient error, retry after backoff, then success", async () => {
    const run = await make().runCase("case_flaky", "HUMAN_APPROVAL");
    expect(run.recommendation?.decision).toBe("APPROVE");
    const audit = repo.listAudit(run.id);
    expect(forAgent(audit, "RiskIndicator")).toEqual(["AGENT_STARTED", "AGENT_ERROR", "AGENT_RETRY", "AGENT_STARTED", "AGENT_SUCCEEDED"]);
    expect(audit.find((e) => e.type === "AGENT_ERROR")?.payload).toMatchObject({ kind: "LLM_TRANSIENT", attempt: 1 });
    expect(repo.listFindings(run.id).find((f) => f.agent === "RiskIndicator")?.attempt).toBe(2);
    expect(sleeps).toEqual([200]);
  });

  it("invalid output is retried and recovers", async () => {
    const real = defaultAgents().IdentityConsistency;
    let calls = 0;
    const agents = withRun("IdentityConsistency", async (input, ctx) => (++calls === 1 ? { agent: "IdentityConsistency", nonsense: true } : real.run(input, ctx)));
    const run = await make({ agents }).runCase("case_clean", "HUMAN_APPROVAL");
    expect(run.recommendation?.decision).toBe("APPROVE");
    const invalid = repo.listAudit(run.id).find((e) => e.type === "AGENT_OUTPUT_INVALID");
    expect(invalid?.payload.issues).toEqual(expect.arrayContaining([expect.stringContaining("status")]));
  });

  it("permanent LLM errors are not retried", async () => {
    const agents = withRun("DocumentCompleteness", async () => { throw new PermanentLlmError("content refused"); });
    const run = await make({ agents }).runCase("case_clean", "HUMAN_APPROVAL");
    expect(forAgent(repo.listAudit(run.id), "DocumentCompleteness")).toEqual(["AGENT_STARTED", "AGENT_ERROR", "AGENT_FAILED"]);
    expect(sleeps).toEqual([]);
  });
});

describe("degradation to REFER", () => {
  it("a timing-out analysis agent exhausts retries, Recommendation is skipped, run is referred", async () => {
    const agents = withRun("RiskIndicator", never);
    const run = await make({ agents, config: { agentTimeoutMs: 20 } }).runCase("case_clean", "EXCEPTION_ONLY");

    expect(run.state).toBe("AWAITING_HUMAN");
    expect(run.recommendation).toMatchObject({ decision: "REFER", confidence: 0, requiresHumanReview: true });
    expect(run.recommendation?.reasons[0]).toMatch(/RiskIndicator failed after 3 attempt\(s\): TIMEOUT/);

    const audit = repo.listAudit(run.id);
    expect(forAgent(audit, "RiskIndicator").filter((t) => t === "AGENT_TIMEOUT")).toHaveLength(3);
    expect(sleeps).toEqual([200, 400]);
    expect(types(audit)).toContain("DEGRADED_TO_REFER");
    expect(audit.some((e) => e.actor === "Recommendation")).toBe(false);
    // Other agents' findings are kept; the failed agent leaves an ERROR finding.
    const findings = repo.listFindings(run.id);
    expect(findings.map((f) => `${f.agent}:${f.status}`).sort()).toEqual([
      "DocumentCompleteness:PASS",
      "IdentityConsistency:PASS",
      "RiskIndicator:ERROR",
    ]);
  });

  it("a failing Recommendation agent degrades to REFER", async () => {
    const agents = withRun("Recommendation", async () => ({ agent: "Recommendation", output: { decision: "YOLO" } }));
    const run = await make({ agents }).runCase("case_clean", "HUMAN_APPROVAL");
    expect(run.recommendation?.decision).toBe("REFER");
    expect(forAgent(repo.listAudit(run.id), "Recommendation").filter((t) => t === "AGENT_OUTPUT_INVALID")).toHaveLength(3);
  });
});

describe("global budget", () => {
  it("attempt budget stops retries across the whole run", async () => {
    const agents = withRun("RiskIndicator", async () => { throw new Error("boom"); });
    const run = await make({ agents, config: { budget: { maxAttempts: 4, maxWallMs: 60_000 } } }).runCase("case_clean", "HUMAN_APPROVAL");
    const audit = repo.listAudit(run.id);
    // 3 analysis agents take 3 attempts, RiskIndicator's retry takes the 4th; its 3rd attempt is refused.
    expect(audit.filter((e) => e.type === "AGENT_STARTED")).toHaveLength(4);
    expect(audit.find((e) => e.type === "BUDGET_EXHAUSTED")?.payload).toMatchObject({ agent: "RiskIndicator", attempt: 3 });
    expect(run.recommendation?.decision).toBe("REFER");
  });

  it("wall-clock budget caps attempt timeouts and blocks retries", async () => {
    const agents = withRun("RiskIndicator", never);
    const run = await make({ agents, config: { agentTimeoutMs: 5_000, budget: { maxAttempts: 12, maxWallMs: 60 } } }).runCase("case_clean", "HUMAN_APPROVAL");
    const audit = repo.listAudit(run.id);
    const started = audit.find((e) => e.type === "AGENT_STARTED" && e.actor === "RiskIndicator");
    expect(started?.payload.timeoutMs).toBeLessThanOrEqual(60);
    expect(types(audit)).toContain("BUDGET_EXHAUSTED");
    expect(run.recommendation?.decision).toBe("REFER");
  });
});

describe("state machine + infrastructure failure", () => {
  it("a run cannot be executed twice", async () => {
    const sup = make();
    const run = await sup.runCase("case_clean", "HUMAN_APPROVAL");
    await expect(sup.execute(run.id)).rejects.toThrow(/Invalid run transition AWAITING_HUMAN -> RUNNING/);
  });

  it("router/infrastructure errors move the run to FAILED with the error recorded", async () => {
    const run = await make({ router: () => { throw new Error("db unavailable"); } }).runCase("case_clean", "HUMAN_APPROVAL");
    expect(run.state).toBe("FAILED");
    expect(run.error).toBe("db unavailable");
    expect(run.completedAt).not.toBeNull();
    expect(repo.listAudit(run.id).at(-1)).toMatchObject({ type: "STATE_CHANGED", payload: { from: "RUNNING", to: "FAILED" } });
  });

  it("rejects unknown cases", () => {
    expect(() => make().startRun("case_nope", "HUMAN_APPROVAL")).toThrow(/Case not found/);
  });

  it("a custom router can complete the run", async () => {
    const run = await make({ router: ({ transition }) => transition("COMPLETED", "test") }).runCase("case_clean", "EXCEPTION_ONLY");
    expect(run.state).toBe("COMPLETED");
  });
});
