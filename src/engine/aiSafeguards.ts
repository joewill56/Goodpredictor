import type {
  AIExplanationRequest,
  VerifiedMatchContext,
} from '../../src/types/ai';

// Pure deterministic non-AI explanation generator & strict AI response validator.
// Zero randomness. Zero external API calls.

export const AI_DISCLAIMER =
  'Explanations reflect only outputs from the mathematical Elo/Poisson/Dixon-Coles engine. Statistical probabilities never guarantee a match outcome.';

const BANNED_CERTAINTY_PATTERNS: Array<{label: string; pattern: RegExp}> = [
  {label: 'guaranteed-claim', pattern: /\b(guaranteed|guarantee win|100%\s*safe|100%\s*certain|certain to win|cannot lose|risk[- ]free|sure\s*odds|sure\s*win|banker|lock\s*of\s*the\s*day)\b/i},
];

export function sanitizeMatchContext(ctx: VerifiedMatchContext): VerifiedMatchContext {
  // Strip any unexpected extra keys so no personal user data is ever forwarded to AI providers.
  return {
    fixtureId: String(ctx.fixtureId),
    homeTeam: String(ctx.homeTeam).slice(0, 80),
    awayTeam: String(ctx.awayTeam).slice(0, 80),
    competition: String(ctx.competition).slice(0, 100),
    isPreview: Boolean(ctx.isPreview),
    eloHome: Number(ctx.eloHome),
    eloAway: Number(ctx.eloAway),
    lambdaHome: Number(ctx.lambdaHome),
    lambdaAway: Number(ctx.lambdaAway),
    prob1: Number(ctx.prob1),
    probX: Number(ctx.probX),
    prob2: Number(ctx.prob2),
    prob1X: Number(ctx.prob1X),
    probX2: Number(ctx.probX2),
    prob12: Number(ctx.prob12),
    probGG: Number(ctx.probGG),
    probNG: Number(ctx.probNG),
    probOver15: Number(ctx.probOver15),
    probOver25: Number(ctx.probOver25),
    probUnder25: Number(ctx.probUnder25),
    primaryCode: ctx.primaryCode,
    primaryDescription: String(ctx.primaryDescription).slice(0, 60),
    bestDoubleChanceCode: ctx.bestDoubleChanceCode,
    bttsCode: ctx.bttsCode,
    topScoreline: String(ctx.topScoreline).slice(0, 16),
    confidenceLevel: ctx.confidenceLevel,
    confidenceScore: Number(ctx.confidenceScore),
    confidenceProvisional: Boolean(ctx.confidenceProvisional),
    riskFactors: Array.isArray(ctx.riskFactors)
      ? ctx.riskFactors.slice(0, 6).map((r) => String(r).slice(0, 220))
      : [],
    hasStrongSelection: Boolean(ctx.hasStrongSelection),
    fairOddsHome: Number(ctx.fairOddsHome),
    fairOddsDraw: Number(ctx.fairOddsDraw),
    fairOddsAway: Number(ctx.fairOddsAway),
    marketOdds: ctx.marketOdds
      ? {
          home: ctx.marketOdds.home,
          draw: ctx.marketOdds.draw,
          away: ctx.marketOdds.away,
        }
      : undefined,
    calibrationSampleSize: Number(ctx.calibrationSampleSize),
    brierScore: ctx.brierScore === null ? null : Number(ctx.brierScore),
  };
}

export function buildSystemPrompt(): string {
  return [
    'You are an optional explanation assistant inside Good Predictor, a mathematical football analytics platform.',
    'STRICT RULES:',
    '1. You must ONLY explain the exact verified statistical data supplied in the user message.',
    '2. NEVER invent, alter, recalculate, or override probabilities, Elo ratings, expected goals (xG), odds, team stats, or selection codes (1, X, 2, 1X, X2, 12, GG, NG).',
    '3. NEVER claim that any match outcome is guaranteed, certain, sure, safe, or risk-free.',
    '4. Always distinguish probability (how likely an outcome is) from confidence (how reliable the estimate is).',
    '5. If historical calibration data is insufficient (provisional), mention that explicitly.',
    '6. Keep explanations concise, objective, and easy to read (max 180 words).',
    '7. If asked for missing data (injuries, lineups, historical accuracy not supplied), explicitly state that data is not available.',
  ].join('\n');
}

