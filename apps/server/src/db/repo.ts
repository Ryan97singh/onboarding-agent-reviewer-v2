import { randomUUID } from "node:crypto";
import {
  AuditEvent,
  canTransition,
  FinalDecision,
  OnboardingCase,
  Recommendation,
  WorkflowRun,
  type AgentFinding,
  type AgentName,
  type AuditEventType,
  type AutonomyMode,
  type FindingIssue,
  type RunState,
} from "@ocr/shared";
import { tx, type Db } from "./db";

export interface Clock {
  now(): string;
}
export const systemClock: Clock = { now: () => new Date().toISOString() };

const newId = (prefix: string) => `${prefix}_${randomUUID()}`;

export class InvalidTransitionError extends Error {
  constructor(
    readonly runId: string,
    readonly from: RunState | "MISSING",
    readonly to: RunState,
  ) {
    super(`Invalid run transition ${from} -> ${to} for ${runId}`);
  }
}

type Row = Record<string, unknown>;

export interface StoredFinding extends AgentFinding<unknown> {
  id: string;
  attempt: number;
}

/**
 * Typed data access. Every row read back is re-validated with Zod so a bad
 * row fails loudly here instead of deep in an agent or the UI.
 */
export class Repo {
  constructor(
    readonly db: Db,
    private readonly clock: Clock = systemClock,
  ) {}

  // ---------- cases ----------

  upsertCase(input: OnboardingCase): OnboardingCase {
    const c = OnboardingCase.parse(input);
    const now = this.clock.now();
    this.db
      .prepare(
        `INSERT INTO cases (id, reference, applicant_name, submitted_at, data_json, created_at, updated_at)
         VALUES (:id, :reference, :name, :submittedAt, :data, :now, :now)
         ON CONFLICT(id) DO UPDATE SET
           reference = excluded.reference, applicant_name = excluded.applicant_name,
           submitted_at = excluded.submitted_at, data_json = excluded.data_json,
           updated_at = excluded.updated_at`,
      )
      .run({ id: c.id, reference: c.reference, name: c.applicant.fullName, submittedAt: c.submittedAt, data: JSON.stringify(c), now });
    return c;
  }

  getCase(id: string): OnboardingCase | null {
    const row = this.db.prepare(`SELECT data_json FROM cases WHERE id = ?`).get(id) as Row | undefined;
    return row ? OnboardingCase.parse(JSON.parse(row.data_json as string)) : null;
  }

  listCases(): OnboardingCase[] {
    const rows = this.db.prepare(`SELECT data_json FROM cases ORDER BY reference`).all() as Row[];
    return rows.map((r) => OnboardingCase.parse(JSON.parse(r.data_json as string)));
  }

  // ---------- workflow runs ----------

  createRun(caseId: string, autonomyMode: AutonomyMode): WorkflowRun {
    const id = newId("run");
    const now = this.clock.now();
    this.db
      .prepare(
        `INSERT INTO workflow_runs (id, case_id, state, autonomy_mode, created_at, updated_at)
         VALUES (?, ?, 'CREATED', ?, ?, ?)`,
      )
      .run(id, caseId, autonomyMode, now, now);
    return this.getRun(id)!;
  }

  getRun(id: string): WorkflowRun | null {
    const row = this.db.prepare(`SELECT * FROM workflow_runs WHERE id = ?`).get(id) as Row | undefined;
    return row ? this.hydrateRun(row) : null;
  }

  listRuns(filter: { caseId?: string; state?: RunState } = {}): WorkflowRun[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM workflow_runs
         WHERE (:caseId IS NULL OR case_id = :caseId) AND (:state IS NULL OR state = :state)
         ORDER BY created_at DESC, rowid DESC`,
      )
      .all({ caseId: filter.caseId ?? null, state: filter.state ?? null }) as Row[];
    return rows.map((r) => this.hydrateRun(r));
  }

  /**
   * Move a run to a new state. Enforces the state machine and uses a
   * compare-and-set on the current state so concurrent writers can't both win.
   */
  transitionRun(id: string, to: RunState, opts: { error?: string } = {}): WorkflowRun {
    const current = this.db.prepare(`SELECT state FROM workflow_runs WHERE id = ?`).get(id) as Row | undefined;
    const from = (current?.state as RunState | undefined) ?? "MISSING";
    if (from === "MISSING" || !canTransition(from, to)) throw new InvalidTransitionError(id, from, to);

    const now = this.clock.now();
    const terminal = to === "COMPLETED" || to === "FAILED";
    const res = this.db
      .prepare(
        `UPDATE workflow_runs
         SET state = :to, updated_at = :now,
             completed_at = CASE WHEN :terminal THEN :now ELSE completed_at END,
             error = COALESCE(:error, error)
         WHERE id = :id AND state = :from`,
      )
      .run({ id, from, to, now, terminal: terminal ? 1 : 0, error: opts.error ?? null });
    if (res.changes !== 1) throw new InvalidTransitionError(id, from, to);
    return this.getRun(id)!;
  }

  private hydrateRun(row: Row): WorkflowRun {
    const runId = row.id as string;
    return WorkflowRun.parse({
      id: runId,
      caseId: row.case_id,
      state: row.state,
      autonomyMode: row.autonomy_mode,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      completedAt: row.completed_at ?? null,
      error: row.error ?? null,
      recommendation: this.getRecommendation(runId),
      finalDecision: this.getDecision(runId),
    });
  }

  // ---------- agent findings ----------

  /** Caller (Supervisor) validates the finding against the agent's schema first. */
  saveFinding(finding: AgentFinding<unknown>, attempt: number): StoredFinding {
    const id = newId("fnd");
    this.db
      .prepare(
        `INSERT INTO agent_findings
           (id, run_id, case_id, agent, status, confidence, summary, issues_json, output_json, attempt, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id, finding.runId, finding.caseId, finding.agent, finding.status, finding.confidence,
        finding.summary, JSON.stringify(finding.issues), JSON.stringify(finding.output), attempt, finding.createdAt,
      );
    return { ...finding, id, attempt };
  }

