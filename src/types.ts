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
  status: "Candidate" | "Shortlisted" | "Rejected";
  createdAt: string;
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

export function scoreLabel(score: number) {
  if (score >= 85) return "Priority";
  if (score >= 75) return "Test";
  if (score >= 60) return "Hold";
  return "Low";
}