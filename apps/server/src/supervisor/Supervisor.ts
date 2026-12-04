import {
  ANALYSIS_AGENTS,
  type AgentFinding,
  type AgentName,
  type AuditEventType,
  type AutonomyMode,
  type OnboardingCase,
  type Recommendation,
  type RunState,
  type WorkflowRun,
} from "@ocr/shared";
import { defaultAgents, type AgentRegistry, type AnyAgent } from "../agents";
import { AgentOutputInvalidError } from "../agents/types";
import type { LlmClient } from "../llm/LlmClient";
import { systemClock, type Clock, type Repo } from "../db/repo";
import { transitionWithAudit } from "../workflow/transition";
import {
  AgentInputInvalidError,
  AgentTimeoutError,
  BudgetExceededError,
  errorKind,
  errorMessage,
  isRetryable,
} from "./errors";

export interface SupervisorConfig {
  /** Per-attempt timeout; override per agent with timeoutsMs. */
  agentTimeoutMs: number;
  timeoutsMs?: Partial<Record<AgentName, number>>;
  /** Retries after the first attempt (2 => up to 3 attempts). */
  maxRetries: number;
  /** Exponential backoff: base * 2^(attempt-1), capped at backoffMaxMs. */
  backoffBaseMs: number;
  backoffMaxMs: number;
  /** Global budget for one run, shared by all agents. */
  budget: { maxAttempts: number; maxWallMs: number };
}

export const DEFAULT_SUPERVISOR_CONFIG: SupervisorConfig = {
  agentTimeoutMs: 5_000,
  maxRetries: 2,
  backoffBaseMs: 200,
  backoffMaxMs: 2_000,
  budget: { maxAttempts: 12, maxWallMs: 30_000 },
};

export interface RouteArgs {
  run: WorkflowRun;
  case: OnboardingCase;
  recommendation: Recommendation;
  degraded: boolean;
  /** State change + STATE_CHANGED audit event. */
  transition(to: RunState, reason: string): WorkflowRun;
}
/**
 * Decides where a run goes after the recommendation (autonomy policy +
 * ActionExecutor plug in here). The default sends every run to a human.
 */
export type RunRouter = (args: RouteArgs) => Promise<WorkflowRun> | WorkflowRun;

export const awaitHumanRouter: RunRouter = ({ transition }) =>
  transition("AWAITING_HUMAN", "Recommendation ready for human review");

export interface SupervisorDeps {
  repo: Repo;
  llm: LlmClient;
  agents?: AgentRegistry;
  config?: Partial<SupervisorConfig>;
  router?: RunRouter;
  clock?: Clock;
  /** Monotonic ms, for timing and the wall-clock budget. */
  nowMs?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

type AgentResult<O> =
  | { ok: true; finding: AgentFinding<O>; attempts: number }
  | { ok: false; reason: string; attempts: number };

class RunBudget {
  private attempts = 0;
  private readonly startedAt: number;

  constructor(
    private readonly limits: SupervisorConfig["budget"],
    private readonly nowMs: () => number,
  ) {
    this.startedAt = nowMs();
  }

  remainingMs(): number {
    return this.limits.maxWallMs - (this.nowMs() - this.startedAt);
  }

  /** Reserve one agent attempt or throw. */
  take(): void {
    if (this.attempts >= this.limits.maxAttempts) {
      throw new BudgetExceededError(`attempt budget of ${this.limits.maxAttempts} used up`);
    }
    if (this.remainingMs() <= 0) {
      throw new BudgetExceededError(`wall-clock budget of ${this.limits.maxWallMs}ms used up`);
    }
    this.attempts++;
  }