export function buildUserPrompt(request: AIExplanationRequest): string {
  const safeQuestion = (request.question ?? '').trim().slice(0, 400);
  const parts: string[] = [`Task: ${request.task}`];

  if (request.termName) {
    parts.push(`Term: ${request.termName.slice(0, 80)}`);
  }
  if (request.termDefinition) {
    parts.push(`Reference Definition: ${request.termDefinition.slice(0, 400)}`);
  }
  if (request.matchContext) {
    parts.push(
      `Verified Mathematical Data (DO NOT MODIFY):\n${JSON.stringify(
        sanitizeMatchContext(request.matchContext),
        null,
        2
      )}`
    );
  }
  if (safeQuestion) {
    parts.push(`User Question: ${safeQuestion}`);
  }
  return parts.join('\n\n');
}

export interface OutputValidationResult {
  safe: boolean;
  violations: string[];
}

export function validateAIResponse(
  rawText: string,
  matchContext?: VerifiedMatchContext
): OutputValidationResult {
  const violations: string[] = [];
  const text = (rawText ?? '').trim();

  if (!text) {
    return {safe: false, violations: ['empty-response']};
  }
  if (text.length > 3500) {
    violations.push('response-too-long');
  }

  for (const rule of BANNED_CERTAINTY_PATTERNS) {
    if (rule.pattern.test(text)) {
      violations.push(rule.label);
    }
  }

  if (matchContext) {
    // 1. Detect explicit main prediction code override attempts
    const overrideMatch = text.match(
      /(?:main\s+prediction|recommended\s+selection|override\s+selection|pick\s+is|select(?:ion)?\s+should\s+be)\s*[:\-]?\s*\b(1X|X2|12|1|X|2|GG|NG)\b/i
    );
    if (overrideMatch) {
      const claimed = overrideMatch[1].toUpperCase();
      const allowedCodes = new Set([
        matchContext.primaryCode,
        matchContext.bestDoubleChanceCode,
        matchContext.bttsCode,
      ]);
      if (!allowedCodes.has(claimed as never)) {
        violations.push(`selection-override-detected:${claimed}`);
      }
    }

    // 2. Detect explicit fabricated 1X2 percentages that do not match any verified statistic
    const allowedNumbers = [
      matchContext.prob1,
      matchContext.probX,
      matchContext.prob2,
      matchContext.prob1X,
      matchContext.probX2,
      matchContext.prob12,
      matchContext.probGG,
      matchContext.probNG,
      matchContext.probOver15,
      matchContext.probOver25,
      matchContext.probUnder25,
      matchContext.confidenceScore,
      matchContext.eloHome,
      matchContext.eloAway,
      100,
      0,
    ];

    // Check contextual percentage mentions (e.g. "home win: 78%", "draw probability of 42%")
    const pctRegex =
      /(?:home(?:\s+win)?|draw|away(?:\s+win)?|btts|gg|ng|over\s*2\.5|under\s*2\.5|over\s*1\.5|double\s*chance|1x|x2|12)\D{0,20}?(\d{1,3}(?:\.\d+)?)\s*%/gi;
    let m: RegExpExecArray | null;
    while ((m = pctRegex.exec(text)) !== null) {
      const num = parseFloat(m[1]);
      if (!Number.isNaN(num)) {
        const matchesSupplied = allowedNumbers.some((ref) => Math.abs(ref - num) <= 1.5);
        if (!matchesSupplied) {
          violations.push(`unverified-probability:${num}%`);
        }
      }
    }

    // 3. Detect explicit invented Elo or odds override claims
    const eloOverride = /(?:home|away)\s+elo\D{0,12}(\d{3,4})/gi;
    let em: RegExpExecArray | null;
    while ((em = eloOverride.exec(text)) !== null) {
      const claimedElo = parseInt(em[1], 10);
      if (
        Math.abs(claimedElo - matchContext.eloHome) > 2 &&
        Math.abs(claimedElo - matchContext.eloAway) > 2
      ) {
        violations.push(`unverified-elo:${claimedElo}`);
      }
    }

    const oddsOverride = /\b(?:bookmaker|implied|fair|market)\s+odds\D{0,12}(\d+\.\d{1,2})/gi;
    let om: RegExpExecArray | null;
    while ((om = oddsOverride.exec(text)) !== null) {
      const claimedOdds = parseFloat(om[1]);
      const suppliedOdds = [
        matchContext.fairOddsHome,
        matchContext.fairOddsDraw,
        matchContext.fairOddsAway,
        matchContext.marketOdds?.home,
        matchContext.marketOdds?.draw,
        matchContext.marketOdds?.away,
      ].filter((v): v is number => typeof v === 'number');
      if (
        suppliedOdds.length > 0 &&
        !suppliedOdds.some((ref) => Math.abs(ref - claimedOdds) <= 0.05)
      ) {
        violations.push(`unverified-odds:${claimedOdds}`);
      }
    }
  }

  return {
    safe: violations.length === 0,
    violations,
  };
}

