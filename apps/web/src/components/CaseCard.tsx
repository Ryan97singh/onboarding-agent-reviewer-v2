import type { OnboardingCase } from "@ocr/shared";
import { humanize } from "../lib/format";

export function CaseCard({ c }: { c: OnboardingCase }) {
  const a = c.applicant;
  return (
    <section className="card">
      <h3>Applicant & documents</h3>
      <dl className="kv">
        <dt>Name</dt><dd>{a.fullName}</dd>
        <dt>Date of birth</dt><dd>{a.dateOfBirth}</dd>
        <dt>Nationality</dt><dd>{a.nationality}</dd>
        <dt>Address</dt><dd>{a.address.line1}, {a.address.city} {a.address.postcode}, {a.address.country}</dd>
        <dt>Submitted</dt><dd>{c.submittedAt.slice(0, 10)}</dd>
      </dl>
      <table className="table">
        <thead><tr><th>Document</th><th>Name on document</th><th>Issued</th><th>Expires</th></tr></thead>
        <tbody>
          {c.documents.map((d) => (
            <tr key={d.id}>
              <td>{humanize(d.type)}</td>
              <td>{d.nameOnDocument ?? "—"}</td>
              <td>{d.issuedAt}</td>
              <td>{d.expiresAt ?? "—"}</td>
            </tr>
          ))}
          {!c.documents.length && <tr><td colSpan={4} className="muted">No documents</td></tr>}
        </tbody>
      </table>
      {c.simulation?.transientFailures.length ? (
        <p className="hint">Test hook: {c.simulation.transientFailures.map((f) => `${f.agent} fails ${f.times}×`).join(", ")}</p>
      ) : null}
    </section>
  );
}