  get used() {
    return { attempts: this.attempts, elapsedMs: Math.round(this.nowMs() - this.startedAt) };
  }
}

/**
 * Coordinates one review run: three analysis agents in parallel, then the
 * Recommendation agent. Owns timeouts, retries with backoff, output
 * validation, the run-wide budget, state transitions and audit events.
 *
 * Agent failures degrade the run to a REFER recommendation (a human looks at
 * it); only infrastructure errors move the run to FAILED. The Supervisor never
 * writes a final decision.
 */
export class Supervisor {
  readonly config: SupervisorConfig;
  private readonly repo: Repo;
  private readonly llm: LlmClient;
  private readonly agents: AgentRegistry;
  private readonly router: RunRouter;
  private readonly clock: Clock;
  private readonly nowMs: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(deps: SupervisorDeps) {
    this.repo = deps.repo;
    this.llm = deps.llm;
    this.agents = deps.agents ?? defaultAgents();
    this.config = {
      ...DEFAULT_SUPERVISOR_CONFIG,
      ...deps.config,
      budget: { ...DEFAULT_SUPERVISOR_CONFIG.budget, ...deps.config?.budget },
    };
    this.router = deps.router ?? awaitHumanRouter;
    this.clock = deps.clock ?? systemClock;
    this.nowMs = deps.nowMs ?? (() => performance.now());
    this.sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  /** Create a run in CREATED. */
  startRun(caseId: string, autonomyMode: AutonomyMode): WorkflowRun {
    if (!this.repo.getCase(caseId)) throw new Error(`Case not found: ${caseId}`);
    return this.repo.transaction(() => {
      const run = this.repo.createRun(caseId, autonomyMode);
      this.audit(run, "RUN_CREATED", "supervisor", { autonomyMode, model: this.llm.model });
      return run;
    });
  }

  async runCase(caseId: string, autonomyMode: AutonomyMode): Promise<WorkflowRun> {
    return this.execute(this.startRun(caseId, autonomyMode).id);
  }

  /** Execute a CREATED run to AWAITING_HUMAN, COMPLETED or FAILED. */
  async execute(runId: string): Promise<WorkflowRun> {
    const created = this.repo.getRun(runId);
    if (!created) throw new Error(`Run not found: ${runId}`);
    const c = this.repo.getCase(created.caseId);
    if (!c) throw new Error(`Case not found: ${created.caseId}`);

    // Throws InvalidTransitionError if the run was already started.
    const run = this.transition(created, "RUNNING", "Supervisor started review");

    try {
      const budget = new RunBudget(this.config.budget, this.nowMs);

      const analysis = await Promise.all(
        ANALYSIS_AGENTS.map(async (name) => [name, await this.executeAgent(this.agents[name], { case: c }, run, budget)] as const),
      );
      const failed = analysis.filter(([, r]) => !r.ok).map(([name]) => name);

      let recommendation: Recommendation;
      let degradedReasons: string[] = [];

      if (failed.length) {
        degradedReasons = analysis.flatMap(([name, r]) => (r.ok ? [] : [`${name} failed after ${r.attempts} attempt(s): ${r.reason}`]));
        recommendation = referFallback(degradedReasons);
      } else {
        const findings = Object.fromEntries(analysis.map(([name, r]) => [name, (r as { finding: unknown }).finding]));
        const r = await this.executeAgent<Recommendation>(this.agents.Recommendation, { case: c, findings }, run, budget);
        if (r.ok) {
          recommendation = r.finding.output;
        } else {
          degradedReasons = [`Recommendation failed after ${r.attempts} attempt(s): ${r.reason}`];
          recommendation = referFallback(degradedReasons);
        }
      }

      const degraded = degradedReasons.length > 0;
      this.repo.transaction(() => {
        this.repo.saveRecommendation(run.id, recommendation);
        if (degraded) this.audit(run, "DEGRADED_TO_REFER", "supervisor", { failedAgents: failed, reasons: degradedReasons });
        this.audit(run, "RECOMMENDATION_MADE", degraded ? "supervisor" : "Recommendation", {
          decision: recommendation.decision,
          confidence: recommendation.confidence,
          requiresHumanReview: recommendation.requiresHumanReview,
          degraded,
          budgetUsed: budget.used,
        });
      });

      return await this.router({
        run: this.repo.getRun(run.id)!,
        case: c,
        recommendation,
        degraded,
        transition: (to, reason) => this.transition(this.repo.getRun(run.id)!, to, reason),
      });
    } catch (err) {
      // Infrastructure failure (DB, router, bug): the run cannot be trusted.
      const message = errorMessage(err);
      try {
        return this.transition(this.repo.getRun(run.id)!, "FAILED", `Unexpected error: ${message}`, message);
      } catch {
        throw err;
      }
    }
  }

  // ---------- one agent: validate input, attempt with timeout, validate output, retry ----------

  private async executeAgent<O>(
    agent: AnyAgent,
    rawInput: unknown,
    run: WorkflowRun,
    budget: RunBudget,
  ): Promise<AgentResult<O>> {
    // Final failure: record an ERROR finding (so reviewers see which check is
    // missing and why) and AGENT_FAILED, atomically.
    const fail = (reason: string, attempts: number, extra: Record<string, unknown> = {}): AgentResult<O> => {
      this.repo.transaction(() => {
        this.repo.saveFinding(
          {
            agent: agent.name,
            runId: run.id,
            caseId: run.caseId,
            status: "ERROR",
            confidence: 0,
            summary: `${agent.name} did not produce a valid finding after ${attempts} attempt(s)`,
            issues: [{ code: "AGENT_FAILED", severity: "HIGH", message: reason, evidence: { attempts, ...extra } }],
            output: null,
            createdAt: this.clock.now(),
          },
          attempts,
        );
        this.audit(run, "AGENT_FAILED", "supervisor", { agent: agent.name, attempts, reason, ...extra });
      });
      return { ok: false, reason, attempts };
    };

    const input = agent.inputSchema.safeParse(rawInput);
    if (!input.success) {
      const err = new AgentInputInvalidError(input.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`));
      return fail(err.message, 0, { kind: errorKind(err), issues: err.issues });
    }

    const maxAttempts = this.config.maxRetries + 1;
    const timeoutMs = this.config.timeoutsMs?.[agent.name] ?? this.config.agentTimeoutMs;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        budget.take();
      } catch (err) {
        this.audit(run, "BUDGET_EXHAUSTED", "supervisor", { agent: agent.name, attempt, reason: errorMessage(err), ...budget.used });
        return fail(errorMessage(err), attempt - 1, { kind: "BUDGET" });
      }

      const attemptTimeout = Math.max(1, Math.min(timeoutMs, budget.remainingMs()));
      this.audit(run, "AGENT_STARTED", agent.name, { attempt, timeoutMs: attemptTimeout });
      const t0 = this.nowMs();

      try {
        const raw = await withTimeout(
          (signal) =>
            agent.run(input.data, {
              runId: run.id,
              caseId: run.caseId,
              attempt,
              llm: this.llm,
              signal,
              now: () => this.clock.now(),
            }),
          attemptTimeout,
        );

        const parsed = agent.outputSchema.safeParse(raw);
        if (!parsed.success) {
          throw new AgentOutputInvalidError(
            `${agent.name} output failed schema validation`,
            parsed.error.issues.slice(0, 10).map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`),
          );
        }
        const finding = parsed.data as AgentFinding<O>;
        if (finding.agent !== agent.name || finding.runId !== run.id || finding.caseId !== run.caseId) {
          throw new AgentOutputInvalidError(`${agent.name} returned a finding for the wrong agent/run/case`);
        }

        const durationMs = Math.round(this.nowMs() - t0);
        this.repo.transaction(() => {
          this.repo.saveFinding(finding, attempt);
          this.audit(run, "AGENT_SUCCEEDED", agent.name, {
            attempt, durationMs, status: finding.status, confidence: finding.confidence, issueCount: finding.issues.length,
          });
        });
        return { ok: true, finding, attempts: attempt };
      } catch (err) {
        const durationMs = Math.round(this.nowMs() - t0);
        const kind = errorKind(err);
        const reason = errorMessage(err);
        const type: AuditEventType =
          err instanceof AgentTimeoutError ? "AGENT_TIMEOUT" : err instanceof AgentOutputInvalidError ? "AGENT_OUTPUT_INVALID" : "AGENT_ERROR";
        this.audit(run, type, agent.name, {
          attempt, durationMs, kind, reason,
          ...(err instanceof AgentOutputInvalidError ? { issues: err.issues } : {}),
        });

        if (!isRetryable(err)) return fail(`${kind}: ${reason}`, attempt, { kind, retryable: false });
        if (attempt === maxAttempts) return fail(`${kind}: ${reason}`, attempt, { kind, retriesExhausted: true });

        const backoffMs = Math.min(this.config.backoffBaseMs * 2 ** (attempt - 1), this.config.backoffMaxMs);
        if (backoffMs >= budget.remainingMs()) {
          this.audit(run, "BUDGET_EXHAUSTED", "supervisor", { agent: agent.name, attempt, reason: "no time left for backoff", backoffMs, ...budget.used });
          return fail(`${kind}: ${reason} (no budget left to retry)`, attempt, { kind: "BUDGET" });
        }
        this.audit(run, "AGENT_RETRY", "supervisor", { agent: agent.name, attempt, nextAttempt: attempt + 1, backoffMs, kind, reason });
        await this.sleep(backoffMs);
      }
    }
    /* c8 ignore next */
    return fail("unreachable", maxAttempts);
  }

  // ---------- helpers ----------

  private transition(run: WorkflowRun, to: RunState, reason: string, error?: string): WorkflowRun {
    return transitionWithAudit(this.repo, run.id, to, "supervisor", reason, error);
  }

  private audit(run: WorkflowRun, type: AuditEventType, actor: string, payload: Record<string, unknown>) {
    this.repo.appendAudit({ runId: run.id, caseId: run.caseId, type, actor, payload });
  }
}

/** Safe default when automation could not finish: hand the case to a person. */
export function referFallback(reasons: string[]): Recommendation {
  return {
    decision: "REFER",
    confidence: 0,
    rationale: "Automated review could not complete; referred to a human reviewer.",
    reasons: reasons.length ? reasons : ["Automated review incomplete"],
    requiresHumanReview: true,
  };
}

/** Race fn against a timer; aborts fn's signal on timeout. Late results are discarded. */
export async function withTimeout<T>(fn: (signal: AbortSignal) => Promise<T>, ms: number): Promise<T> {
  const ac = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const err = new AgentTimeoutError(ms);
      ac.abort(err);
      reject(err);
    }, ms);
  });
  try {
    return await Promise.race([fn(ac.signal), timeout]);
  } finally {
    clearTimeout(timer);
  }
}
