import type { AgentName, CaseSimulation } from "@ocr/shared";

export interface LlmRequest {
  agent: AgentName;
  system: string;
  /** Rendered prompt a real model would receive. */
  prompt: string;
  /** Same evidence as structured data (the mock reads this instead of the prompt). */
  payload: unknown;
  meta: {
    runId: string;
    caseId: string;
    attempt: number;
    /** Synthetic-data test hook. Only MockLlm reads it. */
    simulation?: CaseSimulation;
  };
  signal?: AbortSignal;
}

export interface LlmResponse {
  /** Expected to be a JSON document; agents parse and the Supervisor validates. */
  text: string;
  model: string;
}

export interface LlmClient {
  readonly model: string;
  complete(req: LlmRequest): Promise<LlmResponse>;
}

export class LlmError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = new.target.name;
  }
}
/** e.g. rate limit, 5xx, network blip. */
export class TransientLlmError extends LlmError {
  constructor(message: string) {
    super(message, true);
  }
}
/** e.g. bad request, auth, content refusal. Retrying won't help. */
export class PermanentLlmError extends LlmError {
  constructor(message: string) {
    super(message, false);
  }
}
