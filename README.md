# Onboarding Case Reviewer

A multi-agent reviewer for customer-onboarding (KYC) cases. Three analysis agents check a case in parallel, a fourth recommends an outcome, and a supervisor coordinates them through an explicit state machine with timeouts, retries, a global budget and a full audit trail. **Agents only recommend.** An autonomy policy decides whether a recommendation may execute on its own, and a single `ActionExecutor` is the only component that ever writes a final decision.

> **Synthetic data only.** Every person, address, document and watchlist entry is invented. The schema rejects any case not marked `synthetic: true`. No real LLM is called; a deterministic `MockLlm` stands in.

---

## Setup

Requirements: **Node ≥ 22.5** (for the built-in `node:sqlite`; developed on Node 25) and **pnpm 10**.

```sh
pnpm install
cp .env.example .env              # optional; every value has a default
pnpm dev                          # API on :4000, web on :5199 (proxies /api)
```

Open <http://localhost:5199>. On first start the server creates `apps/server/data/ocr.db` and seeds the five synthetic cases.

| Command | What it does |
|---|---|
| `pnpm dev` | API (tsx watch) + web (Vite) together |
| `pnpm test` | Vitest: shared schemas + server (94 tests) |
| `pnpm typecheck` | `tsc` across all packages |
| `pnpm build` | Production build of the web app |
| `pnpm --filter @ocr/server seed` | Upsert the 5 seed cases (idempotent) |
| `pnpm --filter @ocr/server seed --reset` | Delete the DB file, then seed |

Try it: pick **Sofia Lindqvist** (the flaky case), choose *Human approval*, click **Run review**, watch the trace show a failed attempt and a retry, then approve. Switch to *Exception only* and run **Amelia Hartwell**: it completes with no human. Run **Viktor Ostrander** and try to override to Approve: the policy refuses.

### Seed cases

| Case | Planted condition | Recommendation | Exception-only outcome |
|---|---|---|---|
| ONB-1001 Amelia Hartwell | Clean | APPROVE | Auto-completed |
| ONB-1002 Daniel Okafor-Reyes | No proof of address | REQUEST_INFO | Auto-completed (documents requested) |
| ONB-1003 Jordan Ellis | Passport says "Jordan Ellison" | REFER | Awaits human |
| ONB-1004 Viktor Ostrander | Exact match on fictional sanctions list | REJECT | Awaits human (approval blocked) |
| ONB-1005 Sofia Lindqvist | Clean, but RiskIndicator fails once | APPROVE (after retry) | Auto-completed |

---

## Architecture

```
┌──────────────────────── apps/web (Vite + React) ────────────────────────┐
│ case list · new-from-sample · mode toggle · Run · trace · findings ·    │
│ recommendation · Approve / Override          (polls GET /runs/:id)      │
└───────────────────────────────┬─────────────────────────────────────────┘
                                │ REST /api  (Zod-validated requests)
┌───────────────────────────────▼──── apps/server (Express 5) ────────────┐
│  POST /cases/:id/run ──► Supervisor ── state machine ─────────────────┐ │
│                           │  CREATED → RUNNING → AWAITING_HUMAN        │ │
│                           │                    ↘ COMPLETED | FAILED    │ │
│     ┌─────────────────────┼──────────────────────┐                     │ │
│     ▼ parallel            ▼                      ▼                     │ │
│  DocumentCompleteness  IdentityConsistency  RiskIndicator              │ │
│     └──────────── findings (Zod-validated) ──────┘                     │ │
│                           ▼                                            │ │
│                    Recommendation agent ──► recommendation only        │ │
│                           ▼                                            │ │
│                  Autonomy policy (pure fn) ── AWAIT_HUMAN ──► reviewer │ │
│                           │ AUTO_EXECUTE                       │       │ │
│                           ▼                                    ▼       │ │
│                  ActionExecutor  ◄── POST /runs/:id/decision ──┘       │ │
│                  (re-checks policy; sole writer of decisions)          │ │
│                                                                        │ │
│  every agent ──► LlmClient interface ──► MockLlm (deterministic)       │ │
│  every step  ──► audit_events (append-only, enforced by triggers)      │ │
└──────────────────────────────┬─────────────────────────────────────────┘
                               ▼
        SQLite (node:sqlite): cases · workflow_runs · agent_findings ·
                 recommendations · decisions · audit_events

packages/shared: TS types + Zod schemas used by both server and web
```

