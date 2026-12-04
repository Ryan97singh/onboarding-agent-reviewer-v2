import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SEED_CASES, type CaseSummary, type RunDetail } from "@ocr/shared";
import { openDb } from "./db/db";
import { Repo } from "./db/repo";
import { seed } from "./db/seed";
import { MockLlm } from "./llm/MockLlm";
import { Supervisor } from "./supervisor/Supervisor";
import { ActionExecutor } from "./actions/ActionExecutor";
import { policyRouter } from "./workflow/policyRouter";
import { createApp } from "./app";

let server: Server;
let base: string;

beforeAll(async () => {
  const repo = new Repo(openDb(":memory:"));
  seed(repo);
  const executor = new ActionExecutor(repo);
  const supervisor = new Supervisor({ repo, llm: new MockLlm(), router: policyRouter(repo, executor), sleep: async () => {} });
  server = createApp({ repo, supervisor, executor }).listen(0);
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

async function call<T = any>(method: string, path: string, body?: unknown): Promise<{ status: number; body: T }> {
  const res = await fetch(base + path, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as T };
}

async function poll(runId: string): Promise<RunDetail> {
  for (let i = 0; i < 100; i++) {
    const { body } = await call<RunDetail>("GET", `/runs/${runId}`);
    if (!["CREATED", "RUNNING"].includes(body.run.state)) return body;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error("run did not settle");
}

describe("cases", () => {
  it("GET /cases lists seeded cases with no runs yet", async () => {
    const { status, body } = await call<CaseSummary[]>("GET", "/cases");
    expect(status).toBe(200);
    expect(body.map((s) => s.case.reference)).toEqual(["ONB-1001", "ONB-1002", "ONB-1003", "ONB-1004", "ONB-1005"]);
    expect(body[0]).toMatchObject({ latestRun: null, runCount: 0 });
  });

  it("POST /cases creates a synthetic case, generating id and reference", async () => {
    const { id: _i, reference: _r, ...rest } = SEED_CASES.clean;
    const { status, body } = await call("POST", "/cases", { ...rest, applicant: { ...rest.applicant, fullName: "New Person" } });
    expect(status).toBe(201);
    expect(body.id).toMatch(/^case_/);
    expect(body.reference).toMatch(/^ONB-/);
    expect((await call("GET", `/cases/${body.id}`)).body.case.applicant.fullName).toBe("New Person");
  });

  it("POST /cases rejects invalid, non-synthetic and duplicate cases", async () => {
    expect((await call("POST", "/cases", { applicant: {} })).body.error.code).toBe("VALIDATION");
    expect((await call("POST", "/cases", { ...SEED_CASES.clean, id: "x1", reference: "X-1", synthetic: false })).status).toBe(400);
    expect((await call("POST", "/cases", SEED_CASES.clean)).status).toBe(409);
    expect((await call("POST", "/cases", "{not json")).body.error.code).toBe("BAD_JSON");
  });

  it("GET /cases/:id 404s for unknown cases", async () => {
    expect((await call("GET", "/cases/nope")).status).toBe(404);
  });
});

describe("runs", () => {
  it("POST /cases/:id/run returns 202 and the run settles in the background", async () => {
    const start = await call("POST", "/cases/case_clean/run", { mode: "EXCEPTION_ONLY" });
    expect(start.status).toBe(202);
    expect(start.body.state).toBe("CREATED");
    const detail = await poll(start.body.id);
    expect(detail.run).toMatchObject({ state: "COMPLETED", finalDecision: { decision: "APPROVE", decidedBy: "SYSTEM" } });
    expect(detail.policy).toMatchObject({ action: "AUTO_EXECUTE" });
    expect(detail.findings).toHaveLength(4);
    expect(detail.case.id).toBe("case_clean");
  });

  it("?wait=true runs synchronously; GET /cases shows the latest run", async () => {
    const { status, body } = await call<RunDetail>("POST", "/cases/case_flaky/run?wait=true", { mode: "HUMAN_APPROVAL" });
    expect(status).toBe(201);
    expect(body.run.state).toBe("AWAITING_HUMAN");
    expect(body.audit.some((e) => e.type === "AGENT_RETRY")).toBe(true);
    const list = (await call<CaseSummary[]>("GET", "/cases")).body;
    expect(list.find((s) => s.case.id === "case_flaky")?.latestRun?.id).toBe(body.run.id);
  });

  it("validates the run request", async () => {
    expect((await call("POST", "/cases/case_clean/run", { mode: "YOLO" })).status).toBe(400);
    expect((await call("POST", "/cases/case_clean/run", {})).status).toBe(400);
    expect((await call("POST", "/cases/nope/run", { mode: "HUMAN_APPROVAL" })).status).toBe(404);
    expect((await call("GET", "/runs/nope")).status).toBe(404);
  });
});

describe("POST /runs/:id/decision", () => {
  const awaiting = async (caseId: string) =>
    (await call<RunDetail>("POST", `/cases/${caseId}/run?wait=true`, { mode: "HUMAN_APPROVAL" })).body.run.id;

  it("approve completes the run with the recommended decision", async () => {
    const id = await awaiting("case_name_mismatch");
    const { status, body } = await call<RunDetail>("POST", `/runs/${id}/decision`, { action: "approve", reviewer: "rev_1" });
    expect(status).toBe(200);
    expect(body.run).toMatchObject({ state: "COMPLETED", finalDecision: { decision: "REFER", decidedBy: "HUMAN", actor: "rev_1" } });
    expect(body.audit.map((e) => e.type)).toEqual(expect.arrayContaining(["HUMAN_DECISION", "ACTION_EXECUTED"]));
  });

  it("override needs a decision and a reason", async () => {
    const id = await awaiting("case_name_mismatch");
    expect((await call("POST", `/runs/${id}/decision`, { action: "override", reviewer: "r", decision: "APPROVE" })).status).toBe(400);
    expect((await call("POST", `/runs/${id}/decision`, { action: "override", reviewer: "r", decision: "APPROVE", reason: "short" })).status).toBe(400);
    expect((await call("POST", `/runs/${id}/decision`, { action: "override", reviewer: "r", decision: "REFER", reason: "same as recommended" })).status).toBe(400);
    const ok = await call<RunDetail>("POST", `/runs/${id}/decision`, { action: "override", reviewer: "r", decision: "APPROVE", reason: "Married name, certificate verified" });
    expect(ok.status).toBe(200);
    expect(ok.body.run.finalDecision).toMatchObject({ decision: "APPROVE", note: "Married name, certificate verified" });
  });

  it("409 on a second decision or a run that is not awaiting a human", async () => {
    const id = await awaiting("case_missing_poa");
    await call("POST", `/runs/${id}/decision`, { action: "approve", reviewer: "r" });
    expect((await call("POST", `/runs/${id}/decision`, { action: "approve", reviewer: "r" })).status).toBe(409);
    const auto = await call<RunDetail>("POST", "/cases/case_clean/run?wait=true", { mode: "EXCEPTION_ONLY" });
    expect((await call("POST", `/runs/${auto.body.run.id}/decision`, { action: "approve", reviewer: "r" })).status).toBe(409);
  });

  it("422 when a human tries to approve a sanctions hit", async () => {
    const id = await awaiting("case_sanctions_hit");
    const res = await call("POST", `/runs/${id}/decision`, { action: "override", reviewer: "r", decision: "APPROVE", reason: "looks fine to me" });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("POLICY_DENIED");
  });

  it("404 for an unknown run and unknown routes", async () => {
    expect((await call("POST", "/runs/nope/decision", { action: "approve", reviewer: "r" })).status).toBe(404);
    expect((await call("GET", "/nope")).status).toBe(404);
  });
});
