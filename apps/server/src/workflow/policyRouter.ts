import type { Repo } from "../db/repo";
import type { ActionExecutor } from "../actions/ActionExecutor";
import type { RunRouter } from "../supervisor/Supervisor";

/**
 * After the recommendation: evaluate the autonomy policy, then either let
 * ActionExecutor execute (it re-checks the policy) or hand the run to a human.
 */
export const policyRouter =
  (repo: Repo, executor: ActionExecutor): RunRouter =>
  ({ run, transition }) => {
    const policy = executor.evaluate(run.id);
    repo.appendAudit({ runId: run.id, caseId: run.caseId, type: "POLICY_EVALUATED", actor: "autonomy-policy", payload: policy });
    return policy.action === "AUTO_EXECUTE"
      ? executor.executeAutomatic(run.id)
      : transition("AWAITING_HUMAN", `Policy: ${policy.reasons.join("; ")}`);
  };
