import { useState } from "react";
import { SEED_CASES, type OnboardingCase, type SeedScenario } from "@ocr/shared";
import { api, describeError } from "../lib/api";

const LABELS: Record<SeedScenario, string> = {
  clean: "Clean applicant",
  missing_poa: "Missing proof of address",
  name_mismatch: "Name mismatch",
  sanctions_hit: "Sanctions hit",
  flaky: "Flaky (transient agent failure)",
};

/** Clone a synthetic seed scenario as a brand-new case (server assigns id and reference). */
export function NewFromSample({ onCreated }: { onCreated(c: OnboardingCase): void }) {
  const [scenario, setScenario] = useState<SeedScenario>("clean");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create() {
    setBusy(true);
    setError(null);
    try {
      const { id: _id, reference: _ref, ...sample } = SEED_CASES[scenario];
      onCreated(await api.createCase(sample));
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="new-sample">
      <label htmlFor="sample" className="label">New case from sample</label>
      <div className="row">
        <select id="sample" value={scenario} onChange={(e) => setScenario(e.target.value as SeedScenario)} disabled={busy}>
          {(Object.keys(LABELS) as SeedScenario[]).map((k) => (
            <option key={k} value={k}>{LABELS[k]}</option>
          ))}
        </select>
        <button className="btn" onClick={create} disabled={busy}>{busy ? "Creating…" : "Create"}</button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
