import type {
  Competition,
  ConfidenceBreakdown,
  ConfidenceLevel,
  EvaluatedPredictionSample,
  HistoricalCalibrationMetrics,
  MarketSelection,
  MatchPrediction,
  OddsComparisonRow,
  ReliabilityBin,
  ScorelineProbability,
  Selection1X2Code,
  SelectionBttsCode,
  SelectionDoubleChanceCode,
  SelectionSummary,
  TeamStats,
} from '../types/football';

// Deterministic mathematical football prediction engine.
// Mirrors the planned Python source-of-truth formulas:
// - Elo expected outcome with home-advantage adjustment
// - Attack/defense-weighted expected goals (lambda)
// - Independent Poisson scoreline distribution with optional Dixon-Coles low-score rho factor
// - Selection engine supporting 1, X, 2, 1X, X2, 12, GG, and NG
// - Confidence classification (STRONG / MODERATE / LOW) using separation, data depth,
//   sample size, model stability, and historical Brier/reliability calibration.
//
// Zero randomness. Zero AI inference.

export interface SelectionThresholds {
  min1X2Prob?: number; // Minimum probability to consider a 1X2 pick actionable
  minDoubleChanceProb?: number; // Minimum probability for 1X / X2 / 12
  minBttsProb?: number; // Minimum probability for GG or NG
  minCalibrationSamples?: number; // Required historical matches before STRONG confidence is unlocked
  strongMinSeparation?: number; // Minimum top1 - top2 gap for STRONG confidence
  strongMinCompleteness?: number; // Minimum data completeness (0..1)
  strongMinSampleSize?: number; // Minimum average matches played per team
  strongMaxBrierScore?: number; // Maximum multi-class Brier score for STRONG confidence
  strongMinStability?: number; // Minimum Elo vs Poisson agreement (0..1)
  lowMaxSeparation?: number; // Below this gap, outcome separation is treated as weak
}

export interface PredictionParameters {
  homeAdvantageElo?: number; // Typical European domestic value: ~65 Elo points
  dixonColesRho?: number; // Low-score correlation adjustment (-0.12 to 0)
  eloBlendWeight?: number; // Weight placed on Elo vs Poisson for 1X2 (0 to 1)
  maxGoals?: number;
  thresholds?: SelectionThresholds;
  historicalCalibration?: HistoricalCalibrationMetrics | null;
}

export const DEFAULT_THRESHOLDS: Required<SelectionThresholds> = {
  min1X2Prob: 0.45,
  minDoubleChanceProb: 0.68,
  minBttsProb: 0.56,
  minCalibrationSamples: 30,
  strongMinSeparation: 0.18,
  strongMinCompleteness: 0.8,
  strongMinSampleSize: 10,
  strongMaxBrierScore: 0.22,
  strongMinStability: 0.72,
  lowMaxSeparation: 0.08,
};

const DEFAULT_PARAMS = {
  homeAdvantageElo: 65,
  dixonColesRho: -0.06,
  eloBlendWeight: 0.25,
  maxGoals: 7,
};

function factorial(n: number): number {
  if (n <= 1) return 1;
  let result = 1;
  for (let i = 2; i <= n; i++) {
    result *= i;
  }
  return result;
}

export function poissonPmf(k: number, lambda: number): number {
  if (k < 0 || lambda < 0) return 0;
  if (lambda === 0) return k === 0 ? 1 : 0;
  return (Math.pow(lambda, k) * Math.exp(-lambda)) / factorial(k);
}

/**
 * Dixon-Coles (1997) adjustment factor for low-scoring outcomes (0-0, 1-0, 0-1, 1-1).
 */
export function dixonColesTau(
  homeGoals: number,
  awayGoals: number,
  lambdaHome: number,
  lambdaAway: number,
  rho: number
): number {
  if (homeGoals === 0 && awayGoals === 0) {
    return 1 - lambdaHome * lambdaAway * rho;
  }
  if (homeGoals === 0 && awayGoals === 1) {
    return 1 + lambdaHome * rho;
  }
  if (homeGoals === 1 && awayGoals === 0) {
    return 1 + lambdaAway * rho;
  }
  if (homeGoals === 1 && awayGoals === 1) {
    return 1 - rho;
  }
  return 1;
}

/**
 * Elo 3-way probability estimate using an empirical draw curve scaled by Elo gap.
 */