  listFindings(runId: string): StoredFinding[] {
    const rows = this.db
      .prepare(`SELECT * FROM agent_findings WHERE run_id = ? ORDER BY created_at, rowid`)
      .all(runId) as Row[];
    return rows.map((r) => ({
      id: r.id as string,
      agent: r.agent as AgentName,
      runId: r.run_id as string,
      caseId: r.case_id as string,
      status: r.status as "PASS" | "FLAG",
      confidence: r.confidence as number,
      summary: r.summary as string,
      issues: JSON.parse(r.issues_json as string) as FindingIssue[],
      output: JSON.parse(r.output_json as string) as unknown,
      attempt: Number(r.attempt),
      createdAt: r.created_at as string,
    }));
  }

  // ---------- recommendations ----------

  saveRecommendation(runId: string, input: Recommendation): Recommendation {
    const rec = Recommendation.parse(input);
    this.db
      .prepare(
        `INSERT INTO recommendations (id, run_id, decision, confidence, rationale, reasons_json, requires_human_review, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(newId("rec"), runId, rec.decision, rec.confidence, rec.rationale, JSON.stringify(rec.reasons), rec.requiresHumanReview ? 1 : 0, this.clock.now());
    return rec;
  }

  getRecommendation(runId: string): Recommendation | null {
    const r = this.db.prepare(`SELECT * FROM recommendations WHERE run_id = ?`).get(runId) as Row | undefined;
    if (!r) return null;
    return Recommendation.parse({
      decision: r.decision,
      confidence: r.confidence,
      rationale: r.rationale,
      reasons: JSON.parse(r.reasons_json as string),
      requiresHumanReview: r.requires_human_review === 1,
    });
  }

  // ---------- decisions (ActionExecutor only) ----------

  /** Only ActionExecutor should call this. UNIQUE(run_id) blocks a second decision. */
  saveDecision(runId: string, input: FinalDecision): FinalDecision {
    const d = FinalDecision.parse(input);
    this.db
      .prepare(
        `INSERT INTO decisions (id, run_id, decision, decided_by, actor, note, decided_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(newId("dec"), runId, d.decision, d.decidedBy, d.actor, d.note ?? null, d.decidedAt);
    return d;
  }

  getDecision(runId: string): FinalDecision | null {
    const r = this.db.prepare(`SELECT * FROM decisions WHERE run_id = ?`).get(runId) as Row | undefined;
    if (!r) return null;
    return FinalDecision.parse({
      decision: r.decision,
      decidedBy: r.decided_by,
      actor: r.actor,
      note: r.note ?? undefined,
      decidedAt: r.decided_at,
    });
  }

  // ---------- audit ----------

  appendAudit(e: {
    runId: string;
    caseId: string;
    type: AuditEventType;
    actor: string;
    payload?: Record<string, unknown>;
  }): AuditEvent {
    const event = AuditEvent.parse({
      id: newId("aud"),
      runId: e.runId,
      caseId: e.caseId,
      type: e.type,
      actor: e.actor,
      payload: e.payload ?? {},
      createdAt: this.clock.now(),
    });
    this.db
      .prepare(
        `INSERT INTO audit_events (id, run_id, case_id, type, actor, payload_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(event.id, event.runId, event.caseId, event.type, event.actor, JSON.stringify(event.payload), event.createdAt);
    return event;
  }

  listAudit(runId: string): AuditEvent[] {
    const rows = this.db.prepare(`SELECT * FROM audit_events WHERE run_id = ? ORDER BY seq`).all(runId) as Row[];
    return rows.map((r) =>
      AuditEvent.parse({
        id: r.id,
        runId: r.run_id,
        caseId: r.case_id,
        type: r.type,
        actor: r.actor,
        payload: JSON.parse(r.payload_json as string),
        createdAt: r.created_at,
      }),
    );
  }

  /** Run several writes atomically. */
  transaction<T>(fn: () => T): T {
    return tx(this.db, fn);
  }
}
