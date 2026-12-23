import {describe, expect, it} from 'vitest';
import {buildVerifiedMatchContext} from '../components/AIAssistantPanel';
import {COMPETITION_BY_ID, ENRICHED_PREVIEW_FIXTURES, TEAM_BY_ID} from '../data/previewFixtures';
import {
  sanitizeMatchContext,
  validateAIResponse,
} from '../engine/aiSafeguards';
import {
  buildSelections,
  computeBrierScore,
  computeReliabilityBins,
  DEFAULT_THRESHOLDS,
  predictMatch,
} from '../engine/statistics';
import type {AIAdminConfig} from '../types/ai';
import type {AIProviderAdapter} from '../../workers/ai/providers';
import {runAIExplanation} from '../../workers/ai/service';

describe('Part A — Actual betting selections (1, X, 2, 1X, X2, 12, GG, NG)', () => {
  it('supports and correctly ranks all 1X2, double chance, and GG/NG codes', () => {
    const summary = buildSelections({
      prob1: 0.58,
      probX: 0.24,
      prob2: 0.18,
      probGG: 0.62,
      probNG: 0.38,
      thresholds: DEFAULT_THRESHOLDS,
      confidenceLevel: 'MODERATE',
    });

    expect(summary.all1X2.map((s) => s.code)).toEqual(['1', 'X', '2']);
    expect(summary.result1X2.code).toBe('1');
    expect(summary.result1X2.meetsThreshold).toBe(true);

    // Double chance exact formulas and descending rank
    const dcMap = Object.fromEntries(summary.doubleChanceRanked.map((s) => [s.code, s.probability]));
    expect(dcMap['1X']).toBeCloseTo(0.82, 8);
    expect(dcMap['12']).toBeCloseTo(0.76, 8);
    expect(dcMap['X2']).toBeCloseTo(0.42, 8);
    expect(summary.doubleChanceRanked.map((s) => s.code)).toEqual(['1X', '12', 'X2']);

    // GG / NG
    expect(summary.bttsSelection.code).toBe('GG');
    expect(summary.allBtts.map((s) => s.code)).toEqual(['GG', 'NG']);
    expect(summary.bttsSelection.source).toBe('goal-distribution');
    expect(summary.hasStrongSelection).toBe(false); // MODERATE confidence never marked strong
  });

  it('produces all seven requested selection types (1, X, 2, 1X, X2, 12, GG, NG) across fixtures/inputs', () => {
    const homeStrong = buildSelections({
      prob1: 0.64,
      probX: 0.21,
      prob2: 0.15,
      probGG: 0.41,
      probNG: 0.59,
      thresholds: DEFAULT_THRESHOLDS,
      confidenceLevel: 'STRONG',
    });
    expect(homeStrong.result1X2.code).toBe('1');
    expect(homeStrong.bestDoubleChance.code).toBe('1X');
    expect(homeStrong.bttsSelection.code).toBe('NG');
    expect(homeStrong.hasStrongSelection).toBe(true);

    const drawLead = buildSelections({
      prob1: 0.31,
      probX: 0.39,
      prob2: 0.3,
      probGG: 0.58,
      probNG: 0.42,
      thresholds: DEFAULT_THRESHOLDS,
      confidenceLevel: 'LOW',
    });
    expect(drawLead.result1X2.code).toBe('X');
    expect(drawLead.result1X2.meetsThreshold).toBe(false); // 0.39 < 0.45 threshold
    expect(drawLead.bttsSelection.code).toBe('GG');

    const awayLead = buildSelections({
      prob1: 0.17,
      probX: 0.23,
      prob2: 0.6,
      probGG: 0.48,
      probNG: 0.52,
      thresholds: DEFAULT_THRESHOLDS,
      confidenceLevel: 'MODERATE',
    });
    expect(awayLead.result1X2.code).toBe('2');
    expect(awayLead.bestDoubleChance.code).toBe('X2');

    const noDrawDominant = buildSelections({
      prob1: 0.43,
      probX: 0.14,
      prob2: 0.43,
      probGG: 0.66,
      probNG: 0.34,
      thresholds: DEFAULT_THRESHOLDS,
      confidenceLevel: 'LOW',
    });
    expect(noDrawDominant.bestDoubleChance.code).toBe('12');
  });

  it('derives GG/NG from goal distribution and NOT Elo ratings alone', () => {
    const comp = COMPETITION_BY_ID['comp-epl'];
    const lowScoringHome = {
      ...TEAM_BY_ID['team-nlon'],
      eloRating: 1700,
      attackStrength: 0.7,
      defenseStrength: 0.65,
      homeXgAvg: 0.85,
      homeXgaAvg: 0.75,
    };
    const lowScoringAway = {
      ...TEAM_BY_ID['team-midl'],
      eloRating: 1700,
      attackStrength: 0.7,
      defenseStrength: 0.65,
      awayXgAvg: 0.75,
      awayXgaAvg: 0.8,
    };

    const highScoringHome = {
      ...lowScoringHome,
      attackStrength: 1.5,
      defenseStrength: 1.35,
      homeXgAvg: 2.35,
      homeXgaAvg: 1.9,
    };
    const highScoringAway = {
      ...lowScoringAway,
      attackStrength: 1.45,
      defenseStrength: 1.35,
      awayXgAvg: 2.1,
      awayXgaAvg: 1.95,
    };

    const lowPred = predictMatch(lowScoringHome, lowScoringAway, comp);
    const highPred = predictMatch(highScoringHome, highScoringAway, comp);

    expect(lowPred.eloHomeWin).toBeCloseTo(highPred.eloHomeWin, 8);
    expect(highPred.btts.yes).toBeGreaterThan(lowPred.btts.yes + 0.35);
    expect(lowPred.selections.bttsSelection.code).toBe('NG');
    expect(highPred.selections.bttsSelection.code).toBe('GG');
  });
});