export function computeEloThreeWay(
  homeElo: number,
  awayElo: number,
  homeAdvantageElo = DEFAULT_PARAMS.homeAdvantageElo
): {home: number; draw: number; away: number} {
  const diff = homeElo + homeAdvantageElo - awayElo;
  const expectedHome = 1 / (1 + Math.pow(10, -diff / 400));

  // Draw probability peaks around 28% for evenly matched teams and decays smoothly with Elo gap.
  const draw = Math.max(0.08, 0.28 * Math.exp(-Math.pow(diff / 340, 2)));
  const remaining = 1 - draw;
  const home = remaining * expectedHome;
  const away = remaining * (1 - expectedHome);

  const sum = home + draw + away;
  return {home: home / sum, draw: draw / sum, away: away / sum};
}

/**
 * Computes expected goals (lambda) blending attack/defense strength ratios and recent xG averages.
 */
export function computeExpectedGoals(
  home: TeamStats,
  away: TeamStats,
  competition: Competition
): {lambdaHome: number; lambdaAway: number} {
  const ratioHome = competition.avgHomeGoals * home.attackStrength * away.defenseStrength;
  const ratioAway = competition.avgAwayGoals * away.attackStrength * home.defenseStrength;

  const xgHome = (home.homeXgAvg + away.awayXgaAvg) / 2;
  const xgAway = (away.awayXgAvg + home.homeXgaAvg) / 2;

  const lambdaHome = clamp(ratioHome * 0.55 + xgHome * 0.45, 0.25, 4.2);
  const lambdaAway = clamp(ratioAway * 0.55 + xgAway * 0.45, 0.2, 3.8);

  return {lambdaHome, lambdaAway};
}

export function buildScorelineMatrix(
  lambdaHome: number,
  lambdaAway: number,
  maxGoals = DEFAULT_PARAMS.maxGoals,
  rho = DEFAULT_PARAMS.dixonColesRho
): number[][] {
  const matrix: number[][] = [];
  let total = 0;

  for (let h = 0; h <= maxGoals; h++) {
    const row: number[] = [];
    const ph = poissonPmf(h, lambdaHome);
    for (let a = 0; a <= maxGoals; a++) {
      const pa = poissonPmf(a, lambdaAway);
      const tau = Math.max(0.01, dixonColesTau(h, a, lambdaHome, lambdaAway, rho));
      const cell = ph * pa * tau;
      row.push(cell);
      total += cell;
    }
    matrix.push(row);
  }

  // Normalize so total probability mass sums strictly to 1.0
  for (let h = 0; h <= maxGoals; h++) {
    for (let a = 0; a <= maxGoals; a++) {
      matrix[h][a] /= total;
    }
  }

  return matrix;
}

/**
 * Multi-class Brier score for 1X2 predictions:
 * Mean squared error summed over the 3 mutually exclusive outcomes and averaged across matches.
 * Lower is better (0.0 = perfect, ~0.667 = uniform 1/3 guessing).
 * Divide by 3 when checking per-outcome mean error threshold (~0.222 uniform).
 */
export function computeBrierScore(samples: EvaluatedPredictionSample[]): number | null {
  if (samples.length === 0) return null;
  let totalError = 0;
  for (const sample of samples) {
    const [p1, pX, p2] = sample.probabilities;
    const o1 = sample.actualOutcome === '1' ? 1 : 0;
    const oX = sample.actualOutcome === 'X' ? 1 : 0;
    const o2 = sample.actualOutcome === '2' ? 1 : 0;
    const matchError =
      (Math.pow(p1 - o1, 2) + Math.pow(pX - oX, 2) + Math.pow(p2 - o2, 2)) / 3;
    totalError += matchError;
  }
  return Number((totalError / samples.length).toFixed(4));
}

/**
 * Computes reliability calibration bins for evaluated 1X2 predictions.
 */
