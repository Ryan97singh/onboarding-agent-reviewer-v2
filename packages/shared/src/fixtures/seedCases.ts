import type { OnboardingCase } from "../case";

/**
 * Five synthetic cases, one per review path. All people, addresses and
 * document numbers are invented. Domains use the reserved .example TLD.
 */
const SUBMITTED = "2026-11-01T09:00:00.000Z";

export type SeedScenario = "clean" | "missing_poa" | "name_mismatch" | "sanctions_hit" | "flaky";

export const SEED_CASES: Record<SeedScenario, OnboardingCase> = {
  clean: {
    id: "case_clean",
    reference: "ONB-1001",
    submittedAt: SUBMITTED,
    synthetic: true,
    applicant: {
      fullName: "Amelia Hartwell",
      dateOfBirth: "1990-06-12",
      nationality: "GB",
      email: "amelia.hartwell@mail.example",
      address: { line1: "14 Larkspur Row", city: "Brightmoor", postcode: "BM1 4LR", country: "GB" },
    },
    documents: [
      { id: "doc_clean_pp", type: "PASSPORT", nameOnDocument: "Amelia Hartwell", dateOfBirth: "1990-06-12", issuedAt: "2021-02-01", expiresAt: "2031-02-01" },
      { id: "doc_clean_poa", type: "PROOF_OF_ADDRESS", nameOnDocument: "Amelia Hartwell", address: { line1: "14 Larkspur Row", city: "Brightmoor", postcode: "BM1 4LR", country: "GB" }, issuedAt: "2026-09-20" },
    ],
  },

  missing_poa: {
    id: "case_missing_poa",
    reference: "ONB-1002",
    submittedAt: SUBMITTED,
    synthetic: true,
    applicant: {
      fullName: "Daniel Okafor-Reyes",
      dateOfBirth: "1985-11-03",
      nationality: "IE",
      email: "d.okafor-reyes@mail.example",
      address: { line1: "7 Fennel Court", city: "Ashgrove", postcode: "A12 F7C", country: "IE" },
    },
    documents: [
      { id: "doc_mpoa_id", type: "NATIONAL_ID", nameOnDocument: "Daniel Okafor-Reyes", dateOfBirth: "1985-11-03", issuedAt: "2022-05-10", expiresAt: "2032-05-10" },
    ],
  },

  name_mismatch: {
    id: "case_name_mismatch",
    reference: "ONB-1003",
    submittedAt: SUBMITTED,
    synthetic: true,
    applicant: {
      fullName: "Jordan Ellis",
      dateOfBirth: "1994-02-27",
      nationality: "GB",
      email: "jordan.ellis@mail.example",
      address: { line1: "221 Quarry Lane", city: "Northvale", postcode: "NV3 2QL", country: "GB" },
    },
    documents: [
      { id: "doc_nm_pp", type: "PASSPORT", nameOnDocument: "Jordan Ellison", dateOfBirth: "1994-02-27", issuedAt: "2020-08-15", expiresAt: "2030-08-15" },
      { id: "doc_nm_poa", type: "PROOF_OF_ADDRESS", nameOnDocument: "Jordan Ellis", address: { line1: "221 Quarry Lane", city: "Northvale", postcode: "NV3 2QL", country: "GB" }, issuedAt: "2026-10-02" },
    ],
  },

  sanctions_hit: {
    id: "case_sanctions_hit",
    reference: "ONB-1004",
    submittedAt: SUBMITTED,
    synthetic: true,
    applicant: {
      fullName: "Viktor Ostrander",
      dateOfBirth: "1971-03-14",
      nationality: "NL",
      email: "v.ostrander@mail.example",
      address: { line1: "3 Kanaalweg", city: "Lindehaven", postcode: "1234 AB", country: "NL" },
    },
    documents: [
      { id: "doc_sh_pp", type: "PASSPORT", nameOnDocument: "Viktor Ostrander", dateOfBirth: "1971-03-14", issuedAt: "2019-04-01", expiresAt: "2029-04-01" },
      { id: "doc_sh_poa", type: "PROOF_OF_ADDRESS", nameOnDocument: "Viktor Ostrander", address: { line1: "3 Kanaalweg", city: "Lindehaven", postcode: "1234 AB", country: "NL" }, issuedAt: "2026-08-30" },
    ],
  },

  flaky: {
    id: "case_flaky",
    reference: "ONB-1005",
    submittedAt: SUBMITTED,
    synthetic: true,
    applicant: {
      fullName: "Sofia Lindqvist",
      dateOfBirth: "1998-09-09",
      nationality: "SE",
      email: "sofia.lindqvist@mail.example",
      address: { line1: "Björkgatan 18", city: "Sundholm", postcode: "123 45", country: "SE" },
    },
    documents: [
      { id: "doc_fl_pp", type: "PASSPORT", nameOnDocument: "Sofia Lindqvist", dateOfBirth: "1998-09-09", issuedAt: "2023-01-12", expiresAt: "2033-01-12" },
      { id: "doc_fl_poa", type: "PROOF_OF_ADDRESS", nameOnDocument: "Sofia Lindqvist", address: { line1: "Björkgatan 18", city: "Sundholm", postcode: "123 45", country: "SE" }, issuedAt: "2026-10-15" },
    ],
    // Otherwise clean: RiskIndicator fails once, the retry succeeds.
    simulation: { transientFailures: [{ agent: "RiskIndicator", times: 1 }] },
  },
};

export const SEED_CASE_LIST: readonly OnboardingCase[] = Object.values(SEED_CASES);
