export type Verification = {
  listingVerified: boolean;
  factsSourced: boolean;
  assetRightsVerified: boolean;
  safetyChecked: boolean;
  affiliateEligible: boolean;
};

export type AIReview = { status: "pending" | "passed" | "warning" | "blocked" | "error"; summary: string; checkedAt?: string; checks: Record<"listingVerified" | "factsSourced" | "assetRightsVerified" | "safetyChecked" | "affiliateEligible", "pass" | "warning" | "block">; evidence: string[]; };

export type ProductCandidate = {
  id: string;
  name: string;
  asin: string;
  category: string;
  url: string;
  notes: string;
  scores: {
    demand: number;
    visual: number;
    intent: number;
    trust: number;
    economics: number;
    differentiation: number;
    repeatability: number;
  };
  verification: Verification;
  aiReview?: AIReview;
  status: "Candidate" | "Shortlisted" | "InProduction" | "Produced" | "Rejected";
  createdAt: string;
};

export const emptyVerification: Verification = {
  listingVerified: false,
  factsSourced: false,
  assetRightsVerified: false,
  safetyChecked: false,
  affiliateEligible: false
};

export const verificationLabels: Record<keyof Verification, string> = {
  listingVerified: "Amazon listing and ASIN verified",
  factsSourced: "Product claims supported by sources",
  assetRightsVerified: "Generated scene media rights and sources checked",
  safetyChecked: "Safety, recall and counterfeit risks checked",
  affiliateEligible: "Affiliate eligibility confirmed"
};

export const scoreWeights = {
  demand: 20,
  visual: 20,
  intent: 20,
  trust: 15,
  economics: 10,
  differentiation: 10,
  repeatability: 5
} as const;

export function totalScore(scores: ProductCandidate["scores"]) {
  return Object.entries(scoreWeights).reduce((sum, [key, weight]) => {
    const value = scores[key as keyof typeof scores];
    return sum + (Math.max(0, Math.min(5, value)) / 5) * weight;
  }, 0);
}

export function hardFilterIssues(product: Pick<ProductCandidate, "asin" | "url" | "verification">) {
  const issues: string[] = [];
  if (!/^[A-Z0-9]{10}$/.test(product.asin.trim().toUpperCase())) issues.push("Valid 10-character ASIN required");
  let host = "";
  try { host = new URL(product.url).hostname.toLowerCase(); } catch { /* missing or invalid URL */ }
  if (!(host === "amazon.com" || host.endsWith(".amazon.com"))) issues.push("A valid Amazon.com listing URL is required");
  const review = (product as { aiReview?: AIReview }).aiReview;
  if (!review || review.status === "pending") issues.push("AI product review is still running");
  if (review?.status === "blocked") issues.push("AI review found a blocking product risk");
  if (!product.verification.assetRightsVerified) issues.push("Generated scene media rights and sources must be checked");
  if (!product.verification.safetyChecked) issues.push("Safety, recall and counterfeit risks must be checked");
  if (!product.verification.affiliateEligible) issues.push("Affiliate eligibility must be confirmed");
  return issues;
}

export function scoreLabel(score: number) {
  if (score >= 85) return "Priority";
  if (score >= 75) return "Test";
  if (score >= 60) return "Hold";
  return "Low";
}