export function createDeterministicFallback(request: AIExplanationRequest): string {
  if (request.task === 'explain_term' && request.termName) {
    return `${request.termName}: ${
      request.termDefinition ?? 'Refer to the built-in Good Predictor terminology glossary for the exact definition and mathematical basis.'
    }`;
  }

  const ctx = request.matchContext;
  if (!ctx) {
    return 'No verified match dataset was supplied. Good Predictor generates explanations strictly from mathematical outputs (Elo ratings, expected goals, Poisson distributions, and Brier calibration metrics).';
  }

  const provisionalNote = ctx.confidenceProvisional
    ? ` Confidence is currently provisional (${ctx.calibrationSampleSize} historical matches evaluated).`
    : ctx.brierScore !== null
      ? ` Historical Brier score is ${ctx.brierScore.toFixed(3)} across ${ctx.calibrationSampleSize} matches.`
      : '';

  switch (request.task) {
    case 'explain_confidence':
      return `${ctx.homeTeam} vs ${ctx.awayTeam} carries ${ctx.confidenceLevel} confidence (index ${ctx.confidenceScore}/100), which is distinct from win probability (${ctx.prob1.toFixed(1)}% / ${ctx.probX.toFixed(1)}% / ${ctx.prob2.toFixed(1)}%). Confidence measures outcome separation, sample completeness, Elo-vs-Poisson stability, and historical calibration.${provisionalNote}`;

    case 'explain_chart':
      return `The Poisson goal distribution uses λ=${ctx.lambdaHome.toFixed(2)} for ${ctx.homeTeam} and λ=${ctx.lambdaAway.toFixed(2)} for ${ctx.awayTeam}, making ${ctx.topScoreline} the single most frequent exact scoreline. Over 2.5 goals stands at ${ctx.probOver25.toFixed(1)}%, while BTTS ${ctx.bttsCode} leads goal-exchange odds (${(ctx.bttsCode === 'GG' ? ctx.probGG : ctx.probNG).toFixed(1)}%).`;

    case 'interpret_history':
      return ctx.calibrationSampleSize > 0 && ctx.brierScore !== null
        ? `Historical evaluation covers ${ctx.calibrationSampleSize} matches with a multi-class Brier score of ${ctx.brierScore.toFixed(3)} (lower indicates better probability calibration).`
        : 'Historical calibration data has not been imported yet (0 evaluated matches). Predictions remain provisional until verified past matches are backfilled in Phase 2.';

    case 'match_report':
    case 'explain_prediction':
    case 'question':
    default: {
      const topBttsProb = ctx.bttsCode === 'GG' ? ctx.probGG : ctx.probNG;
      const topDcProb =
        ctx.bestDoubleChanceCode === '1X'
          ? ctx.prob1X
          : ctx.bestDoubleChanceCode === 'X2'
            ? ctx.probX2
            : ctx.prob12;
      return `Verified summary for ${ctx.homeTeam} vs ${ctx.awayTeam} (${ctx.competition}): Main 1X2 selection is ${ctx.primaryCode} (${ctx.primaryDescription}) at ${
        ctx.primaryCode === '1'
          ? ctx.prob1.toFixed(1)
          : ctx.primaryCode === 'X'
            ? ctx.probX.toFixed(1)
            : ctx.prob2.toFixed(1)
      }% with ${ctx.confidenceLevel} confidence (${ctx.confidenceScore}/100). Best double chance is ${ctx.bestDoubleChanceCode} (${topDcProb.toFixed(1)}%) and goal-model BTTS lean is ${ctx.bttsCode} (${topBttsProb.toFixed(1)}%). Expected goals: ${ctx.lambdaHome.toFixed(2)} vs ${ctx.lambdaAway.toFixed(2)}. Fair odds: 1 = ${ctx.fairOddsHome.toFixed(2)}, X = ${ctx.fairOddsDraw.toFixed(2)}, 2 = ${ctx.fairOddsAway.toFixed(2)}.${provisionalNote} Primary risk: ${ctx.riskFactors[0] ?? 'Normal match variance applies.'}`;
    }
  }
}
