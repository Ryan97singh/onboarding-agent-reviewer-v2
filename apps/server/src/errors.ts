import type { ErrorRequestHandler } from "express";
import { ZodError } from "zod";
import type { ApiError } from "@ocr/shared";
import { InvalidTransitionError } from "./db/repo";
import { ActionError } from "./actions/ActionExecutor";

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}
export const notFound = (what: string) => new HttpError(404, "NOT_FOUND", `${what} not found`);

const ACTION_STATUS = { NOT_FOUND: 404, CONFLICT: 409, POLICY_DENIED: 422, INVALID: 400 } as const;

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  let status = 500;
  let body: ApiError = { error: { code: "INTERNAL", message: "Internal server error" } };

  if (err instanceof HttpError) {
    status = err.status;
    body = { error: { code: err.code, message: err.message, details: err.details } };
  } else if (err instanceof ZodError) {
    status = 400;
    body = {
      error: {
        code: "VALIDATION",
        message: "Request failed validation",
        details: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      },
    };
  } else if (err instanceof ActionError) {
    status = ACTION_STATUS[err.code];
    body = { error: { code: err.code, message: err.message } };
  } else if (err instanceof InvalidTransitionError) {
    status = 409;
    body = { error: { code: "CONFLICT", message: err.message } };
  } else if (err?.type === "entity.parse.failed") {
    status = 400;
    body = { error: { code: "BAD_JSON", message: "Body is not valid JSON" } };
  } else {
    console.error("[server] unhandled error", err);
  }
  res.status(status).json(body);
};
