-- Onboarding Case Reviewer schema (SQLite via node:sqlite).
-- Idempotent: safe to run on every startup.
-- JSON columns hold Zod-validated documents; scalar columns exist for querying.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS cases (
  id              TEXT PRIMARY KEY,
  reference       TEXT NOT NULL UNIQUE,
  applicant_name  TEXT NOT NULL,
  submitted_at    TEXT NOT NULL,
  data_json       TEXT NOT NULL,           -- full OnboardingCase
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS workflow_runs (
  id              TEXT PRIMARY KEY,
  case_id         TEXT NOT NULL REFERENCES cases(id),
  state           TEXT NOT NULL CHECK (state IN ('CREATED','RUNNING','AWAITING_HUMAN','COMPLETED','FAILED')),
  autonomy_mode   TEXT NOT NULL CHECK (autonomy_mode IN ('HUMAN_APPROVAL','EXCEPTION_ONLY')),
  error           TEXT,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  completed_at    TEXT
);
CREATE INDEX IF NOT EXISTS idx_runs_case ON workflow_runs(case_id, created_at);
CREATE INDEX IF NOT EXISTS idx_runs_state ON workflow_runs(state);

-- One finding per agent per run: the validated result of the successful attempt,
-- or an ERROR finding if every attempt failed. Individual attempts live in audit_events.
CREATE TABLE IF NOT EXISTS agent_findings (
  id              TEXT PRIMARY KEY,
  run_id          TEXT NOT NULL REFERENCES workflow_runs(id),
  case_id         TEXT NOT NULL REFERENCES cases(id),
  agent           TEXT NOT NULL CHECK (agent IN ('DocumentCompleteness','IdentityConsistency','RiskIndicator','Recommendation')),
  status          TEXT NOT NULL CHECK (status IN ('PASS','FLAG','ERROR')),
  confidence      REAL NOT NULL CHECK (confidence BETWEEN 0 AND 1),
  summary         TEXT NOT NULL,
  issues_json     TEXT NOT NULL,
  output_json     TEXT NOT NULL,
  attempt         INTEGER NOT NULL CHECK (attempt >= 0),
  created_at      TEXT NOT NULL,
  UNIQUE (run_id, agent)
);

-- The Recommendation agent's advice. Never a decision.
CREATE TABLE IF NOT EXISTS recommendations (
  id                     TEXT PRIMARY KEY,
  run_id                 TEXT NOT NULL UNIQUE REFERENCES workflow_runs(id),
  decision               TEXT NOT NULL CHECK (decision IN ('APPROVE','REJECT','REQUEST_INFO','REFER')),
  confidence             REAL NOT NULL CHECK (confidence BETWEEN 0 AND 1),
  rationale              TEXT NOT NULL,
  reasons_json           TEXT NOT NULL,
  requires_human_review  INTEGER NOT NULL CHECK (requires_human_review IN (0,1)),
  created_at             TEXT NOT NULL
);

-- Final decisions. Written only by ActionExecutor; at most one per run.
CREATE TABLE IF NOT EXISTS decisions (
  id              TEXT PRIMARY KEY,
  run_id          TEXT NOT NULL UNIQUE REFERENCES workflow_runs(id),
  decision        TEXT NOT NULL CHECK (decision IN ('APPROVE','REJECT','REQUEST_INFO','REFER')),
  decided_by      TEXT NOT NULL CHECK (decided_by IN ('SYSTEM','HUMAN')),
  actor           TEXT NOT NULL,
  note            TEXT,
  decided_at      TEXT NOT NULL
);

-- Append-only audit trail. seq gives a total order within the database.
CREATE TABLE IF NOT EXISTS audit_events (
  seq             INTEGER PRIMARY KEY AUTOINCREMENT,
  id              TEXT NOT NULL UNIQUE,
  run_id          TEXT NOT NULL REFERENCES workflow_runs(id),
  case_id         TEXT NOT NULL REFERENCES cases(id),
  type            TEXT NOT NULL,
  actor           TEXT NOT NULL,
  payload_json    TEXT NOT NULL,
  created_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_run ON audit_events(run_id, seq);

CREATE TRIGGER IF NOT EXISTS audit_events_no_update
BEFORE UPDATE ON audit_events
BEGIN SELECT RAISE(ABORT, 'audit_events is append-only'); END;

CREATE TRIGGER IF NOT EXISTS audit_events_no_delete
BEFORE DELETE ON audit_events
BEGIN SELECT RAISE(ABORT, 'audit_events is append-only'); END;
