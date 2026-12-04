import express, { Router } from "express";
import { randomUUID } from "node:crypto";
import {
  APP_NAME,
  CreateCaseRequest,
  DecisionRequest,
  PolicyEvaluation,
  StartRunRequest,
  type CaseDetail,
  type CaseSummary,
  type RunDetail,
} from "@ocr/shared";
import type { Repo } from "./db/repo";
import type { Supervisor } from "./supervisor/Supervisor";
import type { ActionExecutor } from "./actions/ActionExecutor";
import { errorHandler, HttpError, notFound } from "./errors";

export interface AppDeps {
  repo: Repo;
  supervisor: Supervisor;
  executor: ActionExecutor;
}

export function createApp({ repo, supervisor, executor }: AppDeps) {
  const app = express();
  app.use(express.json({ limit: "256kb" }));
  const api = Router();

  api.get("/health", (_req, res) => {
    res.json({ ok: true, app: APP_NAME });
  });

  // ----- cases -----

  api.get("/cases", (_req, res) => {
    const summaries: CaseSummary[] = repo.listCases().map((c) => {
      const runs = repo.listRuns({ caseId: c.id });
      return { case: c, latestRun: runs[0] ?? null, runCount: runs.length };
    });
    res.json(summaries);
  });

  api.post("/cases", (req, res) => {
    const input = CreateCaseRequest.parse(req.body);
    const id = input.id ?? `case_${randomUUID().slice(0, 8)}`;
    if (repo.getCase(id)) throw new HttpError(409, "CONFLICT", `Case ${id} already exists`);
    const reference = input.reference ?? `ONB-${Date.now().toString(36).toUpperCase()}`;
    if (repo.listCases().some((c) => c.reference === reference)) {
      throw new HttpError(409, "CONFLICT", `Reference ${reference} already exists`);
    }
    res.status(201).json(repo.upsertCase({ ...input, id, reference }));
  });

  api.get("/cases/:id", (req, res) => {
    const c = repo.getCase(req.params.id);
    if (!c) throw notFound("Case");
    const detail: CaseDetail = { case: c, runs: repo.listRuns({ caseId: c.id }) };
    res.json(detail);
  });

  /**
   * Start a review. Returns 202 with the CREATED run and executes in the
   * background (poll GET /runs/:id). ?wait=true executes before responding.
   */
  api.post("/cases/:id/run", async (req, res) => {
    const { mode } = StartRunRequest.parse(req.body);
    if (!repo.getCase(req.params.id)) throw notFound("Case");
    const run = supervisor.startRun(req.params.id, mode);

    if (req.query.wait === "true" || req.query.wait === "1") {
      await supervisor.execute(run.id);
      res.status(201).json(runDetail(run.id));
      return;
    }
    supervisor.execute(run.id).catch((err) => console.error(`[server] run ${run.id} crashed`, err));
    res.status(202).location(`/api/runs/${run.id}`).json(run);
  });

  // ----- runs -----

  api.get("/runs/:id", (req, res) => {
    res.json(runDetail(req.params.id));
  });

  api.post("/runs/:id/decision", (req, res) => {
    const body = DecisionRequest.parse(req.body);
    if (!repo.getRun(req.params.id)) throw notFound("Run");
    executor.applyHumanDecision(req.params.id, body);
    res.json(runDetail(req.params.id));
  });

  function runDetail(runId: string): RunDetail {
    const run = repo.getRun(runId);
    if (!run) throw notFound("Run");
    const audit = repo.listAudit(runId);
    const policyEvent = audit.findLast((e) => e.type === "POLICY_EVALUATED");
    return {
      run,
      case: repo.getCase(run.caseId)!,
      findings: repo.listFindings(runId),
      audit,
      policy: policyEvent ? PolicyEvaluation.parse(policyEvent.payload) : null,
    };
  }

  app.use("/api", api);
  app.use("/api", (_req, _res) => {
    throw notFound("Route");
  });
  app.use(errorHandler);
  return app;
}