```
packages/shared/src     case, agentFinding, recommendation, workflow, audit, policy, api,
                        fixtures/ (seed cases, synthetic watchlist)
apps/server/src
  agents/               Agent interface, 4 agents, deterministic tools, prompts
  llm/                  LlmClient interface, MockLlm, LlmError types
  supervisor/           Supervisor (orchestration), error classification
  policy/               autonomy policy + human-decision guardrail (pure functions)
  actions/              ActionExecutor
  workflow/             createWorkflow (production wiring), policyRouter, transitions
  db/                   schema.sql, db (open/tx), repo (typed, Zod on read), seed
  app.ts, errors.ts     routes and HTTP error mapping
apps/web/src            App, components/, lib/ (api client, hash router, trace folding)
```

### REST API

| Method & path | Purpose |
|---|---|
| `GET /api/cases` | Cases with their latest run and run count |
| `POST /api/cases` | Create a synthetic case (`id`/`reference` generated if omitted) |
| `GET /api/cases/:id` | Case and all its runs |
| `POST /api/cases/:id/run` `{mode}` | Start a run. `202` + background execution; `?wait=true` returns the finished run |
| `GET /api/runs/:id` | Run, case, findings, audit trail, policy evaluation |
| `POST /api/runs/:id/decision` | `{action:"approve", reviewer, note?}` or `{action:"override", reviewer, decision, reason}` |

Errors are `{error:{code,message,details}}`: `400` validation, `404`, `409` wrong state / already decided, `422` refused by policy.

---

## Agent responsibilities

Every agent implements `{ name, goal, inputSchema, outputSchema, run(input, ctx) }`. Agents gather **facts with deterministic code** and ask the LLM only for **judgment** (status, confidence, summary, issues). Fixed fields (agent, run, case, computed output) are written *after* the model's JSON, so a model cannot change identity or invent facts. Agents never touch the database and never decide.

| Agent | Goal | Deterministic evidence | Output |
|---|---|---|---|
| **DocumentCompleteness** | Every required document present and current | Identity document (passport or national ID) and proof of address present; ID not expired; proof of address ≤ 90 days old at submission | `required`, `missing`, `expiredDocumentIds` |
| **IdentityConsistency** | Name, DOB and address agree across application and documents | Normalised name comparison (diacritics, case, punctuation) with Levenshtein similarity; DOB equality; address line + postcode | `nameConsistent`, `dobConsistent`, `addressConsistent`, `mismatches` |
| **RiskIndicator** | Screen against watchlists, score risk | Fuzzy match (≥ 0.85) against names and aliases on a fictional sanctions/PEP list, DOB corroboration, risk score 0–100 | `riskScore`, `riskLevel`, `watchlistHits` |
| **Recommendation** | Combine the three findings into one outcome | Runs only when all three findings are valid | `decision` (APPROVE / REJECT / REQUEST_INFO / REFER), `confidence`, `rationale`, `reasons`, `requiresHumanReview` |

## Orchestration

The `Supervisor` owns one run end to end:

1. **State machine.** `CREATED → RUNNING → AWAITING_HUMAN | COMPLETED | FAILED`. Legal transitions live in `packages/shared` and are enforced in the repo with a compare-and-set `UPDATE … WHERE state = :from`, so a run cannot be executed twice or moved backwards.
2. **Parallel fan-out.** The three analysis agents run concurrently; the Recommendation agent runs after all three.
3. **Per-attempt timeout.** Default 5 s, overridable per agent. The attempt's `AbortSignal` is aborted and late results are discarded.
4. **Retries with backoff.** Up to 2 retries (3 attempts), 200 ms then 400 ms (exponential, capped). Timeouts, invalid output and transient LLM errors are retried; permanent LLM errors and invalid input fail fast.
5. **Schema validation.** Agent input is parsed with `inputSchema`; output must pass `outputSchema` and name the right agent, run and case, or the attempt counts as `AGENT_OUTPUT_INVALID`.
6. **Global budget.** One budget per run shared by all agents (default 12 attempts, 30 s wall clock). It caps each attempt's timeout and blocks retries that cannot fit.
7. **Error → REFER degradation.** If an agent fails for good, the Supervisor stores an `ERROR` finding (confidence 0, `AGENT_FAILED` issue), skips the Recommendation agent and produces a `REFER` recommendation with the reasons. The run goes to a human; it does not fail. Only infrastructure errors (DB, routing, bugs) move a run to `FAILED`.
8. **Routing.** The autonomy policy evaluates the recommendation: `AUTO_EXECUTE` hands it to the `ActionExecutor`, otherwise the run moves to `AWAITING_HUMAN`.
9. **Audit.** Every step is an append-only `audit_events` row: run created, state changes, each agent attempt (started / succeeded / timeout / error / output invalid), retries with backoff, failures, budget exhaustion, degradation, recommendation, policy evaluation, human decision, executed action.

