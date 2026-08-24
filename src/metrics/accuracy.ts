export interface PredictionEvaluationInput {
  predictionId: string;
  earliestAt: string;
  latestAt: string;
  observedAt: string;
  confidence?: number;
}

export interface PredictionEvaluation {
  predictionId: string;
  covered: boolean;
  intervalWidthMinutes: number;
  midpointErrorMinutes: number;
  signedBiasMinutes: number;
  confidence: number | null;
}

export interface AccuracySummary {
  sampleCount: number;
  evidenceStatus: "insufficient_evidence" | "eligible";
  intervalCoverage: number | null;
  meanIntervalWidthMinutes: number | null;
  medianAbsoluteErrorMinutes: number | null;
  meanSignedBiasMinutes: number | null;
  meanConfidenceError: number | null;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];
}

export function evaluatePrediction(input: PredictionEvaluationInput): PredictionEvaluation {
  const earliest = Date.parse(input.earliestAt);
  const latest = Date.parse(input.latestAt);
  const observed = Date.parse(input.observedAt);
  if ([earliest, latest, observed].some(Number.isNaN) || earliest > latest) {
    throw new Error("invalid prediction evaluation timestamps");
  }
  const midpoint = earliest + (latest - earliest) / 2;
  return {
    predictionId: input.predictionId,
    covered: observed >= earliest && observed <= latest,
    intervalWidthMinutes: (latest - earliest) / 60_000,
    midpointErrorMinutes: Math.abs(observed - midpoint) / 60_000,
    signedBiasMinutes: (observed - midpoint) / 60_000,
    confidence: input.confidence ?? null,
  };
}

export function summarizeAccuracy(
  evaluations: PredictionEvaluation[],
  minimumSamples = 10,
): AccuracySummary {
  if (evaluations.length === 0) {
    return {
      sampleCount: 0,
      evidenceStatus: "insufficient_evidence",
      intervalCoverage: null,
      meanIntervalWidthMinutes: null,
      medianAbsoluteErrorMinutes: null,
      meanSignedBiasMinutes: null,
      meanConfidenceError: null,
    };
  }
  const sum = (selector: (value: PredictionEvaluation) => number) =>
    evaluations.reduce((total, value) => total + selector(value), 0);
  return {
    sampleCount: evaluations.length,
    evidenceStatus: evaluations.length >= minimumSamples ? "eligible" : "insufficient_evidence",
    intervalCoverage: evaluations.filter((value) => value.covered).length / evaluations.length,
    meanIntervalWidthMinutes: sum((value) => value.intervalWidthMinutes) / evaluations.length,
    medianAbsoluteErrorMinutes: median(evaluations.map((value) => value.midpointErrorMinutes)),
    meanSignedBiasMinutes: sum((value) => value.signedBiasMinutes) / evaluations.length,
    meanConfidenceError: evaluations.length >= minimumSamples &&
        evaluations.every((value) => value.confidence !== null)
      ? evaluations.reduce(
        (total, value) => total + Math.abs((value.confidence as number) - (value.covered ? 1 : 0)),
        0,
      ) / evaluations.length
      : null,
  };
}

export function evaluateTwentyFourHourBaseline(input: {
  predictionId: string;
  createdAt: string;
  observedAt: string;
}): PredictionEvaluation {
  const created = Date.parse(input.createdAt);
  if (Number.isNaN(created)) throw new Error("invalid baseline creation timestamp");
  return evaluatePrediction({
    predictionId: `baseline-${input.predictionId}`,
    earliestAt: input.createdAt,
    latestAt: new Date(created + 24 * 60 * 60 * 1_000).toISOString(),
    observedAt: input.observedAt,
  });
}
