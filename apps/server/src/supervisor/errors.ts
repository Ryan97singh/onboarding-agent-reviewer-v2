import { LlmError } from "../llm/LlmClient";
import { AgentOutputInvalidError } from "../agents/types";

export class AgentTimeoutError extends Error {
  readonly retryable = true;
  constructor(readonly timeoutMs: number) {
    super(`Agent attempt timed out after ${timeoutMs}ms`);
    this.name = "AgentTimeoutError";
  }
}

/** The Supervisor built a bad input: a bug, so retrying won't help. */
export class AgentInputInvalidError extends Error {
  readonly retryable = false;
  constructor(readonly issues: string[]) {
    super(`Agent input failed schema validation: ${issues.join("; ")}`);
    this.name = "AgentInputInvalidError";
  }
}

export class BudgetExceededError extends Error {
  readonly retryable = false;
  constructor(message: string) {
    super(`Run budget exceeded: ${message}`);
    this.name = "BudgetExceededError";
  }
}

export type ErrorKind = "TIMEOUT" | "OUTPUT_INVALID" | "INPUT_INVALID" | "BUDGET" | "LLM_TRANSIENT" | "LLM_PERMANENT" | "ERROR";

export function errorKind(err: unknown): ErrorKind {
  if (err instanceof AgentTimeoutError) return "TIMEOUT";
  if (err instanceof AgentOutputInvalidError) return "OUTPUT_INVALID";
  if (err instanceof AgentInputInvalidError) return "INPUT_INVALID";
  if (err instanceof BudgetExceededError) return "BUDGET";
  if (err instanceof LlmError) return err.retryable ? "LLM_TRANSIENT" : "LLM_PERMANENT";
  return "ERROR";
}

/** Errors are retryable unless they say otherwise (unknown errors get the benefit of the doubt). */
export function isRetryable(err: unknown): boolean {
  if (err && typeof err === "object" && "retryable" in err) return Boolean((err as { retryable: unknown }).retryable);
  return true;
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