### Autonomy modes

| | HUMAN_APPROVAL | EXCEPTION_ONLY |
|---|---|---|
| Auto-executes | Nothing | APPROVE (confidence ≥ 0.9, every finding PASS) and REQUEST_INFO (≥ 0.85) |
| Always to a human | Everything | REJECT, REFER, degraded runs, any CRITICAL issue, `requiresHumanReview` |

The `ActionExecutor` re-evaluates the policy from stored data before auto-executing, so a buggy router cannot force an action. Human decisions are **approve** (accept the recommendation) or **override** (a different decision plus a reason of at least 10 characters). Approving while a CRITICAL issue (a sanctions hit) is on file is refused for everyone. Each decision maps to a simulated action (`ONBOARD_CUSTOMER`, `DECLINE_APPLICATION`, `REQUEST_DOCUMENTS`, `REFER_TO_COMPLIANCE`) recorded in the audit trail.

---

## Assumptions

- Required documents: one identity document (passport **or** national ID) and a proof of address no older than 90 days.
- "Today" is the case's `submittedAt`, so reviews are deterministic and re-runnable.
- REQUEST_INFO is low-risk and reversible, so it may auto-execute; REJECT is an adverse action and never does.
- A sanctions match needs a process outside this tool, so it can be rejected or referred here but never approved.
- One reviewer decides a run; reviewer identity is self-declared (no authentication).
- Runs execute in the API process. A restart cannot resume them, so on boot any `CREATED`/`RUNNING` run is marked `FAILED` with an audit entry.

## What's done

- pnpm monorepo: shared Zod schemas and types, Express 5 API, Vite React UI.
- SQLite schema with CHECK constraints mirroring the enums, one finding per agent per run, one decision per run, and append-only audit enforced by triggers. The repo re-validates rows with Zod on read.
- Four agents behind an `LlmClient` interface with a deterministic `MockLlm`; the flaky seed fails its first attempt via a test-only simulation hook.
- Supervisor with state machine, parallel fan-out, timeouts, retries with backoff, output validation, global budget, ERROR findings and REFER degradation, full audit.
- Autonomy policy (two modes), policy-checked `ActionExecutor` as sole decision writer (a test scans the source to keep it that way), human approve/override with guardrails.
- REST API with JSON errors; reviewer UI with case list, new-from-sample, mode toggle, live trace, findings, recommendation, decision panel. Linkable URLs, responsive down to phone width.
- 94 Vitest tests, including end-to-end scenarios (sanctions → REJECT; always-throwing agent → ERROR finding, REFER, AWAITING_HUMAN; EXCEPTION_ONLY auto-completes the clean case; flaky case succeeds on retry) and HTTP tests for every route.

## Limitations

- **No real LLM.** `MockLlm` returns rule-based judgments. The prompts exist, but no provider adapter, token accounting or cost budget is implemented.
- **No authentication or authorisation.** Anyone who can reach the API can decide a case, and `reviewer` is a free-text field.
- **In-process execution.** No job queue: runs don't survive restarts (they are failed, not resumed), and there is no horizontal scaling.
- **Polling, not push.** The UI polls `GET /runs/:id` every 400 ms while a run is active.
- **Simplified checks.** Name matching is Levenshtein on normalised strings (no transliteration or nickname handling); the watchlist is three fictional entries; documents are structured data, not images (no OCR, no liveness or tamper checks).
- **SQLite and `node:sqlite`** (still flagged experimental in Node) suit a single instance only.
- **Untested in the browser:** degraded runs can't be triggered from the UI with `MockLlm`; they are covered by tests and were checked against a scratch database.