export function computeReliabilityBins(
  samples: EvaluatedPredictionSample[],
  binCount = 5
): ReliabilityBin[] {
  const bins: Array<{
    start: number;
    end: number;
    preds: number[];
    hits: number[];
  }> = [];

  for (let i = 0; i < binCount; i++) {
    bins.push({
      start: i / binCount,
      end: (i + 1) / binCount,
      preds: [],
      hits: [],
    });
  }

  for (const s of samples) {
    const outcomeMap: Array<[Selection1X2Code, number]> = [
      ['1', s.probabilities[0]],
      ['X', s.probabilities[1]],
      ['2', s.probabilities[2]],
    ];
    for (const [code, prob] of outcomeMap) {
      const idx = Math.min(binCount - 1, Math.max(0, Math.floor(prob * binCount)));
      bins[idx].preds.push(prob);
      bins[idx].hits.push(s.actualOutcome === code ? 1 : 0);
    }
  }

  return bins.map((b) => {
    const count = b.preds.length;
    const meanPredicted = count > 0 ? b.preds.reduce((a, v) => a + v, 0) / count : 0;
    const observedFrequency = count > 0 ? b.hits.reduce((a, v) => a + v, 0) / count : 0;
    return {
      binLabel: `${Math.round(b.start * 100)}–${Math.round(b.end * 100)}%`,
      rangeStart: b.start,
      rangeEnd: b.end,
      count,
      meanPredicted,
      observedFrequency,
      calibrationGap: count > 0 ? Math.abs(meanPredicted - observedFrequency) : 0,
    };
  });
}

export function fairOdds(probability: number): number {
  if (probability <= 0.0001) return 99.99;
  return Number((1 / probability).toFixed(2));
}

