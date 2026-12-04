import type { AutonomyMode } from "@ocr/shared";

const MODES: { value: AutonomyMode; label: string; hint: string }[] = [
  { value: "HUMAN_APPROVAL", label: "Human approval", hint: "Every recommendation waits for a reviewer." },
  { value: "EXCEPTION_ONLY", label: "Exception only", hint: "Confident approvals and info requests execute automatically; the rest come to a reviewer." },
];

interface Props {
  mode: AutonomyMode;
  onModeChange(m: AutonomyMode): void;
  onRun(): void;
  busy: boolean;
  error: string | null;
}

export function RunControls({ mode, onModeChange, onRun, busy, error }: Props) {
  return (
    <div className="run-controls">
      <div role="radiogroup" aria-label="Autonomy mode" className="segmented">
        {MODES.map((m) => (
          <button
            key={m.value}
            role="radio"
            aria-checked={mode === m.value}
            className={mode === m.value ? "active" : ""}
            onClick={() => onModeChange(m.value)}
            disabled={busy}
          >
            {m.label}
          </button>
        ))}
      </div>
      <button className="btn btn-primary" onClick={onRun} disabled={busy}>
        {busy ? "Running…" : "Run review"}
      </button>
      <p className="hint">{MODES.find((m) => m.value === mode)!.hint}</p>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
