/**
 * Deterministic editorial risk controller. Pure functions — no AI, no overrides.
 * Agents may propose, but these rules alone decide publish eligibility.
 */
export type RiskLevel = "low" | "medium" | "high" | "blocked";

export type RiskAssessment = {
  riskLevel: RiskLevel;
  reasons: string[];
  sourceChecksPassed: boolean;
  verificationPassed: boolean;
  autoPublishEligible: boolean;
};

export type RiskInput = {
  title: string;
  contentHtml: string;
  sourceUrls: string[];
  evidenceTypes: string[]; // e.g. ["confirmed","allegation"]
  verificationConfidence: "high" | "medium" | "low" | null;
  conflictCount: number;
};

/** Immutable high-risk / blocked keyword lists (server-side policy, agents cannot change). */
export const HIGH_RISK_KEYWORDS = [
  "insolvency", "fraud", "corruption", "embezzlement", "lawsuit", "sanctions",
  "bankruptcy", "investigation", "تزوير", "احتيال", "إفلاس", "فضيحة", "تحقيق", "فساد", "قضية",
];
export const BLOCKED_KEYWORDS = [
  "casualt", "death toll", "massacre", "killed", "مجزرة", "قتلى", "إصابات", "ضحايا",
];
export const POLITICS_CONFLICT_REGEX =
  /(war|conflict|army|rsf|saf|ceasefire|military|coup|politic|حرب|صراع|عسكري|انقلاب|سياس)/i;
export const MAJOR_REGULATION_REGEX =
  /(licen[cs]e revoked|central bank directive|monetary policy change|seizure|withdraw|سحب ترخيص|سياسة نقدية|تغيير تنظيمي)/i;
export const UNVERIFIED_BREAKING_REGEX = /(breaking|just in|urgent|عاجل|فوراً)/i;

export function assessRisk(input: RiskInput): RiskAssessment {
  const reasons: string[] = [];
  let level: RiskLevel = "low";
  const bump = (newLevel: RiskLevel, reason: string) => {
    if (RISK_ORDER[newLevel] > RISK_ORDER[level]) {
      level = newLevel;
    }
    reasons.push(reason);
  };
  const text = `${input.title}\n${input.contentHtml}`;

  const sourceChecksPassed = input.sourceUrls.length > 0;
  const verificationPassed = input.verificationConfidence === "high" && input.conflictCount === 0;

  if (BLOCKED_KEYWORDS.some((kw) => text.toLowerCase().includes(kw.toLowerCase()))) {
    bump("blocked", "Contains blocked sensitive keywords (casualties/violence).");
  }
  if (!sourceChecksPassed) {
    bump("high", "No source URLs retained — cannot publish.");
  }
  if (input.evidenceTypes.includes("rumor")) {
    bump("blocked", "Rumor-based evidence present.");
  } else if (input.evidenceTypes.some((t) => t === "allegation" || t === "conflict")) {
    bump("high", "Contains allegations or conflicting evidence — human approval required.");
  }
  if (POLITICS_CONFLICT_REGEX.test(text)) {
    bump("high", "Political/conflict topic.");
  }
  if (MAJOR_REGULATION_REGEX.test(text)) {
    bump("high", "Major regulatory change — human approval required.");
  }
  if (HIGH_RISK_KEYWORDS.some((kw) => text.toLowerCase().includes(kw.toLowerCase()))) {
    bump("high", "Contains high-risk financial/legal keywords.");
  }
  if (!verificationPassed) {
    if (input.verificationConfidence === null) {
      bump("high", "Story not yet verified.");
    } else if (input.conflictCount > 0) {
      bump("high", "Source conflicts unresolved.");
    } else {
      bump("medium", `Verification confidence is ${input.verificationConfidence}, not high.`);
    }
  }
  if (UNVERIFIED_BREAKING_REGEX.test(input.title)) {
    bump("medium", "Breaking-style headline without full verification cycle.");
  }

  // LOW risk may auto-publish only when every check passed.
  const autoPublishEligible =
    level === "low" && sourceChecksPassed && verificationPassed && input.evidenceTypes.every((t) => t === "confirmed" || t === "corroboration");

  return { riskLevel: level, reasons, sourceChecksPassed, verificationPassed, autoPublishEligible };
}

const RISK_ORDER: Record<RiskLevel, number> = { low: 0, medium: 1, high: 2, blocked: 3 };
