import type {
  ApiError,
  AutonomyMode,
  CaseDetail,
  CaseSummary,
  CreateCaseRequest,
  DecisionRequest,
  OnboardingCase,
  RunDetail,
  WorkflowRun,
} from "@ocr/shared";

export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiRequestError(0, "NETWORK", "Cannot reach the server. Is it running?");
  }
  const data = (await res.json().catch(() => null)) as T | ApiError | null;
  if (!res.ok) {
    const err = (data as ApiError | null)?.error;
    // The dev proxy answers 502/503/504 itself when the API server is down.
    if (!err && res.status >= 502 && res.status <= 504) {
      throw new ApiRequestError(res.status, "NETWORK", "Cannot reach the server. Is it running?");
    }
    throw new ApiRequestError(res.status, err?.code ?? "HTTP", err?.message ?? `Request failed (${res.status})`, err?.details);
  }
  return data as T;
}

export const api = {
  listCases: () => request<CaseSummary[]>("GET", "/cases"),
  getCase: (id: string) => request<CaseDetail>("GET", `/cases/${encodeURIComponent(id)}`),
  createCase: (body: CreateCaseRequest) => request<OnboardingCase>("POST", "/cases", body),
  startRun: (caseId: string, mode: AutonomyMode) =>
    request<WorkflowRun>("POST", `/cases/${encodeURIComponent(caseId)}/run`, { mode }),
  getRun: (id: string) => request<RunDetail>("GET", `/runs/${encodeURIComponent(id)}`),
  decide: (runId: string, body: DecisionRequest) =>
    request<RunDetail>("POST", `/runs/${encodeURIComponent(runId)}/decision`, body),
};

/** Human-readable message, including field-level validation details. */
export function describeError(err: unknown): string {
  if (err instanceof ApiRequestError) {
    if (err.code === "VALIDATION" && Array.isArray(err.details)) {
      return err.details.map((d: { path: string; message: string }) => (d.path ? `${d.path}: ${d.message}` : d.message)).join("; ");
    }
    return err.message;
  }
  return err instanceof Error ? err.message : String(err);
}