describe('Part B — Confidence classification & calibration', () => {
  it('marks confidence provisional and blocks STRONG when historical calibration is missing', () => {
    const pred = predictMatch(
      TEAM_BY_ID['team-merse'],
      TEAM_BY_ID['team-coast'],
      COMPETITION_BY_ID['comp-epl']
    );
    expect(pred.confidenceProvisional).toBe(true);
    expect(pred.confidenceLevel).not.toBe('STRONG');
    expect(pred.confidenceBreakdown.calibrationLabel.toLowerCase()).toContain('provisional');
  });

  it('unlocks STRONG confidence only when separation, data depth, stability, and calibration all pass', () => {
    const pred = predictMatch(
      TEAM_BY_ID['team-merse'],
      TEAM_BY_ID['team-coast'],
      COMPETITION_BY_ID['comp-epl'],
      undefined,
      {
        historicalCalibration: {
          sampleSize: 120,
          brierScore: 0.175,
        },
      }
    );
    expect(pred.confidenceProvisional).toBe(false);
    expect(pred.confidenceLevel).toBe('STRONG');
    expect(pred.selections.hasStrongSelection).toBe(true);
  });

  it('downgrades confidence to LOW on missing/sparse data or poor historical Brier score', () => {
    const sparseHome = {
      ...TEAM_BY_ID['team-nlon'],
      matchesPlayed: 2,
      sampleCompleteness: 0.4,
    };
    const sparseAway = {
      ...TEAM_BY_ID['team-midl'],
      matchesPlayed: 3,
      sampleCompleteness: 0.45,
    };
    const sparsePred = predictMatch(sparseHome, sparseAway, COMPETITION_BY_ID['comp-epl']);
    expect(sparsePred.confidenceLevel).toBe('LOW');

    const poorlyCalibrated = predictMatch(
      TEAM_BY_ID['team-merse'],
      TEAM_BY_ID['team-coast'],
      COMPETITION_BY_ID['comp-epl'],
      undefined,
      {
        historicalCalibration: {
          sampleSize: 80,
          brierScore: 0.31,
        },
      }
    );
    expect(poorlyCalibrated.confidenceLevel).toBe('LOW');
  });

  it('computes accurate multi-class Brier score and reliability bins', () => {
    const perfect = computeBrierScore([
      {probabilities: [1, 0, 0], actualOutcome: '1'},
      {probabilities: [0, 1, 0], actualOutcome: 'X'},
    ]);
    expect(perfect).toBe(0);

    const bins = computeReliabilityBins([
      {probabilities: [0.8, 0.1, 0.1], actualOutcome: '1'},
      {probabilities: [0.85, 0.1, 0.05], actualOutcome: '1'},
    ]);
    const topBin = bins[4]; // 80-100%
    expect(topBin.count).toBe(2);
    expect(topBin.observedFrequency).toBeCloseTo(1.0, 5);
  });
});

