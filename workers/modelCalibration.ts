// Controlled Statistical Model Recalibration & Chronological Backtesting Engine
// Operates STRICTLY on historical data stored in GOOD PREDICTOR's D1 database.
// Zero live API calls. Zero AI training. Never modifies already-published predictions
// or activates new parameters without explicit administrator approval.

import {
  buildScorelineMatrix,
  computeBrierScore,
  computeEloThreeWay,
  computeReliabilityBins,
} from '../src/engine/statistics';
import type {EvaluatedPredictionSample, Selection1X2Code} from '../src/types/football';

export interface CalibrationParameters {
  homeAdvantageElo: number;
  dixonColesRho: number;
  eloBlendWeight: number;
  halfTimeShare: number;
  min1x2Prob: number;
  minDoubleChanceProb: number;
  minBttsProb: number;
}

export interface CalibrationMatchRecord {
  fixtureId: string;
  competitionId: string;
  competitionName: string;
  kickoffUtc: string;
  homeScore: number;
  awayScore: number;
  lambdaHome: number;
  lambdaAway: number;
  eloHome: number;
  eloAway: number;
  probHome: number;
  probDraw: number;
  probAway: number;
  probOver25: number | null;
  probBttsYes: number | null;
  marketOddsHome: number | null;
  marketOddsDraw: number | null;
  marketOddsAway: number | null;
}

export interface CalibrationMetrics {
  sampleSize: number;
  accuracy: number;
  brierScore: number;
  logLoss: number;
  eceGap: number;
  over25Brier: number | null;
  bttsBrier: number | null;
  avgMarketLogLoss: number | null;
}

export interface CompetitionMetricRow {
  competitionId: string;
  competitionName: string;
  matches: number;
  accuracy: number;
  brierScore: number;
  logLoss: number;
}

export interface MarketMetricRow {
  market: string;
  matches: number;
  accuracy: number | null;
  brierScore: number | null;
}

export interface RecalibrationResult {
  status: 'INSUFFICIENT_DATA' | 'NO_IMPROVEMENT' | 'PROPOSED_READY';
  datasetTotalFinished: number;
  datasetValidEvaluated: number;
  datasetExcludedInvalid: number;
  trainSampleCount: number;
  validationSampleCount: number;
  missingDataSummary: string;
  currentParameters: CalibrationParameters;
  proposedParameters: CalibrationParameters | null;
  currentMetrics: CalibrationMetrics;
  proposedMetrics: CalibrationMetrics | null;
  perCompetition: CompetitionMetricRow[];
  perMarket: MarketMetricRow[];
  findings: string[];
  improvesPerformance: boolean;
  externalApiCalls: 0;
}

const EPS = 1e-6;
export const MIN_TOTAL_SAMPLES_FOR_CALIBRATION = 20;
export const MIN_VALIDATION_SAMPLES = 6;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function outcomeCode(homeScore: number, awayScore: number): Selection1X2Code {
  if (homeScore > awayScore) return '1';
  if (homeScore < awayScore) return '2';
  return 'X';
}

function predictWithParams(
  record: CalibrationMatchRecord,
  params: CalibrationParameters
): {prob1: number; probX: number; prob2: number; probOver25: number; probBttsYes: number} {
  const mat = buildScorelineMatrix(record.lambdaHome, record.lambdaAway, 6, params.dixonColesRho);
  let pH = 0;
  let pD = 0;
  let pA = 0;
  let under25 = 0;
  let bttsYes = 0;
  for (let h = 0; h <= 6; h++) {
    for (let a = 0; a <= 6; a++) {
      const p = mat[h][a];
      if (h > a) pH += p;
      else if (h === a) pD += p;
      else pA += p;
      if (h + a <= 2) under25 += p;
      if (h >= 1 && a >= 1) bttsYes += p;
    }
  }
  const elo = computeEloThreeWay(record.eloHome, record.eloAway, params.homeAdvantageElo);
  const wElo = clamp(params.eloBlendWeight, 0, 1);
  const wPoi = 1 - wElo;
  const rH = pH * wPoi + elo.home * wElo;
  const rD = pD * wPoi + elo.draw * wElo;
  const rA = pA * wPoi + elo.away * wElo;
  const norm = Math.max(EPS, rH + rD + rA);
  return {
    prob1: rH / norm,
    probX: rD / norm,
    prob2: rA / norm,
    probOver25: 1 - under25,
    probBttsYes: bttsYes,
  };
}

