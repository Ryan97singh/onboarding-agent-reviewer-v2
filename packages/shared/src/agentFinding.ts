import { z } from "zod";
import { AgentName, Id, IsoDateTime } from "./common";

export const Severity = z.enum(["INFO", "LOW", "MEDIUM", "HIGH", "CRITICAL"]);
export type Severity = z.infer<typeof Severity>;

export const FindingIssue = z.object({
  code: z.string().min(1), // e.g. MISSING_DOCUMENT, NAME_MISMATCH, SANCTIONS_HIT
  severity: Severity,
  message: z.string().min(1),
  evidence: z.record(z.string(), z.unknown()).optional(),
});
export type FindingIssue = z.infer<typeof FindingIssue>;

/** What an agent may report. */
export const FindingStatus = z.enum(["PASS", "FLAG"]);
/** What may be stored: the Supervisor adds ERROR when an agent fails for good. */
export const StoredFindingStatus = z.enum(["PASS", "FLAG", "ERROR"]);
export type StoredFindingStatus = z.infer<typeof StoredFindingStatus>;

const AgentFindingBase = z.object({
  agent: AgentName,
  runId: Id,
  caseId: Id,
  status: FindingStatus,
  confidence: z.number().min(0).max(1),
  summary: z.string().min(1),
  issues: z.array(FindingIssue),
  createdAt: IsoDateTime,
});

/** Build the schema for an agent's finding with its agent-specific `output`. */
export const agentFindingSchema = <T extends z.ZodType>(output: T) =>
  AgentFindingBase.extend({ output });

export type AgentFinding<T> = z.infer<typeof AgentFindingBase> & { output: T };

// ---- Agent-specific outputs ----

/** IDENTITY_DOCUMENT is satisfied by a PASSPORT or NATIONAL_ID. */
export const DocumentRequirement = z.enum(["IDENTITY_DOCUMENT", "PROOF_OF_ADDRESS"]);
export type DocumentRequirement = z.infer<typeof DocumentRequirement>;

export const DocumentCompletenessOutput = z.object({
  required: z.array(DocumentRequirement),
  missing: z.array(DocumentRequirement),
  expiredDocumentIds: z.array(z.string()),
});
export type DocumentCompletenessOutput = z.infer<typeof DocumentCompletenessOutput>;

export const IdentityMismatch = z.object({
  field: z.enum(["fullName", "dateOfBirth", "address"]),
  documentId: z.string(),
  expected: z.string(),
  actual: z.string(),
});
export const IdentityConsistencyOutput = z.object({
  nameConsistent: z.boolean(),
  dobConsistent: z.boolean(),
  addressConsistent: z.boolean(),
  mismatches: z.array(IdentityMismatch),
});
export type IdentityConsistencyOutput = z.infer<typeof IdentityConsistencyOutput>;

export const RiskLevel = z.enum(["LOW", "MEDIUM", "HIGH"]);
export type RiskLevel = z.infer<typeof RiskLevel>;

export const WatchlistHit = z.object({
  listName: z.string(),
  entryId: z.string(),
  matchedName: z.string(),
  score: z.number().min(0).max(1),
});
export const RiskIndicatorOutput = z.object({
  riskScore: z.number().int().min(0).max(100),
  riskLevel: RiskLevel,
  watchlistHits: z.array(WatchlistHit),
});
export type RiskIndicatorOutput = z.infer<typeof RiskIndicatorOutput>;

export const DocumentCompletenessFinding = agentFindingSchema(DocumentCompletenessOutput);
export const IdentityConsistencyFinding = agentFindingSchema(IdentityConsistencyOutput);
export const RiskIndicatorFinding = agentFindingSchema(RiskIndicatorOutput);
