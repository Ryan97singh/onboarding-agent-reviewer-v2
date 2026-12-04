import { z } from "zod";
import { AgentName, Id, IsoDate, IsoDateTime } from "./common";

export const DocumentType = z.enum(["PASSPORT", "NATIONAL_ID", "PROOF_OF_ADDRESS", "SELFIE"]);
export type DocumentType = z.infer<typeof DocumentType>;

export const Address = z.object({
  line1: z.string().min(1),
  city: z.string().min(1),
  postcode: z.string().min(1),
  country: z.string().length(2), // ISO 3166-1 alpha-2
});
export type Address = z.infer<typeof Address>;

export const CaseDocument = z.object({
  id: Id,
  type: DocumentType,
  nameOnDocument: z.string().min(1).optional(),
  dateOfBirth: IsoDate.optional(),
  address: Address.optional(),
  issuedAt: IsoDate,
  expiresAt: IsoDate.optional(),
});
export type CaseDocument = z.infer<typeof CaseDocument>;

export const Applicant = z.object({
  fullName: z.string().min(1),
  dateOfBirth: IsoDate,
  nationality: z.string().length(2),
  email: z.email(),
  address: Address,
});
export type Applicant = z.infer<typeof Applicant>;

/**
 * Test-only hooks read by MockLlm, never by real agents' logic.
 * transientFailures: fail the named agent's first N attempts, then succeed.
 */
export const CaseSimulation = z.object({
  transientFailures: z
    .array(z.object({ agent: AgentName, times: z.number().int().min(1) }))
    .default([]),
});
export type CaseSimulation = z.infer<typeof CaseSimulation>;

export const OnboardingCase = z.object({
  id: Id,
  reference: z.string().min(1),
  /** Reference "now" for expiry checks, so reviews are deterministic. */
  submittedAt: IsoDateTime,
  applicant: Applicant,
  documents: z.array(CaseDocument),
  /** Always true: this system only handles synthetic data. */
  synthetic: z.literal(true),
  simulation: CaseSimulation.optional(),
});
export type OnboardingCase = z.infer<typeof OnboardingCase>;
