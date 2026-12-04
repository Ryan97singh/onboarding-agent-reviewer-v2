import type { RunState, WorkflowRun } from "@ocr/shared";
import type { Repo } from "../db/repo";

/** Change run state and record STATE_CHANGED atomically. */
export function transitionWithAudit(
  repo: Repo,
  runId: string,
  to: RunState,
  actor: string,
  reason: string,
  error?: string,
): WorkflowRun {
  return repo.transaction(() => {
    const before = repo.getRun(runId);
    const next = repo.transitionRun(runId, to, { error });
    repo.appendAudit({ runId, caseId: next.caseId, type: "STATE_CHANGED", actor, payload: { from: before?.state, to, reason } });
    return next;
  });
}
