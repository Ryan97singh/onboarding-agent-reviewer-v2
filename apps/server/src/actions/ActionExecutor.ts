import {
  DECISION_ACTIONS,
  type Decision,
  type DecisionRequest,
  type FinalDecision,
  type PolicyEvaluation,
  type WorkflowRun,
} from "@ocr/shared";
import { systemClock, type Clock, type Repo } from "../db/repo";
import { transitionWithAudit } from "../workflow/transition";
import { checkHumanDecision, DEFAULT_POLICY, evaluatePolicy, type PolicyConfig } from "../policy/autonomyPolicy";

export const EXECUTOR_ACTOR = "action-executor";

export class ActionError extends Error {
  constructor(
    readonly code: "NOT_FOUND" | "CONFLICT" | "POLICY_DENIED" | "INVALID",
    message: string,
  ) {
    super(message);
    this.name = "ActionError";
  }
}

/**
 * The only component that writes a final decision (enforced by a test that
 * scans the source). Every path is policy-checked here, not by the caller,
 * so a buggy router or route cannot bypass the autonomy policy.
 */
export class ActionExecutor {
  constructor(
    private readonly repo: Repo,
    private readonly policy: PolicyConfig = DEFAULT_POLICY,
    private readonly clock: Clock = systemClock,
  ) {}

  /** Re-evaluate the policy for a run from stored data. */
  evaluate(runId: string): PolicyEvaluation {
    const run = this.mustGetRun(runId);
    if (!run.recommendation) throw new ActionError("CONFLICT", `Run ${runId} has no recommendation yet`);
    const findings = this.repo.listFindings(runId);
    return evaluatePolicy(
      {
        mode: run.autonomyMode,
        recommendation: run.recommendation,
        // Degraded: some agent failed (ERROR finding), or the Recommendation agent never
        // produced a valid finding and the Supervisor used the REFER fallback.
        degraded:
          findings.some((f) => f.status === "ERROR") ||
          !findings.some((f) => f.agent === "Recommendation" && f.status !== "ERROR"),
        findings,
      },
      this.policy,
    );
  }

  /** Execute the recommendation without a human. Refused unless the policy allows it. */
  executeAutomatic(runId: string): WorkflowRun {
    return this.repo.transaction(() => {
      const run = this.mustGetRun(runId);
      if (run.state !== "RUNNING") throw new ActionError("CONFLICT", `Run is ${run.state}, expected RUNNING`);
      const policy = this.evaluate(runId);
      if (policy.action !== "AUTO_EXECUTE") {
        throw new ActionError("POLICY_DENIED", `Policy requires a human: ${policy.reasons.join("; ")}`);
      }
      return this.commit(run, {
        decision: run.recommendation!.decision,
        decidedBy: "SYSTEM",
        actor: EXECUTOR_ACTOR,
        note: policy.reasons.join("; "),
        decidedAt: this.clock.now(),
      }, { policy });
    });
  }

  /** Apply a reviewer's approve/override to a run that is AWAITING_HUMAN. */
  applyHumanDecision(runId: string, req: DecisionRequest): WorkflowRun {
    return this.repo.transaction(() => {
      const run = this.mustGetRun(runId);
      if (run.state !== "AWAITING_HUMAN") throw new ActionError("CONFLICT", `Run is ${run.state}, expected AWAITING_HUMAN`);
      if (run.finalDecision) throw new ActionError("CONFLICT", "Run already has a final decision");
      const recommended = run.recommendation;
      if (!recommended) throw new ActionError("CONFLICT", "Run has no recommendation");

      let decision: Decision;
      let note: string | undefined;
      if (req.action === "approve") {
        decision = recommended.decision;
        note = req.note;
      } else {
        if (req.decision === recommended.decision) {
          throw new ActionError("INVALID", `Override must differ from the recommendation (${recommended.decision}); use approve instead`);
        }
        decision = req.decision;
        note = req.reason;
      }

      const guard = checkHumanDecision(decision, this.repo.listFindings(runId));
      if (!guard.allowed) throw new ActionError("POLICY_DENIED", guard.reason);

      this.repo.appendAudit({
        runId, caseId: run.caseId, type: "HUMAN_DECISION", actor: req.reviewer,
        payload: { action: req.action, recommended: recommended.decision, decision, ...(note ? { note } : {}) },
      });
      return this.commit(run, { decision, decidedBy: "HUMAN", actor: req.reviewer, note, decidedAt: this.clock.now() }, {
        overridden: req.action === "override",
      });
    });
  }

  private commit(run: WorkflowRun, decision: FinalDecision, extra: Record<string, unknown>): WorkflowRun {
    this.repo.saveDecision(run.id, decision);
    this.repo.appendAudit({
      runId: run.id, caseId: run.caseId, type: "ACTION_EXECUTED", actor: EXECUTOR_ACTOR,
      payload: { action: DECISION_ACTIONS[decision.decision], decision: decision.decision, decidedBy: decision.decidedBy, by: decision.actor, ...extra },
    });
    return transitionWithAudit(this.repo, run.id, "COMPLETED", EXECUTOR_ACTOR, `${decision.decidedBy} decision ${decision.decision} executed`);
  }

  private mustGetRun(runId: string): WorkflowRun {
    const run = this.repo.getRun(runId);
    if (!run) throw new ActionError("NOT_FOUND", `Run not found: ${runId}`);
    return run;
  }
}