export function expectedValuePct(modelProb: number, marketOdds: number): number {
  return (modelProb * marketOdds - 1) * 100;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function recentFormScore(form: Array<'W' | 'D' | 'L'>): number {
  if (form.length === 0) return 0.5;
  const pts = form.reduce((acc, r) => acc + (r === 'W' ? 3 : r === 'D' ? 1 : 0), 0);
  return pts / (form.length * 3);
}

export function selectionCodeLabel(
  code: Selection1X2Code | SelectionDoubleChanceCode | SelectionBttsCode
): string {
  switch (code) {
    case '1':
      return 'Home Win';
    case 'X':
      return 'Draw';
    case '2':
      return 'Away Win';
    case '1X':
      return 'Home Win or Draw';
    case 'X2':
      return 'Draw or Away Win';
    case '12':
      return 'Either Team Wins (No Draw)';
    case 'GG':
      return 'Both Teams To Score (Yes)';
    case 'NG':
      return 'At Least One Team Fails To Score (No)';
  }
}

export function buildSelections(args: {
  prob1: number;
  probX: number;
  prob2: number;
  probGG: number;
  probNG: number;
  thresholds: Required<SelectionThresholds>;
  confidenceLevel: ConfidenceLevel;
}): SelectionSummary {
  const {prob1, probX, prob2, probGG, probNG, thresholds, confidenceLevel} = args;

  // 1X2 selections ranked highest to lowest probability
  const all1X2: Array<MarketSelection<Selection1X2Code>> = [
    {
      code: '1' as const,
      label: selectionCodeLabel('1'),
      market: '1X2' as const,
      probability: prob1,
      meetsThreshold: prob1 >= thresholds.min1X2Prob,
      thresholdUsed: thresholds.min1X2Prob,
      source: 'elo-poisson-blend' as const,
    },
    {
      code: 'X' as const,
      label: selectionCodeLabel('X'),
      market: '1X2' as const,
      probability: probX,
      meetsThreshold: probX >= thresholds.min1X2Prob,
      thresholdUsed: thresholds.min1X2Prob,
      source: 'elo-poisson-blend' as const,
    },
    {
      code: '2' as const,
      label: selectionCodeLabel('2'),
      market: '1X2' as const,
      probability: prob2,
      meetsThreshold: prob2 >= thresholds.min1X2Prob,
      thresholdUsed: thresholds.min1X2Prob,
      source: 'elo-poisson-blend' as const,
    },
  ].sort((a, b) => b.probability - a.probability);

  // Double Chance calculated directly from 1X2 probabilities
  const doubleChanceRanked: Array<MarketSelection<SelectionDoubleChanceCode>> = [
    {
      code: '1X' as const,
      label: selectionCodeLabel('1X'),
      market: 'Double Chance' as const,
      probability: prob1 + probX,
      meetsThreshold: prob1 + probX >= thresholds.minDoubleChanceProb,
      thresholdUsed: thresholds.minDoubleChanceProb,
      source: 'elo-poisson-blend' as const,
    },
    {
      code: 'X2' as const,
      label: selectionCodeLabel('X2'),
      market: 'Double Chance' as const,
      probability: probX + prob2,
      meetsThreshold: probX + prob2 >= thresholds.minDoubleChanceProb,
      thresholdUsed: thresholds.minDoubleChanceProb,
      source: 'elo-poisson-blend' as const,
    },
    {
      code: '12' as const,
      label: selectionCodeLabel('12'),
      market: 'Double Chance' as const,
      probability: prob1 + prob2,
      meetsThreshold: prob1 + prob2 >= thresholds.minDoubleChanceProb,
      thresholdUsed: thresholds.minDoubleChanceProb,
      source: 'elo-poisson-blend' as const,
    },
  ].sort((a, b) => b.probability - a.probability);

  // GG / NG derived strictly from Poisson/Dixon-Coles goal distribution (NOT Elo)
  const allBtts: Array<MarketSelection<SelectionBttsCode>> = [
    {
      code: 'GG' as const,
      label: selectionCodeLabel('GG'),
      market: 'BTTS' as const,
      probability: probGG,
      meetsThreshold: probGG >= thresholds.minBttsProb,
      thresholdUsed: thresholds.minBttsProb,
      source: 'goal-distribution' as const,
    },
    {
      code: 'NG' as const,
      label: selectionCodeLabel('NG'),
      market: 'BTTS' as const,
      probability: probNG,
      meetsThreshold: probNG >= thresholds.minBttsProb,
      thresholdUsed: thresholds.minBttsProb,
      source: 'goal-distribution' as const,
    },
  ].sort((a, b) => b.probability - a.probability);

  const result1X2 = all1X2[0];
  const bestDoubleChance = doubleChanceRanked[0];
  const bttsSelection = allBtts[0];

  const hasStrongSelection =
    confidenceLevel === 'STRONG' &&
    result1X2.meetsThreshold;

  const note = hasStrongSelection
    ? `Selection ${result1X2.code} clears both probability (${(thresholds.min1X2Prob * 100).toFixed(0)}%) and calibrated STRONG confidence thresholds.`
    : !result1X2.meetsThreshold
      ? `No strong single-outcome edge: highest 1X2 probability (${formatPct(result1X2.probability)}) is below the ${(thresholds.min1X2Prob * 100).toFixed(0)}% threshold.`
      : confidenceLevel === 'LOW'
        ? `Selection ${result1X2.code} is the highest-probability lean, but LOW confidence signals high uncertainty — do not treat as a strong pick.`
        : `Selection ${result1X2.code} leads 1X2 rankings with MODERATE confidence; consider Double Chance (${bestDoubleChance.code}) for wider outcome coverage.`;

  return {
    result1X2,
    all1X2,
    doubleChanceRanked,
    bestDoubleChance,
    bttsSelection,
    allBtts,
    hasStrongSelection,
    note,
  };
}

export function classifyConfidence(args: {
  sorted1X2Probs: [number, number, number];
  homeCompleteness: number;
  awayCompleteness: number;
  homeMatchesPlayed: number;
  awayMatchesPlayed: number;
  modelDisagreement: number; // Total variation distance between Elo & Poisson (0..1)
  thresholds: Required<SelectionThresholds>;
  historicalCalibration?: HistoricalCalibrationMetrics | null;
}): {
  level: ConfidenceLevel;
  score: number;
  isProvisional: boolean;
  breakdown: ConfidenceBreakdown;
  drivers: string[];
} {
  const {
    sorted1X2Probs,
    homeCompleteness,
    awayCompleteness,
    homeMatchesPlayed,
    awayMatchesPlayed,
    modelDisagreement,
    thresholds,
    historicalCalibration,
  } = args;

  const probabilitySeparation = clamp(sorted1X2Probs[0] - sorted1X2Probs[1], 0, 1);
  const dataCompleteness = clamp((homeCompleteness + awayCompleteness) / 2, 0, 1);
  const averageSampleSize = Math.max(0, (homeMatchesPlayed + awayMatchesPlayed) / 2);
  const sampleSizeFactor = clamp(averageSampleSize / 16, 0, 1);
  const modelStability = clamp(1 - modelDisagreement * 2.1, 0, 1);

  const calibrationSampleSize = historicalCalibration?.sampleSize ?? 0;
  const brierScore = historicalCalibration?.brierScore ?? null;
  const calibrationAvailable =
    historicalCalibration != null &&
    calibrationSampleSize >= thresholds.minCalibrationSamples &&
    brierScore !== null;

  const calibrationGood =
    calibrationAvailable && brierScore !== null && brierScore <= thresholds.strongMaxBrierScore;
  const calibrationPoor =
    calibrationAvailable && brierScore !== null && brierScore > thresholds.strongMaxBrierScore + 0.05;

  const calibrationScore = calibrationAvailable && brierScore !== null
    ? clamp(1 - brierScore / 0.35, 0, 1)
    : 0.5; // Neutral placeholder when provisional

  const separationFactor = clamp(probabilitySeparation / 0.35, 0, 1);

  // Weighted structural confidence score (0-100) — explicitly distinct from raw win probability
  const rawScore =
    dataCompleteness * 0.25 +
    sampleSizeFactor * 0.15 +
    modelStability * 0.25 +
    separationFactor * 0.2 +
    calibrationScore * 0.15;

  const score = Math.round(clamp(rawScore * 100, 10, 92));

  // Strict three-level classification rules
  let level: ConfidenceLevel = 'MODERATE';
  const drivers: string[] = [];

  const insufficientData =
    dataCompleteness < 0.65 || averageSampleSize < 6;
  const weakSeparation = probabilitySeparation < thresholds.lowMaxSeparation;
  const poorStability = modelStability < 0.52;

  if (insufficientData || weakSeparation || poorStability || calibrationPoor) {
    level = 'LOW';
  } else if (
    calibrationGood &&
    probabilitySeparation >= thresholds.strongMinSeparation &&
    dataCompleteness >= thresholds.strongMinCompleteness &&
    averageSampleSize >= thresholds.strongMinSampleSize &&
    modelStability >= thresholds.strongMinStability
  ) {
    level = 'STRONG';
  } else {
    level = 'MODERATE';
  }

  // Diagnostic drivers explaining why the model landed on this confidence classification
  if (probabilitySeparation >= thresholds.strongMinSeparation) {
    drivers.push(
      `Clear separation of ${(probabilitySeparation * 100).toFixed(1)} pp between top two outcomes.`
    );
  } else if (weakSeparation) {
    drivers.push(
      `Narrow separation (${(probabilitySeparation * 100).toFixed(1)} pp) between leading outcomes.`
    );
  } else {
    drivers.push(
      `Moderate separation (${(probabilitySeparation * 100).toFixed(1)} pp) between leading outcomes.`
    );
  }

  if (modelStability >= thresholds.strongMinStability) {
    drivers.push('Elo and Poisson models show strong structural agreement.');
  } else if (poorStability) {
    drivers.push('Significant divergence between Elo ratings and Poisson goal rates.');
  } else {
    drivers.push('Partial agreement between Elo and Poisson estimates.');
  }

  if (insufficientData) {
    drivers.push('Insufficient recent match sample or incomplete team statistics.');
  } else if (dataCompleteness >= thresholds.strongMinCompleteness) {
    drivers.push(
      `Adequate sample (${averageSampleSize.toFixed(1)} avg matches, ${Math.round(
        dataCompleteness * 100
      )}% completeness).`
    );
  } else {
    drivers.push(
      `Developing sample (${averageSampleSize.toFixed(1)} avg matches, ${Math.round(
        dataCompleteness * 100
      )}% completeness).`
    );
  }

  let calibrationLabel: string;
  if (!calibrationAvailable) {
    calibrationLabel = `Provisional — insufficient historical calibration data (${calibrationSampleSize}/${thresholds.minCalibrationSamples} matches).`;
    drivers.push(calibrationLabel);
  } else if (calibrationGood) {
    calibrationLabel = `Calibrated (Brier ${brierScore!.toFixed(3)} over ${calibrationSampleSize} matches).`;
    drivers.push(calibrationLabel);
  } else if (calibrationPoor) {
    calibrationLabel = `Weak calibration (Brier ${brierScore!.toFixed(3)} over ${calibrationSampleSize} matches).`;
    drivers.push(calibrationLabel);
  } else {
    calibrationLabel = `Acceptable calibration (Brier ${brierScore!.toFixed(3)} over ${calibrationSampleSize} matches).`;
    drivers.push(calibrationLabel);
  }

  return {
    level,
    score,
    isProvisional: !calibrationAvailable,
    breakdown: {
      probabilitySeparation,
      dataCompleteness,
      averageSampleSize,
      modelStability,
      calibrationAvailable,
      brierScore,
      calibrationSampleSize,
      isProvisional: !calibrationAvailable,
      calibrationLabel,
    },
    drivers,
  };
}

export function predictMatch(
  home: TeamStats,
  away: TeamStats,
  competition: Competition,
  marketOdds?: {
    home: number;
    draw: number;
    away: number;
    over25?: number;
    bttsYes?: number;
  },
  params: PredictionParameters = {}
): MatchPrediction {
  const thresholds: Required<SelectionThresholds> = {
    ...DEFAULT_THRESHOLDS,
    ...(params.thresholds ?? {}),
  };
  const cfg = {
    homeAdvantageElo: params.homeAdvantageElo ?? DEFAULT_PARAMS.homeAdvantageElo,
    dixonColesRho: params.dixonColesRho ?? DEFAULT_PARAMS.dixonColesRho,
    eloBlendWeight: params.eloBlendWeight ?? DEFAULT_PARAMS.eloBlendWeight,
    maxGoals: params.maxGoals ?? DEFAULT_PARAMS.maxGoals,
  };

  const {lambdaHome, lambdaAway} = computeExpectedGoals(home, away, competition);
  const matrix = buildScorelineMatrix(lambdaHome, lambdaAway, cfg.maxGoals, cfg.dixonColesRho);

  let poissonHomeWin = 0;
  let poissonDraw = 0;
  let poissonAwayWin = 0;
  let under05 = 0;
  let under15 = 0;
  let under25 = 0;
  let under35 = 0;
  let bttsYes = 0;

  const homeGoalDistribution = new Array(6).fill(0);
  const awayGoalDistribution = new Array(6).fill(0);
  const scorelines: ScorelineProbability[] = [];

  for (let h = 0; h <= cfg.maxGoals; h++) {
    for (let a = 0; a <= cfg.maxGoals; a++) {
      const p = matrix[h][a];
      if (h > a) poissonHomeWin += p;
      else if (h === a) poissonDraw += p;
      else poissonAwayWin += p;

      const totalGoals = h + a;
      if (totalGoals <= 0) under05 += p;
      if (totalGoals <= 1) under15 += p;
      if (totalGoals <= 2) under25 += p;
      if (totalGoals <= 3) under35 += p;

      // GG strictly from goal distribution matrix (both teams >= 1 goal)
      if (h >= 1 && a >= 1) bttsYes += p;

      homeGoalDistribution[Math.min(5, h)] += p;
      awayGoalDistribution[Math.min(5, a)] += p;

      if (h <= 5 && a <= 5) {
        scorelines.push({home: h, away: a, label: `${h}–${a}`, probability: p});
      }
    }
  }

  scorelines.sort((x, y) => y.probability - x.probability);

  const elo = computeEloThreeWay(home.eloRating, away.eloRating, cfg.homeAdvantageElo);
  const wElo = clamp(cfg.eloBlendWeight, 0, 1);
  const wPoi = 1 - wElo;

  const rawHome = poissonHomeWin * wPoi + elo.home * wElo;
  const rawDraw = poissonDraw * wPoi + elo.draw * wElo;
  const rawAway = poissonAwayWin * wPoi + elo.away * wElo;
  const norm = rawHome + rawDraw + rawAway;

  const probHomeWin = rawHome / norm;
  const probDraw = rawDraw / norm;
  const probAwayWin = rawAway / norm;

  const totals = {
    over05: 1 - under05,
    under05,
    over15: 1 - under15,
    under15,
    over25: 1 - under25,
    under25,
    over35: 1 - under35,
    under35,
  };

  const btts = {
    yes: bttsYes,
    no: 1 - bttsYes,
  };

  const doubleChance = {
    homeOrDraw: probHomeWin + probDraw,
    homeOrAway: probHomeWin + probAwayWin,
    drawOrAway: probDraw + probAwayWin,
  };

  // Confidence classification (strictly separated from raw win probability)
  const sortedProbs = [probHomeWin, probDraw, probAwayWin].sort((a, b) => b - a) as [
    number,
    number,
    number,
  ];
  const modelDisagreement =
    (Math.abs(elo.home - poissonHomeWin) +
      Math.abs(elo.draw - poissonDraw) +
      Math.abs(elo.away - poissonAwayWin)) /
    2;

  const confidence = classifyConfidence({
    sorted1X2Probs: sortedProbs,
    homeCompleteness: home.sampleCompleteness,
    awayCompleteness: away.sampleCompleteness,
    homeMatchesPlayed: home.matchesPlayed,
    awayMatchesPlayed: away.matchesPlayed,
    modelDisagreement,
    thresholds,
    historicalCalibration: params.historicalCalibration ?? null,
  });

  // Actual betting selections (1, X, 2, 1X, X2, 12, GG, NG)
  const selections = buildSelections({
    prob1: probHomeWin,
    probX: probDraw,
    prob2: probAwayWin,
    probGG: btts.yes,
    probNG: btts.no,
    thresholds,
    confidenceLevel: confidence.level,
  });

  const primaryCode = selections.result1X2.code;
  const primaryPick =
    primaryCode === '1'
      ? `${home.shortName} Win`
      : primaryCode === '2'
        ? `${away.shortName} Win`
        : 'Draw';
  const primaryPickMarket =
    primaryCode === '1'
      ? 'Match Winner (Home)'
      : primaryCode === '2'
        ? 'Match Winner (Away)'
        : 'Match Winner (Draw)';
  const primaryProbability = selections.result1X2.probability;

  const riskFactors: string[] = [];
  if (Math.abs(probHomeWin - probAwayWin) < 0.14) {
    riskFactors.push('Narrow gap between home and away win probabilities increases match variance.');
  }
  if (probDraw >= 0.26) {
    riskFactors.push(
      `Elevated draw likelihood (${(probDraw * 100).toFixed(1)}%) weakens single-outcome picks.`
    );
  }
  if (lambdaHome + lambdaAway < 2.25) {
    riskFactors.push('Low expected total goals makes single-goal moments disproportionately decisive.');
  }
  if (modelDisagreement > 0.12) {
    riskFactors.push('Divergence between long-term Elo rating and recent xG attack/defense rates.');
  }
  if (Math.abs(recentFormScore(home.recentForm) - recentFormScore(away.recentForm)) < 0.15) {
    riskFactors.push('Similar recent 5-match form curves suggest a tightly contested fixture.');
  }
  if (confidence.isProvisional) {
    riskFactors.push('Confidence is provisional until sufficient historical calibration data is imported.');
  }
  if (riskFactors.length === 0) {
    riskFactors.push('Unexpected red cards, injuries, or finishing variance can still overturn any forecast.');
  }

  const topScore = scorelines[0];
  const expectedTotalGoals = lambdaHome + lambdaAway;

  const simpleExplanation = buildSimpleExplanation({
    home,
    away,
    lambdaHome,
    lambdaAway,
    primaryCode,
    primaryPick,
    primaryProbability,
    bttsCode: selections.bttsSelection.code,
    bttsProb: selections.bttsSelection.probability,
    dcCode: selections.bestDoubleChance.code,
    dcProb: selections.bestDoubleChance.probability,
    over25: totals.over25,
    topScoreLabel: topScore.label,
    confidenceLevel: confidence.level,
    isProvisional: confidence.isProvisional,
  });

  const oddsComparison: OddsComparisonRow[] = [
    buildOddsRow('Home Win (1)', probHomeWin, marketOdds?.home ?? null),
    buildOddsRow('Draw (X)', probDraw, marketOdds?.draw ?? null),
    buildOddsRow('Away Win (2)', probAwayWin, marketOdds?.away ?? null),
    buildOddsRow('Over 2.5 Goals', totals.over25, marketOdds?.over25 ?? null),
    buildOddsRow('BTTS Yes (GG)', btts.yes, marketOdds?.bttsYes ?? null),
  ];

  let bestValueEdge: MatchPrediction['bestValueEdge'] = null;
  for (const row of oddsComparison) {
    if (row.edgePct !== null && row.marketOdds !== null && row.edgePct > 0) {
      if (!bestValueEdge || row.edgePct > bestValueEdge.edgePct) {
        bestValueEdge = {
          market: row.market,
          edgePct: row.edgePct,
          modelProb: row.modelProb,
          marketOdds: row.marketOdds,
        };
      }
    }
  }

  return {
    lambdaHome,
    lambdaAway,
    expectedTotalGoals,
    eloHomeWin: elo.home,
    eloDraw: elo.draw,
    eloAwayWin: elo.away,
    poissonHomeWin,
    poissonDraw: poissonDraw,
    poissonAwayWin,
    probHomeWin,
    probDraw,
    probAwayWin,
    doubleChance,
    totals,
    btts,
    selections,
    homeGoalDistribution: homeGoalDistribution.map((p, idx) => ({
      goals: idx === 5 ? '5+' : String(idx),
      probability: Number((p * 100).toFixed(1)),
    })),
    awayGoalDistribution: awayGoalDistribution.map((p, idx) => ({
      goals: idx === 5 ? '5+' : String(idx),
      probability: Number((p * 100).toFixed(1)),
    })),
    matrix,
    topScorelines: scorelines.slice(0, 8),
    primaryCode,
    primaryPick,
    primaryPickMarket,
    primaryProbability,
    confidenceLevel: confidence.level,
    confidenceScore: confidence.score,
    confidenceProvisional: confidence.isProvisional,
    confidenceBreakdown: confidence.breakdown,
    confidenceDrivers: confidence.drivers,
    riskFactors,
    simpleExplanation,
    oddsComparison,
    bestValueEdge,
  };
}

function buildOddsRow(
  market: string,
  modelProb: number,
  marketOdds: number | null
): OddsComparisonRow {
  return {
    market,
    modelProb,
    fairOdds: fairOdds(modelProb),
    marketOdds,
    impliedProb: marketOdds ? 1 / marketOdds : null,
    edgePct: marketOdds ? expectedValuePct(modelProb, marketOdds) : null,
  };
}

function buildSimpleExplanation(args: {
  home: TeamStats;
  away: TeamStats;
  lambdaHome: number;
  lambdaAway: number;
  primaryCode: Selection1X2Code;
  primaryPick: string;
  primaryProbability: number;
  bttsCode: SelectionBttsCode;
  bttsProb: number;
  dcCode: SelectionDoubleChanceCode;
  dcProb: number;
  over25: number;
  topScoreLabel: string;
  confidenceLevel: ConfidenceLevel;
  isProvisional: boolean;
}): string {
  const {
    home,
    away,
    lambdaHome,
    lambdaAway,
    primaryCode,
    primaryPick,
    primaryProbability,
    bttsCode,
    bttsProb,
    dcCode,
    dcProb,
    over25,
    topScoreLabel,
    confidenceLevel,
    isProvisional,
  } = args;

  const pct = (primaryProbability * 100).toFixed(1);
  const goalProfile =
    over25 >= 0.56
      ? 'an open, higher-scoring game'
      : over25 <= 0.44
        ? 'a tighter, lower-scoring contest'
        : 'a balanced scoring tempo';
  const bttsPhrase =
    bttsCode === 'GG'
      ? `Goal distribution leans GG (both teams score, ${(bttsProb * 100).toFixed(0)}%).`
      : `Goal distribution leans NG (at least one clean sheet, ${(bttsProb * 100).toFixed(0)}%).`;
  const provSuffix = isProvisional ? ' (provisional pending calibration data)' : '';

  return `The model projects ${home.name} at ${lambdaHome.toFixed(2)} expected goals versus ${lambdaAway.toFixed(2)} for ${away.name}, pointing toward ${goalProfile} (most frequent scoreline: ${topScoreLabel}). Main selection ${primaryCode} (${primaryPick}) leads at ${pct}% with ${confidenceLevel} confidence${provSuffix}; leading double chance is ${dcCode} (${(dcProb * 100).toFixed(0)}%). ${bttsPhrase} Higher probability indicates stronger likelihood over many simulations, not a guaranteed outcome.`;
}

export function isValidLicenseCode(code: string): boolean {
  return /^(GP|WILL)-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code.trim().toUpperCase());
}

export function formatPct(probability: number, decimals = 1): string {
  return `${(probability * 100).toFixed(decimals)}%`;
}

export function formatKickoff(iso: string): string {
  const date = new Date(iso);
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function formatTimeOnly(iso: string): string {
  const date = new Date(iso);
  return date.toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}