## Security

- Synthetic data only, enforced by the schema (`synthetic: true`). Do not load real personal data into this build.
- All request bodies are validated with Zod; JSON bodies are capped at 256 KB; errors never return stack traces.
- SQL uses prepared statements throughout.
- The audit trail cannot be updated or deleted (database triggers), and a decision cannot be written twice (unique constraint).
- Decisions go through one component (`ActionExecutor`) that re-checks policy; agents have no database access.
- LLM output is treated as untrusted: parsed as JSON, validated against a schema, and unable to override facts or identity fields.
- No secrets are needed or read. `.env` is git-ignored.
- **Missing before any real use:** authentication (OIDC/SSO), role-based authorisation (reviewer vs approver), four-eyes approval for overrides, CSRF protection and rate limiting, TLS, encryption at rest, retention and deletion policies, PII redaction in logs and prompts, and a data-processing review for any external LLM.

## Productionising

- **LLM:** implement `LlmClient` for a real provider with structured output (JSON schema), per-call token and cost accounting fed into the run budget, prompt and model versioning recorded in the audit trail, and a circuit breaker. Keep facts deterministic and the model on judgment only.
- **Execution:** move runs to a durable queue or workflow engine (e.g. Temporal, or a Postgres-backed queue) with idempotent, resumable steps; push updates via SSE or WebSocket instead of polling.
- **Data:** Postgres with migrations; object storage for document images; real document verification, sanctions/PEP screening and address providers behind the existing tool functions.
- **Operations:** structured logs and OpenTelemetry traces keyed by run ID; metrics for latency, retries, degradation rate, auto-execution rate and override rate; alerting on budget exhaustion and failure spikes.
- **Quality:** an evaluation set of labelled cases run in CI against each prompt/model change; contract tests on the agent output schemas; load tests on the API.
- **Delivery:** container images, CI for typecheck, test and build, environment-specific configuration and secrets management.

## Safe autonomy roadmap

Autonomy should be earned per decision type with evidence, and be reversible at any time.

1. **Shadow mode (today's HUMAN_APPROVAL).** Every case goes to a human; record agreement between recommendation and human decision (the override rate is already in the audit trail).
2. **Measure.** Per decision type and segment: precision against human decisions, calibration of confidence, degradation and retry rates. Set explicit acceptance thresholds.
3. **Narrow EXCEPTION_ONLY.** Enable auto-execution only for low-risk, reversible outcomes (APPROVE for clean low-risk cases, REQUEST_INFO), with conservative confidence thresholds. Adverse actions (REJECT) stay human.
4. **Guardrails.** Kill switch per decision type; rate caps on auto-executions; random sampling of auto-executed cases for human QA; drift monitors that fall back to HUMAN_APPROVAL automatically.
5. **Expand gradually.** Lower thresholds or add decision types only when the metrics hold over time; require four-eyes approval for policy changes, and version the policy in the audit trail.
6. **Never automate:** sanctions/PEP dispositions, adverse actions without human review, and any case where an agent failed.

## AI tools disclosure

This repository was built with **Claude Code** (Anthropic's coding agent, model Claude Opus 5.5) in a single session, step by step from the author's prompts. The author set the architecture and the requirements for each step: monorepo layout, the four agents, Supervisor state machine with timeout/retry/budget, Zod validation, audit events, `LlmClient` with `MockLlm`, the two autonomy modes, "agents only recommend; ActionExecutor alone decides", synthetic data, and the test scenarios. Claude Code wrote the code, tests, UI and this README, made one commit per step, and ran the verification: typecheck, the Vitest suite, deliberate-breakage checks on the scenario tests, `curl` runs against the API, and browser checks of the UI at desktop and mobile widths with Playwright. Design choices it made within those requirements are noted in the commit messages (e.g. ERROR findings, the sanctions-approval guardrail, deterministic evidence with LLM-only judgment). All code should be reviewed like any other contribution before production use.
