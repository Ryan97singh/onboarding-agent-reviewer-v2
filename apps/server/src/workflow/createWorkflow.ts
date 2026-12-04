import type { Repo } from "../db/repo";
import type { LlmClient } from "../llm/LlmClient";
import { ActionExecutor } from "../actions/ActionExecutor";
import { Supervisor, type SupervisorDeps } from "../supervisor/Supervisor";
import { DEFAULT_POLICY, type PolicyConfig } from "../policy/autonomyPolicy";
import { policyRouter } from "./policyRouter";

export interface WorkflowOptions extends Omit<SupervisorDeps, "repo" | "llm" | "router"> {
  policy?: PolicyConfig;
}

/** The production wiring: Supervisor -> autonomy policy -> ActionExecutor. Tests use it too. */
export function createWorkflow(repo: Repo, llm: LlmClient, opts: WorkflowOptions = {}) {
  const { policy = DEFAULT_POLICY, ...supervisorOpts } = opts;
  const executor = new ActionExecutor(repo, policy, supervisorOpts.clock);
  const supervisor = new Supervisor({ repo, llm, router: policyRouter(repo, executor), ...supervisorOpts });
  return { supervisor, executor };
}
