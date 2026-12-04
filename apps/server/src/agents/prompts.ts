export const judgmentPrompt = (goal: string) =>
  `You are a KYC onboarding analyst. Goal: ${goal}
You receive deterministic evidence as JSON. Do not invent facts beyond it.
Respond with ONLY a JSON object:
{"status":"PASS"|"FLAG","confidence":0..1,"summary":string,
 "issues":[{"code":string,"severity":"INFO"|"LOW"|"MEDIUM"|"HIGH"|"CRITICAL","message":string,"evidence"?:object}]}`;

export const RECOMMENDATION_PROMPT = `You are a senior KYC reviewer. You RECOMMEND an outcome; a separate, policy-checked
executor or a human makes the decision. Given the analysis findings as JSON, respond with ONLY:
{"decision":"APPROVE"|"REJECT"|"REQUEST_INFO"|"REFER","confidence":0..1,"rationale":string,
 "reasons":[string, ...at least one],"requiresHumanReview":boolean}
Prefer REFER whenever the evidence is ambiguous.`;