export function evaluateParametersOnDataset(
  records: CalibrationMatchRecord[],
  params: CalibrationParameters
): CalibrationMetrics {
  if (records.length === 0) {
    return {
      sampleSize: 0,
      accuracy: 0,
      brierScore: 0,
      logLoss: 0,
      eceGap: 0,
      over25Brier: null,
      bttsBrier: null,
      avgMarketLogLoss: null,
    };
  }

  let hits = 0;
  let logLossSum = 0;
  let over25ErrSum = 0;
  let bttsErrSum = 0;
  let mktLogLossSum = 0;
  let mktCount = 0;
  const samples: EvaluatedPredictionSample[] = [];

  for (const r of records) {
    const pred = predictWithParams(r, params);
    const actual = outcomeCode(r.homeScore, r.awayScore);
    const top: Selection1X2Code =
      pred.prob1 >= pred.probX && pred.prob1 >= pred.prob2
        ? '1'
        : pred.prob2 >= pred.probX
          ? '2'
          : 'X';
    if (top === actual) hits += 1;

    const pActual = actual === '1' ? pred.prob1 : actual === 'X' ? pred.probX : pred.prob2;
    logLossSum += -Math.log(clamp(pActual, EPS, 1 - EPS));
    samples.push({probabilities: [pred.prob1, pred.probX, pred.prob2], actualOutcome: actual});

    const isOver25 = r.homeScore + r.awayScore >= 3 ? 1 : 0;
    over25ErrSum += Math.pow(pred.probOver25 - isOver25, 2);

    const isBtts = r.homeScore >= 1 && r.awayScore >= 1 ? 1 : 0;
    bttsErrSum += Math.pow(pred.probBttsYes - isBtts, 2);

    if (
      r.marketOddsHome &&
      r.marketOddsDraw &&
      r.marketOddsAway &&
      r.marketOddsHome > 1 &&
      r.marketOddsDraw > 1 &&
      r.marketOddsAway > 1
    ) {
      const iH = 1 / r.marketOddsHome;
      const iD = 1 / r.marketOddsDraw;
      const iA = 1 / r.marketOddsAway;
      const sum = iH + iD + iA;
      const mProb = actual === '1' ? iH / sum : actual === 'X' ? iD / sum : iA / sum;
      mktLogLossSum += -Math.log(clamp(mProb, EPS, 1 - EPS));
      mktCount += 1;
    }
  }

  const brierScore = computeBrierScore(samples) ?? 0;
  const bins = computeReliabilityBins(samples, 5).filter((b) => b.count > 0);
  const eceGap =
    bins.length > 0
      ? Number(
          (
            bins.reduce((acc, b) => acc + b.calibrationGap * b.count, 0) /
            bins.reduce((acc, b) => acc + b.count, 0)
          ).toFixed(4)
        )
      : 0;

  return {
    sampleSize: records.length,
    accuracy: Number((hits / records.length).toFixed(4)),
    brierScore,
    logLoss: Number((logLossSum / records.length).toFixed(4)),
    eceGap,
    over25Brier: Number((over25ErrSum / records.length).toFixed(4)),
    bttsBrier: Number((bttsErrSum / records.length).toFixed(4)),
    avgMarketLogLoss: mktCount > 0 ? Number((mktLogLossSum / mktCount).toFixed(4)) : null,
  };
}

/**
 * Pure chronological backtesting recalibration.
 * - Sorts strictly oldest → newest to prevent future data leakage.
 * - Splits first 70% as calibration training window and final 30% as out-of-sample validation window.
 * - Searches bounded statistical parameter grid (homeAdvantageElo, dixonColesRho, eloBlendWeight).
 * - Proposes a new version ONLY when out-of-sample validation Brier score AND log loss improve.
 */