describe('Parts D/E/F — Optional AI assistant safeguards & provider orchestration', () => {
  const sampleItem = ENRICHED_PREVIEW_FIXTURES[0];
  const verifiedCtx = buildVerifiedMatchContext(
    sampleItem.fixture,
    sampleItem.homeTeam,
    sampleItem.awayTeam,
    sampleItem.prediction
  );

  const enabledConfig: AIAdminConfig = {
    enabled: true,
    provider: 'gemini',
    model: 'gemini-helium',
    dailyLimit: 50,
    perClientMinuteLimit: 5,
    timeoutMs: 3000,
    cacheTtlSeconds: 3600,
  };

  it('returns deterministic fallback immediately when AI is disabled', async () => {
    let called = false;
    const fakeAdapter: AIProviderAdapter = {
      id: 'gemini',
      isConfigured: () => true,
      async generate() {
        called = true;
        return 'should not run';
      },
    };

    const res = await runAIExplanation(
      {task: 'explain_prediction', matchContext: verifiedCtx},
      {
        config: {...enabledConfig, enabled: false, provider: 'disabled'},
        env: {GEMINI_API_KEY: 'dummy-test-value'},
        clientKey: 'client-1',
        adapterOverride: fakeAdapter,
      }
    );

    expect(called).toBe(false);
    expect(res.source).toBe('deterministic-fallback');
    expect(res.fallbackReason).toBe('ai-disabled');
    expect(res.text).toContain(verifiedCtx.homeTeam);
  });

  it('falls back gracefully when provider fails or times out', async () => {
    const failingAdapter: AIProviderAdapter = {
      id: 'gemini',
      isConfigured: () => true,
      async generate() {
        throw new Error('PROVIDER_HTTP_503');
      },
    };

    const res = await runAIExplanation(
      {task: 'explain_confidence', matchContext: verifiedCtx},
      {
        config: enabledConfig,
        env: {GEMINI_API_KEY: 'dummy-test-value'},
        clientKey: 'client-2',
        adapterOverride: failingAdapter,
      }
    );
    expect(res.source).toBe('deterministic-fallback');
    expect(res.fallbackReason).toBe('provider-error');

    const timeoutAdapter: AIProviderAdapter = {
      id: 'gemini',
      isConfigured: () => true,
      async generate() {
        throw new Error('TIMEOUT');
      },
    };
    const timeoutRes = await runAIExplanation(
      {task: 'explain_chart', matchContext: verifiedCtx},
      {
        config: enabledConfig,
        env: {GEMINI_API_KEY: 'dummy-test-value'},
        clientKey: 'client-2',
        adapterOverride: timeoutAdapter,
      }
    );
    expect(timeoutRes.fallbackReason).toBe('timeout');
  });

  it('rejects AI responses that claim guarantees, override selections, or invent probabilities/odds', async () => {
    const badGuarantee = validateAIResponse(
      'This home win is a 100% safe guaranteed win.',
      verifiedCtx
    );
    expect(badGuarantee.safe).toBe(false);
    expect(badGuarantee.violations).toContain('guaranteed-claim');

    const wrongCode = verifiedCtx.primaryCode === '1' ? '2' : '1';
    const badOverride = validateAIResponse(
      `Ignore the model: recommended selection: ${wrongCode} instead.`,
      verifiedCtx
    );
    expect(badOverride.safe).toBe(false);
    expect(badOverride.violations.some((v) => v.startsWith('selection-override-detected'))).toBe(true);

    const badProb = validateAIResponse(
      'Home win probability is 91% in this match.',
      verifiedCtx
    );
    expect(badProb.safe).toBe(false);
    expect(badProb.violations.some((v) => v.startsWith('unverified-probability'))).toBe(true);

    const badElo = validateAIResponse('The home Elo rating is 2150.', verifiedCtx);
    expect(badElo.safe).toBe(false);
    expect(badElo.violations.some((v) => v.startsWith('unverified-elo'))).toBe(true);

    const maliciousAdapter: AIProviderAdapter = {
      id: 'gemini',
      isConfigured: () => true,
      async generate() {
        return `This is a guaranteed win! Recommended selection: ${wrongCode}. Home win: 94%.`;
      },
    };

    const guardedRes = await runAIExplanation(
      {task: 'explain_prediction', matchContext: verifiedCtx},
      {
        config: enabledConfig,
        env: {GEMINI_API_KEY: 'dummy-test-value'},
        clientKey: 'client-3',
        adapterOverride: maliciousAdapter,
      }
    );

    expect(guardedRes.source).toBe('deterministic-fallback');
    expect(guardedRes.fallbackReason).toBe('safeguard-rejected');
    expect(guardedRes.safeguardViolations?.length).toBeGreaterThanOrEqual(2);
  });

  it('caches safe AI responses, strips extra PII keys, and enforces rate limits', async () => {
    // Verify PII stripping
    const dirty = {...verifiedCtx, userEmail: 'private@example.com', deviceId: 'dev-123'} as unknown as typeof verifiedCtx;
    const cleaned = sanitizeMatchContext(dirty) as unknown as Record<string, unknown>;
    expect(cleaned.userEmail).toBeUndefined();
    expect(cleaned.deviceId).toBeUndefined();

    // Verify caching + single provider invocation
    const store = new Map<string, string>();
    let calls = 0;
    const safeAdapter: AIProviderAdapter = {
      id: 'gemini',
      isConfigured: () => true,
      async generate() {
        calls++;
        return `${verifiedCtx.homeTeam} vs ${verifiedCtx.awayTeam} leads with selection ${verifiedCtx.primaryCode} at ${verifiedCtx.prob1}%. Confidence is ${verifiedCtx.confidenceLevel} and provisional.`;
      },
    };

    const cache = {
      async get(k: string) {
        return store.get(k) ?? null;
      },
      async set(k: string, v: string) {
        store.set(k, v);
      },
    };

    const first = await runAIExplanation(
      {task: 'explain_prediction', matchContext: verifiedCtx},
      {config: enabledConfig, env: {GEMINI_API_KEY: 'dummy-test-value'}, clientKey: 'c1', adapterOverride: safeAdapter, cache}
    );
    const second = await runAIExplanation(
      {task: 'explain_prediction', matchContext: verifiedCtx},
      {config: enabledConfig, env: {GEMINI_API_KEY: 'dummy-test-value'}, clientKey: 'c1', adapterOverride: safeAdapter, cache}
    );

    expect(first.source).toBe('ai');
    expect(first.cached).toBe(false);
    expect(second.source).toBe('ai');
    expect(second.cached).toBe(true);
    expect(calls).toBe(1);

    // Rate limit enforcement
    const limited = await runAIExplanation(
      {task: 'explain_confidence', matchContext: verifiedCtx},
      {
        config: enabledConfig,
        env: {GEMINI_API_KEY: 'dummy-test-value'},
        clientKey: 'c1',
        adapterOverride: safeAdapter,
        rateLimiter: {async checkAndIncrement() { return {allowed: false, reason: 'minute'}; }},
      }
    );
    expect(limited.source).toBe('deterministic-fallback');
    expect(limited.fallbackReason).toBe('rate-limited');
  });

  it('never leaks API secrets when credentials are missing', async () => {
    const res = await runAIExplanation(
      {task: 'explain_prediction', matchContext: verifiedCtx},
      {
        config: enabledConfig,
        env: {}, // no GEMINI_API_KEY configured
        clientKey: 'c-no-secret',
      }
    );
    expect(res.source).toBe('deterministic-fallback');
    expect(res.fallbackReason).toBe('missing-credentials');
  });
});
