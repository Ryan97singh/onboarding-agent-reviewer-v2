import { useCallback, useEffect, useState } from "react";
import type { AutonomyMode, CaseDetail, CaseSummary, RunDetail } from "@ocr/shared";
import { api, describeError } from "./lib/api";
import { useRoute } from "./lib/route";
import { time } from "./lib/format";
import { CaseList } from "./components/CaseList";
import { NewFromSample } from "./components/NewFromSample";
import { RunControls } from "./components/RunControls";
import { CaseCard } from "./components/CaseCard";
import { Trace } from "./components/Trace";
import { Findings } from "./components/Findings";
import { RecommendationCard } from "./components/RecommendationCard";
import { DecisionPanel, FinalDecisionCard } from "./components/DecisionPanel";
import { StateBadge } from "./components/Badge";

const MODE_KEY = "ocr.mode";
const POLL_MS = 400;
const isActive = (s: string) => s === "CREATED" || s === "RUNNING";

export function App() {
  const [route, navigate] = useRoute();
  const [cases, setCases] = useState<CaseSummary[] | null>(null);
  const [caseDetail, setCaseDetail] = useState<CaseDetail | null>(null);
  const [run, setRun] = useState<RunDetail | null>(null);
  const [mode, setMode] = useState<AutonomyMode>(() => (localStorage.getItem(MODE_KEY) as AutonomyMode) || "HUMAN_APPROVAL");
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [casesError, setCasesError] = useState<string | null>(null);
  const [runError, setRunError] = useState<string | null>(null);

  const loadCases = useCallback(() => {
    api.listCases().then(
      (c) => {
        setCases(c);
        setCasesError(null);
      },
      (e) => setCasesError(describeError(e)),
    );
  }, []);
  useEffect(loadCases, [loadCases]);

  // Selected case and its run history.
  const loadCase = useCallback(async (caseId: string) => {
    try {
      setCaseDetail(await api.getCase(caseId));
      setError(null);
    } catch (e) {
      setCaseDetail(null);
      setError(describeError(e));
    }
  }, []);
  useEffect(() => {
    if (!route.caseId) {
      setCaseDetail(null);
      return;
    }
    void loadCase(route.caseId);
  }, [route.caseId, loadCase]);

  // The run shown: the one in the URL, else the case's latest (without rewriting
  // the URL, so the back button never bounces between the two).
  const selected = caseDetail?.case.id === route.caseId ? caseDetail : null;
  const activeRunId = route.runId ?? selected?.runs[0]?.id ?? null;

  // Selected run, polled while it is in progress.
  useEffect(() => {
    setRun(null);
    setRunError(null);
    if (!activeRunId) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const d = await api.getRun(activeRunId);
        if (cancelled) return;
        setRun(d);
        if (isActive(d.run.state)) timer = setTimeout(tick, POLL_MS);
        else {
          loadCases();
          if (route.caseId) void loadCase(route.caseId);
        }
      } catch (e) {
        if (!cancelled) setRunError(describeError(e));
      }
    };
    void tick();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [activeRunId, route.caseId, loadCases, loadCase]);

  function changeMode(m: AutonomyMode) {
    setMode(m);
    localStorage.setItem(MODE_KEY, m);
  }

  async function startRun() {
    if (!route.caseId) return;
    setStarting(true);
    setRunError(null);
    try {
      const r = await api.startRun(route.caseId, mode);
      // Replace: the new run is the case's latest view, not a separate history step.
      navigate({ caseId: route.caseId, runId: r.id }, { replace: true });
      loadCases();
    } catch (e) {
      setRunError(describeError(e));
    } finally {
      setStarting(false);
    }
  }

  const running = starting || (run ? isActive(run.run.state) : false);
  const settled = run ? !isActive(run.run.state) : false;
  const degraded = run ? run.audit.some((e) => e.type === "DEGRADED_TO_REFER") : false;

  return (
    <div className="app">
      <header className="topbar">
        <h1>Onboarding Case Reviewer</h1>
        <span className="badge tone-muted">Synthetic data only</span>
      </header>

      <div className="layout">
        <aside className="sidebar">
          <NewFromSample
            onCreated={(c) => {
              loadCases();
              navigate({ caseId: c.id, runId: null });
            }}
          />
          <h2 className="sidebar-title">Cases</h2>
          <CaseList cases={cases} error={casesError} onRetry={() => { loadCases(); if (route.caseId) void loadCase(route.caseId); }} selectedId={route.caseId} onSelect={(id) => navigate({ caseId: id, runId: null })} />
        </aside>

        <main className="main">
          {error && <p className="error banner" role="alert">{error}</p>}

          {!route.caseId && (
            <div className="empty">
              <h2>Select a case</h2>
              <p className="muted">Pick a case on the left, or create one from a sample, then run the multi-agent review.</p>
            </div>
          )}

          {selected && (
            <>
              <div className="case-header">
                <div>
                  <h2>{selected.case.applicant.fullName}</h2>
                  <span className="mono muted">{selected.case.reference} · {selected.case.id}</span>
                </div>
              </div>

              <div className="grid-2">
                <CaseCard c={selected.case} />
                <section className="card">
                  <h3>Review</h3>
                  <RunControls mode={mode} onModeChange={changeMode} onRun={startRun} busy={running} error={runError} />
                  {selected.runs.length > 0 && (
                    <>
                      <label className="label" htmlFor="run-picker">Run history</label>
                      <select
                        id="run-picker"
                        value={activeRunId ?? ""}
                        onChange={(e) => navigate({ caseId: selected.case.id, runId: e.target.value })}
                      >
                        {selected.runs.map((r, i) => (
                          <option key={r.id} value={r.id}>
                            Run {selected.runs.length - i} · {r.autonomyMode === "HUMAN_APPROVAL" ? "Human approval" : "Exception only"} · {r.state.replace("_", " ").toLowerCase()} · {time(r.createdAt)}
                          </option>
                        ))}
                      </select>
                    </>
                  )}
                </section>
              </div>

              {activeRunId && !run && !runError && <p className="muted">Loading run…</p>}

              {run && run.run.caseId === selected.case.id && (
                <>
                  <div className="run-bar">
                    <StateBadge state={run.run.state} />
                    <span>{run.run.autonomyMode === "HUMAN_APPROVAL" ? "Human approval" : "Exception only"}</span>
                    <span className="muted mono small">{run.run.id}</span>
                    <span className="muted small">started {time(run.run.createdAt)}</span>
                    {run.run.error && <span className="error small">{run.run.error}</span>}
                  </div>

                  <div className="grid-2">
                    {run.run.recommendation ? (
                      <RecommendationCard rec={run.run.recommendation} degraded={degraded} policy={run.policy} />
                    ) : (
                      <section className="card">
                        <h3>Recommendation</h3>
                        <p className="muted">{run.run.state === "FAILED" ? "The run failed before a recommendation was made." : "Agents are working…"}</p>
                      </section>
                    )}
                    {run.run.finalDecision ? (
                      <FinalDecisionCard d={run.run.finalDecision} recommended={run.run.recommendation?.decision} />
                    ) : run.run.state === "AWAITING_HUMAN" ? (
                      <DecisionPanel key={run.run.id} detail={run} onDecided={(d) => { setRun(d); loadCases(); void loadCase(selected.case.id); }} />
                    ) : (
                      <section className="card">
                        <h3>Decision</h3>
                        <p className="muted">
                          {run.run.state === "FAILED" ? "No decision: the run failed. Start a new run." : "Available once the recommendation is ready."}
                        </p>
                      </section>
                    )}
                  </div>

                  <Findings findings={run.findings} settled={settled} />
                  <Trace audit={run.audit} settled={settled} />
                </>
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
