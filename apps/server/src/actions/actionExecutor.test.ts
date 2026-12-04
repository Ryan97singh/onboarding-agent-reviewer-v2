import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";
import { openDb } from "../db/db";
import { Repo } from "../db/repo";
import { seed } from "../db/seed";
import { MockLlm } from "../llm/MockLlm";
import { Supervisor } from "../supervisor/Supervisor";
import { policyRouter } from "../workflow/policyRouter";
import { ActionError, ActionExecutor } from "./ActionExecutor";

let repo: Repo;
let executor: ActionExecutor;
let supervisor: Supervisor;

beforeEach(() => {
  repo = new Repo(openDb(":memory:"));
  seed(repo);
  executor = new ActionExecutor(repo);
  supervisor = new Supervisor({ repo, llm: new MockLlm(), router: policyRouter(repo, executor), sleep: async () => {} });
});

const types = (runId: string) => repo.listAudit(runId).map((e) => e.type);

describe("policy-routed runs", () => {
  it.each([
    ["case_clean", "COMPLETED", "APPROVE"],
    ["case_missing_poa", "COMPLETED", "REQUEST_INFO"],
    ["case_flaky", "COMPLETED", "APPROVE"],
    ["case_name_mismatch", "AWAITING_HUMAN", null],
    ["case_sanctions_hit", "AWAITING_HUMAN", null],
  ])("EXCEPTION_ONLY %s -> %s", async (caseId, state, decided) => {
    const run = await supervisor.runCase(caseId, "EXCEPTION_ONLY");
    expect(run.state).toBe(state);
    expect(run.finalDecision?.decision ?? null).toBe(decided);
    if (decided) expect(run.finalDecision).toMatchObject({ decidedBy: "SYSTEM", actor: "action-executor" });
    expect(types(run.id)).toContain("POLICY_EVALUATED");
  });

  it("HUMAN_APPROVAL never auto-executes, even a clean case", async () => {
    const run = await supervisor.runCase("case_clean", "HUMAN_APPROVAL");
    expect(run.state).toBe("AWAITING_HUMAN");
    expect(run.finalDecision).toBeNull();
  });

  it("auto-execution audits the action and completes the run", async () => {
    const run = await supervisor.runCase("case_missing_poa", "EXCEPTION_ONLY");
    const executed = repo.listAudit(run.id).find((e) => e.type === "ACTION_EXECUTED");
    expect(executed?.payload).toMatchObject({ action: "REQUEST_DOCUMENTS", decision: "REQUEST_INFO", decidedBy: "SYSTEM" });
    expect(types(run.id).slice(-1)).toEqual(["STATE_CHANGED"]);
  });
});

describe("executeAutomatic is policy-checked itself", () => {
  it("refuses when the policy says a human is needed", async () => {
    // Use a router that skips the policy and tries to force execution.
    const rogue = new Supervisor({ repo, llm: new MockLlm(), router: ({ run }) => executor.executeAutomatic(run.id) });
    const run = await rogue.runCase("case_sanctions_hit", "EXCEPTION_ONLY");
    expect(run.state).toBe("FAILED");
    expect(run.error).toMatch(/Policy requires a human/);
    expect(repo.getDecision(run.id)).toBeNull();
  });
});

describe("human decisions", () => {
  const awaiting = (caseId = "case_name_mismatch") => supervisor.runCase(caseId, "HUMAN_APPROVAL");

  it("approve accepts the recommendation", async () => {
    const run = await awaiting();
    const done = executor.applyHumanDecision(run.id, { action: "approve", reviewer: "rev_alex" });
    expect(done.state).toBe("COMPLETED");
    expect(done.finalDecision).toMatchObject({ decision: "REFER", decidedBy: "HUMAN", actor: "rev_alex" });
    const human = repo.listAudit(run.id).find((e) => e.type === "HUMAN_DECISION");
    expect(human).toMatchObject({ actor: "rev_alex", payload: { action: "approve", recommended: "REFER", decision: "REFER" } });
  });

  it("override records the new decision and the reason", async () => {
    const run = await awaiting();
    const done = executor.applyHumanDecision(run.id, { action: "override", reviewer: "rev_alex", decision: "APPROVE", reason: "Ellison is the married name; certificate seen" });
    expect(done.finalDecision).toMatchObject({ decision: "APPROVE", note: "Ellison is the married name; certificate seen" });
    expect(repo.listAudit(run.id).find((e) => e.type === "ACTION_EXECUTED")?.payload).toMatchObject({ action: "ONBOARD_CUSTOMER", overridden: true });
  });

  it("rejects an override to the same decision", async () => {
    const run = await awaiting();
    expect(() => executor.applyHumanDecision(run.id, { action: "override", reviewer: "r", decision: "REFER", reason: "same thing again" }))
      .toThrow(expect.objectContaining({ code: "INVALID" }));
  });

  it("blocks approving a sanctions hit and leaves the run awaiting", async () => {
    const run = await awaiting("case_sanctions_hit");
    expect(() => executor.applyHumanDecision(run.id, { action: "override", reviewer: "r", decision: "APPROVE", reason: "I know this person" }))
      .toThrow(expect.objectContaining({ code: "POLICY_DENIED" }));
    expect(repo.getRun(run.id)).toMatchObject({ state: "AWAITING_HUMAN", finalDecision: null });
    expect(types(run.id)).not.toContain("HUMAN_DECISION");
  });

  it("only one decision per run", async () => {
    const run = await awaiting();
    executor.applyHumanDecision(run.id, { action: "approve", reviewer: "r1" });
    expect(() => executor.applyHumanDecision(run.id, { action: "approve", reviewer: "r2" })).toThrow(ActionError);
    expect(repo.getDecision(run.id)?.actor).toBe("r1");
  });

  it("cannot decide on an auto-completed run", async () => {
    const run = await supervisor.runCase("case_clean", "EXCEPTION_ONLY");
    expect(() => executor.applyHumanDecision(run.id, { action: "approve", reviewer: "r" })).toThrow(/expected AWAITING_HUMAN/);
  });
});

describe("architecture", () => {
  it("only ActionExecutor writes final decisions", () => {
    const root = fileURLToPath(new URL("..", import.meta.url));
    const walk = (dir: string): string[] =>
      readdirSync(dir).flatMap((f) => {
        const p = join(dir, f);
        return statSync(p).isDirectory() ? walk(p) : p.endsWith(".ts") && !p.endsWith(".test.ts") ? [p] : [];
      });
    const writers = walk(root)
      .filter((f) => /\.saveDecision\(|INSERT INTO decisions/.test(readFileSync(f, "utf8")))
      .map((f) => f.slice(root.length))
      .sort();
    expect(writers).toEqual(["actions/ActionExecutor.ts", "db/repo.ts"]);
  });
});
