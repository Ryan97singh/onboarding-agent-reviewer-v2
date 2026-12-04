/**
 * Deterministic checks the agents use to gather evidence. Facts come from
 * here, the LLM only judges them, so a model can't invent a missing document
 * or a watchlist hit.
 */
import {
  SYNTHETIC_WATCHLIST,
  type AgentFinding,
  type DocumentRequirement,
  type DocumentType,
  type OnboardingCase,
  type RiskLevel,
  type WatchlistEntry,
} from "@ocr/shared";

export const POA_MAX_AGE_DAYS = 90;
export const WATCHLIST_MATCH_THRESHOLD = 0.85;

export function normalizeName(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z\s-]/g, "")
    .replace(/[\s-]+/g, " ")
    .trim();
}

export function levenshtein(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0]!;
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j]!;
      prev[j] = Math.min(prev[j]! + 1, prev[j - 1]! + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length]!;
}

/** 1 = identical after normalisation, 0 = nothing in common. */
export function nameSimilarity(a: string, b: string): number {
  const x = normalizeName(a);
  const y = normalizeName(b);
  if (!x.length && !y.length) return 1;
  return 1 - levenshtein(x, y) / Math.max(x.length, y.length);
}

const daysBetween = (fromIsoDate: string, toIso: string) =>
  (Date.parse(toIso) - Date.parse(fromIsoDate)) / 86_400_000;

// ---------- DocumentCompleteness ----------

export interface DocumentEvidence {
  required: DocumentRequirement[];
  missing: DocumentRequirement[];
  expired: { documentId: string; type: DocumentType; reason: string }[];
}

export function checkDocuments(c: OnboardingCase): DocumentEvidence {
  const today = c.submittedAt.slice(0, 10);
  const required: DocumentRequirement[] = ["IDENTITY_DOCUMENT", "PROOF_OF_ADDRESS"];
  const missing: DocumentRequirement[] = [];
  if (!c.documents.some((d) => d.type === "PASSPORT" || d.type === "NATIONAL_ID")) missing.push("IDENTITY_DOCUMENT");
  if (!c.documents.some((d) => d.type === "PROOF_OF_ADDRESS")) missing.push("PROOF_OF_ADDRESS");

  const expired: DocumentEvidence["expired"] = [];
  for (const d of c.documents) {
    if (d.expiresAt && d.expiresAt < today) {
      expired.push({ documentId: d.id, type: d.type, reason: `expired on ${d.expiresAt}` });
    } else if (d.type === "PROOF_OF_ADDRESS" && daysBetween(d.issuedAt, c.submittedAt) > POA_MAX_AGE_DAYS) {
      expired.push({ documentId: d.id, type: d.type, reason: `older than ${POA_MAX_AGE_DAYS} days (issued ${d.issuedAt})` });
    }
  }
  return { required, missing, expired };
}

// ---------- IdentityConsistency ----------

export interface IdentityMismatchEvidence {
  field: "fullName" | "dateOfBirth" | "address";
  documentId: string;
  expected: string;
  actual: string;
  similarity: number;
}
export interface IdentityEvidence {
  mismatches: IdentityMismatchEvidence[];
}

const addressKey = (a: { line1: string; postcode: string; country: string }) =>
  `${normalizeName(a.line1)}|${a.postcode.replace(/\s/g, "").toUpperCase()}|${a.country}`;

export function checkIdentity(c: OnboardingCase): IdentityEvidence {
  const a = c.applicant;
  const mismatches: IdentityMismatchEvidence[] = [];
  for (const d of c.documents) {
    if (d.nameOnDocument && normalizeName(d.nameOnDocument) !== normalizeName(a.fullName)) {
      mismatches.push({
        field: "fullName", documentId: d.id, expected: a.fullName, actual: d.nameOnDocument,
        similarity: round2(nameSimilarity(a.fullName, d.nameOnDocument)),
      });
    }
    if (d.dateOfBirth && d.dateOfBirth !== a.dateOfBirth) {
      mismatches.push({ field: "dateOfBirth", documentId: d.id, expected: a.dateOfBirth, actual: d.dateOfBirth, similarity: 0 });
    }
    if (d.address && addressKey(d.address) !== addressKey(a.address)) {
      mismatches.push({
        field: "address", documentId: d.id,
        expected: `${a.address.line1}, ${a.address.postcode}`, actual: `${d.address.line1}, ${d.address.postcode}`,
        similarity: round2(nameSimilarity(a.address.line1, d.address.line1)),
      });
    }
  }
  return { mismatches };
}

// ---------- RiskIndicator ----------

export interface WatchlistHitEvidence {
  listName: string;
  entryId: string;
  matchedName: string;
  score: number;
  dobMatch: boolean;
}
export interface RiskEvidence {
  riskScore: number;
  riskLevel: RiskLevel;
  hits: WatchlistHitEvidence[];
}

export function screenWatchlist(
  c: OnboardingCase,
  watchlist: readonly WatchlistEntry[] = SYNTHETIC_WATCHLIST,
): WatchlistHitEvidence[] {
  const hits: WatchlistHitEvidence[] = [];
  for (const entry of watchlist) {
    let best = { score: 0, name: entry.name };
    for (const name of [entry.name, ...entry.aliases]) {
      const score = nameSimilarity(c.applicant.fullName, name);
      if (score > best.score) best = { score, name };
    }
    if (best.score >= WATCHLIST_MATCH_THRESHOLD) {
      hits.push({
        listName: entry.listName, entryId: entry.id, matchedName: best.name,
        score: round2(best.score), dobMatch: entry.dateOfBirth === c.applicant.dateOfBirth,
      });
    }
  }
  return hits;
}

export function assessRisk(c: OnboardingCase, watchlist?: readonly WatchlistEntry[]): RiskEvidence {
  const hits = screenWatchlist(c, watchlist);
  let riskScore = 10;
  for (const h of hits) {
    const sanctions = h.listName.includes("SANCTIONS");
    const s = sanctions ? (h.score >= 0.95 ? 90 : 65) + (h.dobMatch ? 5 : 0) : 60;
    riskScore = Math.max(riskScore, s);
  }
  const riskLevel: RiskLevel = riskScore >= 80 ? "HIGH" : riskScore >= 50 ? "MEDIUM" : "LOW";
  return { riskScore, riskLevel, hits };
}

// ---------- Recommendation ----------

export interface RecommendationEvidence {
  case: { id: string; reference: string; applicantName: string };
  findings: Record<string, Pick<AgentFinding<unknown>, "status" | "confidence" | "summary" | "issues">>;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