export function runDeterministicCalibration(args: {
  rawFinishedCount: number;
  records: CalibrationMatchRecord[];
  currentParameters: CalibrationParameters;
}): RecalibrationResult {
  const {rawFinishedCount, records, currentParameters} = args;

  // Validate records strictly (exclude invalid or missing numeric fields)
  const valid = records
    .filter(
      (r) =>
        Number.isInteger(r.homeScore) &&
        r.homeScore >= 0 &&
        Number.isInteger(r.awayScore) &&
        r.awayScore >= 0 &&
        Number.isFinite(r.lambdaHome) &&
        r.lambdaHome > 0 &&
        Number.isFinite(r.lambdaAway) &&
        r.lambdaAway > 0 &&
        Number.isFinite(r.eloHome) &&
        r.eloHome > 500 &&
        Number.isFinite(r.eloAway) &&
        r.eloAway > 500 &&
        !Number.isNaN(new Date(r.kickoffUtc).getTime())
    )
    .sort((a, b) => new Date(a.kickoffUtc).getTime() - new Date(b.kickoffUtc).getTime());

  const excludedInvalid = Math.max(0, rawFinishedCount - valid.length);
  const currentMetrics = evaluateParametersOnDataset(valid, currentParameters);

  // Per-competition breakdown
  const compMap = new Map<string, {name: string; items: CalibrationMatchRecord[]}>();
  for (const r of valid) {
    const existing = compMap.get(r.competitionId) ?? {name: r.competitionName, items: []};
    existing.items.push(r);
    compMap.set(r.competitionId, existing);
  }
  const perCompetition: CompetitionMetricRow[] = Array.from(compMap.entries()).map(
    ([competitionId, entry]) => {
      const m = evaluateParametersOnDataset(entry.items, currentParameters);
      return {
        competitionId,
        competitionName: entry.name,
        matches: m.sampleSize,
        accuracy: m.accuracy,
        brierScore: m.brierScore,
        logLoss: m.logLoss,
      };
    }
  );

  // Per-market breakdown
  let o25Hits = 0;
  let bttsHits = 0;
  for (const r of valid) {
    const pred = predictWithParams(r, currentParameters);
    const o25Actual = r.homeScore + r.awayScore >= 3;
    const bttsActual = r.homeScore >= 1 && r.awayScore >= 1;
    if ((pred.probOver25 >= 0.5) === o25Actual) o25Hits += 1;
    if ((pred.probBttsYes >= 0.5) === bttsActual) bttsHits += 1;
  }
  const perMarket: MarketMetricRow[] = [
    {
      market: 'Full-Time 1X2',
      matches: valid.length,
      accuracy: valid.length > 0 ? currentMetrics.accuracy : null,
      brierScore: valid.length > 0 ? currentMetrics.brierScore : null,
    },
    {
      market: 'Over/Under 2.5',
      matches: valid.length,
      accuracy: valid.length > 0 ? Number((o25Hits / valid.length).toFixed(4)) : null,
      brierScore: currentMetrics.over25Brier,
    },
    {
      market: 'BTTS (GG/NG)',
      matches: valid.length,
      accuracy: valid.length > 0 ? Number((bttsHits / valid.length).toFixed(4)) : null,
      brierScore: currentMetrics.bttsBrier,
    },
  ];

  const findings: string[] = [];
  if (valid.length < MIN_TOTAL_SAMPLES_FOR_CALIBRATION) {
    const missing = MIN_TOTAL_SAMPLES_FOR_CALIBRATION - valid.length;
    findings.push(
      `Only ${valid.length} valid finished prediction record(s) found in D1 (minimum ${MIN_TOTAL_SAMPLES_FOR_CALIBRATION} required for reliable calibration).`
    );
    if (excludedInvalid > 0) {
      findings.push(`${excludedInvalid} finished fixture(s) were excluded due to missing prediction inputs or incomplete scores.`);
    }
    findings.push('No parameter changes were proposed. Zero external API calls were made.');
    return {
      status: 'INSUFFICIENT_DATA',
      datasetTotalFinished: rawFinishedCount,
      datasetValidEvaluated: valid.length,
      datasetExcludedInvalid: excludedInvalid,
      trainSampleCount: 0,
      validationSampleCount: 0,
      missingDataSummary: `Need at least ${missing} more settled match prediction(s) stored in D1 before running parameter optimization.`,
      currentParameters,
      proposedParameters: null,
      currentMetrics,
      proposedMetrics: null,
      perCompetition,
      perMarket,
      findings,
      improvesPerformance: false,
      externalApiCalls: 0,
    };
  }

  // Chronological 70% train / 30% validation split (no future leakage)
  const splitIdx = Math.min(
    valid.length - MIN_VALIDATION_SAMPLES,
    Math.max(10, Math.floor(valid.length * 0.7))
  );
  const trainSet = valid.slice(0, splitIdx);
  const valSet = valid.slice(splitIdx);

  const baselineValMetrics = evaluateParametersOnDataset(valSet, currentParameters);

  // Bounded grid search on training window ONLY
  const eloWeights = [0.1, 0.2, 0.25, 0.35, 0.45, 0.55];
  const homeAdvantages = [40, 55, 65, 80, 95];
  const rhos = [-0.12, -0.09, -0.06, -0.03, 0];

  let bestTrainParams = currentParameters;
  let bestTrainLogLoss = evaluateParametersOnDataset(trainSet, currentParameters).logLoss;

  for (const eloBlendWeight of eloWeights) {
    for (const homeAdvantageElo of homeAdvantages) {
      for (const dixonColesRho of rhos) {
        const candidate: CalibrationParameters = {
          ...currentParameters,
          eloBlendWeight,
          homeAdvantageElo,
          dixonColesRho,
        };
        const m = evaluateParametersOnDataset(trainSet, candidate);
        if (m.logLoss < bestTrainLogLoss - 0.0005) {
          bestTrainLogLoss = m.logLoss;
          bestTrainParams = candidate;
        }
      }
    }
  }

  // Strict out-of-sample evaluation on the validation window
  const proposedValMetrics = evaluateParametersOnDataset(valSet, bestTrainParams);
  const brierImproved = proposedValMetrics.brierScore < baselineValMetrics.brierScore - 0.0005;
  const logLossImproved = proposedValMetrics.logLoss < baselineValMetrics.logLoss - 0.001;
  const improves =
    (brierImproved && logLossImproved) ||
    (proposedValMetrics.brierScore <= baselineValMetrics.brierScore &&
      proposedValMetrics.logLoss < baselineValMetrics.logLoss - 0.003);

  const weakestComp = [...perCompetition].sort((a, b) => b.brierScore - a.brierScore)[0];
  if (weakestComp) {
    findings.push(
      `Highest current error rate in ${weakestComp.competitionName} (Brier ${weakestComp.brierScore.toFixed(3)}, accuracy ${(weakestComp.accuracy * 100).toFixed(1)}% over ${weakestComp.matches} matches).`
    );
  }
  findings.push(
    `Chronological backtest: ${trainSet.length} older training matches → ${valSet.length} newer out-of-sample validation matches.`
  );
  if (excludedInvalid > 0) {
    findings.push(`Excluded ${excludedInvalid} incomplete/invalid historical record(s).`);
  }

  if (!improves) {
    findings.push(
      `Proposed candidate did not outperform current production parameters out-of-sample (Val Brier ${proposedValMetrics.brierScore.toFixed(4)} vs ${baselineValMetrics.brierScore.toFixed(4)}, Val Log Loss ${proposedValMetrics.logLoss.toFixed(4)} vs ${baselineValMetrics.logLoss.toFixed(4)}). Keeping current active version.`
    );
    return {
      status: 'NO_IMPROVEMENT',
      datasetTotalFinished: rawFinishedCount,
      datasetValidEvaluated: valid.length,
      datasetExcludedInvalid: excludedInvalid,
      trainSampleCount: trainSet.length,
      validationSampleCount: valSet.length,
      missingDataSummary:
        currentMetrics.avgMarketLogLoss === null
          ? 'Historical bookmaker odds snapshots are sparse; calibration evaluated strictly against actual match scores.'
          : '',
      currentParameters,
      proposedParameters: bestTrainParams,
      currentMetrics: baselineValMetrics,
      proposedMetrics: proposedValMetrics,
      perCompetition,
      perMarket,
      findings,
      improvesPerformance: false,
      externalApiCalls: 0,
    };
  }

  findings.push(
    `Out-of-sample improvement verified: Brier ${baselineValMetrics.brierScore.toFixed(4)} → ${proposedValMetrics.brierScore.toFixed(4)}, Log Loss ${baselineValMetrics.logLoss.toFixed(4)} → ${proposedValMetrics.logLoss.toFixed(4)}.`
  );
  findings.push(
    `Suggested parameter update: Elo weight ${currentParameters.eloBlendWeight} → ${bestTrainParams.eloBlendWeight}, Home Adv ${currentParameters.homeAdvantageElo} → ${bestTrainParams.homeAdvantageElo}, Dixon-Coles ρ ${currentParameters.dixonColesRho} → ${bestTrainParams.dixonColesRho}.`
  );
  findings.push('Administrator approval is required before activating these parameters.');

  return {
    status: 'PROPOSED_READY',
    datasetTotalFinished: rawFinishedCount,
    datasetValidEvaluated: valid.length,
    datasetExcludedInvalid: excludedInvalid,
    trainSampleCount: trainSet.length,
    validationSampleCount: valSet.length,
    missingDataSummary:
      currentMetrics.avgMarketLogLoss === null
        ? 'Historical bookmaker odds snapshots are sparse; calibration evaluated strictly against actual match scores.'
        : '',
    currentParameters,
    proposedParameters: bestTrainParams,
    currentMetrics: baselineValMetrics,
    proposedMetrics: proposedValMetrics,
    perCompetition,
    perMarket,
    findings,
    improvesPerformance: true,
    externalApiCalls: 0,
  };
}
