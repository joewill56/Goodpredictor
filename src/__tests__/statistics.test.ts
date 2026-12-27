import {describe, expect, it} from 'vitest';
import {GLOSSARY_ENTRIES} from '../data/glossary';
import {COMPETITION_BY_ID, ENRICHED_PREVIEW_FIXTURES, TEAM_BY_ID} from '../data/previewFixtures';
import {
  buildScorelineMatrix,
  computeEloThreeWay,
  isValidLicenseCode,
  poissonPmf,
  predictMatch,
} from '../engine/statistics';
import {
  isValidLicenseCodeFormat,
  sha256Hex,
  signToken,
  timingSafeEqualHex,
  verifyToken,
} from '../../workers/auth';

describe('Good Predictor deterministic statistical engine', () => {
  it('computes accurate Poisson PMF values', () => {
    expect(poissonPmf(0, 0)).toBe(1);
    expect(poissonPmf(0, 1.5)).toBeCloseTo(Math.exp(-1.5), 8);
    expect(poissonPmf(2, 1.5)).toBeCloseTo(((1.5 * 1.5) * Math.exp(-1.5)) / 2, 8);
  });

  it('normalizes the Dixon-Coles adjusted scoreline matrix to 1.0', () => {
    const matrix = buildScorelineMatrix(1.8, 1.15, 7, -0.06);
    const total = matrix.flat().reduce((acc, p) => acc + p, 0);
    expect(total).toBeCloseTo(1.0, 8);
  });

  it('gives home team an edge when Elo ratings are equal due to home advantage', () => {
    const res = computeEloThreeWay(1700, 1700, 65);
    expect(res.home).toBeGreaterThan(res.away);
    expect(res.home + res.draw + res.away).toBeCloseTo(1.0, 8);
  });

  it('produces mathematically consistent 1X2, double chance, O/U, and BTTS probabilities', () => {
    const home = TEAM_BY_ID['team-nlon'];
    const away = TEAM_BY_ID['team-midl'];
    const comp = COMPETITION_BY_ID['comp-epl'];
    const pred = predictMatch(home, away, comp);

    expect(pred.probHomeWin + pred.probDraw + pred.probAwayWin).toBeCloseTo(1.0, 8);
    expect(pred.doubleChance.homeOrDraw).toBeCloseTo(pred.probHomeWin + pred.probDraw, 8);
    expect(pred.doubleChance.homeOrAway).toBeCloseTo(pred.probHomeWin + pred.probAwayWin, 8);
    expect(pred.doubleChance.drawOrAway).toBeCloseTo(pred.probDraw + pred.probAwayWin, 8);
    expect(pred.totals.over15 + pred.totals.under15).toBeCloseTo(1.0, 8);
    expect(pred.totals.over25 + pred.totals.under25).toBeCloseTo(1.0, 8);
    expect(pred.btts.yes + pred.btts.no).toBeCloseTo(1.0, 8);
    expect(pred.confidenceScore).toBeGreaterThanOrEqual(15);
    expect(pred.confidenceScore).toBeLessThanOrEqual(92);
  });

  it('is strictly deterministic (no randomness across repeated invocations)', () => {
    const home = TEAM_BY_ID['team-mil'];
    const away = TEAM_BY_ID['team-tur'];
    const comp = COMPETITION_BY_ID['comp-ita'];
    const a = predictMatch(home, away, comp);
    const b = predictMatch(home, away, comp);
    expect(a.probHomeWin).toBe(b.probHomeWin);
    expect(a.probDraw).toBe(b.probDraw);
    expect(a.confidenceScore).toBe(b.confidenceScore);
    expect(a.topScorelines[0].label).toBe(b.topScorelines[0].label);
  });

  it('never uses prohibited guaranteed-win language in generated explanations', () => {
    const banned = /guaranteed win|sure odds|100% safe bet|100% guaranteed/i;
    for (const item of ENRICHED_PREVIEW_FIXTURES) {
      expect(item.prediction.simpleExplanation).not.toMatch(banned);
      expect(item.prediction.riskFactors.join(' ')).not.toMatch(banned);
    }
  });
});

describe('Beginner glossary & license format validation', () => {
  it('covers all essential beginner betting and risk terms', () => {
    const ids = GLOSSARY_ENTRIES.map((e) => e.id);
    expect(ids).toContain('match-winner');
    expect(ids).toContain('double-chance');
    expect(ids).toContain('over-15');
    expect(ids).toContain('under-25');
    expect(ids).toContain('btts');
    expect(ids).toContain('probability-vs-confidence');
    expect(ids).toContain('odds-and-implied');
    expect(ids).toContain('no-guarantee');
  });

  it('validates GP- (and legacy WILL-) license code formats consistently across client and Worker', () => {
    const valid = ['GP-ABCD-1234-EFGH', 'gp-99aa-00bb-cc11', 'WILL-ABCD-1234-EFGH', 'will-99aa-00bb-cc11'];
    const invalid = ['PRO-ABCD-1234-EFGH', 'GP-123-456-789', 'WILL-ABCD-1234', ''];

    for (const code of valid) {
      expect(isValidLicenseCode(code)).toBe(true);
      expect(isValidLicenseCodeFormat(code)).toBe(true);
    }
    for (const code of invalid) {
      expect(isValidLicenseCode(code)).toBe(false);
      expect(isValidLicenseCodeFormat(code)).toBe(false);
    }
  });
});

describe('Cloudflare Worker Web Crypto helpers', () => {
  it('hashes consistently and verifies HMAC bearer tokens', async () => {
    const h1 = await sha256Hex('GP-TEST-0001-AAAA');
    const h2 = await sha256Hex('GP-TEST-0001-AAAA');
    expect(timingSafeEqualHex(h1, h2)).toBe(true);
    expect(timingSafeEqualHex(h1, await sha256Hex('GP-TEST-0001-AAAB'))).toBe(false);

    const secret = 'unit-test-signing-key-value';
    const token = await signToken(
      {role: 'admin', sub: 'adm-1', exp: Math.floor(Date.now() / 1000) + 300},
      secret
    );
    const decoded = await verifyToken(token, secret);
    expect(decoded?.role).toBe('admin');
    expect(await verifyToken(token, 'wrong-secret')).toBeNull();
  });
});
