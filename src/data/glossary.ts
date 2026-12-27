import type {GlossaryEntry} from '../types/football';

export const GLOSSARY_ENTRIES: GlossaryEntry[] = [
  {
    id: 'match-winner',
    term: 'Match Winner (1X2)',
    shortLabel: '1X2',
    category: 'Core Markets',
    beginnerDefinition:
      'Predicts the full-time 90-minute outcome: 1 means the home team wins, X means a draw, and 2 means the away team wins.',
    simpleExample:
      'If a match finishes 2–1 to the home side, "1" is the winning outcome. Extra time and penalty shootouts do not count.',
    analystNote:
      'Good Predictor derives 1X2 probabilities by blending the Elo three-way estimate with the normalized sum of upper, diagonal, and lower cells in the Poisson scoreline matrix.',
  },
  {
    id: 'draw-probability',
    term: 'Draw Probability',
    shortLabel: 'Draw (X)',
    category: 'Core Markets',
    beginnerDefinition:
      'The estimated chance that both teams finish level after regular time and stoppage time (for example 0–0, 1–1, or 2–2).',
    simpleExample:
      'A 28% draw probability means that in 100 comparable matches, roughly 28 would end tied.',
    analystNote:
      'Draw probability rises when expected goals are low and team Elo ratings are closely matched; Dixon-Coles adjustment refines 0–0 and 1–1 likelihood.',
  },
  {
    id: 'double-chance',
    term: 'Double Chance (1X, 12, X2)',
    shortLabel: 'Double Chance',
    category: 'Core Markets',
    beginnerDefinition:
      'Covers two of the three possible outcomes in a single pick, increasing likelihood at the cost of lower odds.',
    simpleExample:
      '1X covers Home Win OR Draw. X2 covers Draw OR Away Win. 12 covers either team winning (no draw).',
    analystNote:
      'Mathematically equal to the sum of two mutually exclusive 1X2 outcomes: P(1X) = P(H) + P(D).',
  },
  {
    id: 'over-15',
    term: 'Over 1.5 Goals',
    shortLabel: 'Over 1.5',
    category: 'Goals Markets',
    beginnerDefinition:
      'Means the combined total goals scored by both teams is 2 or more (1–1, 2–0, 3–1, etc.).',
    simpleExample:
      'If a game ends 2–0, total goals = 2, so Over 1.5 lands. A 0–0, 1–0, or 0–1 result finishes Under 1.5.',
    analystNote:
      'Calculated as 1 - [P(0,0) + P(1,0) + P(0,1)] directly from the bivariate goal matrix.',
  },
  {
    id: 'under-25',
    term: 'Under 2.5 Goals',
    shortLabel: 'Under 2.5',
    category: 'Goals Markets',
    beginnerDefinition:
      'Means the combined total goals scored by both teams is 2 or fewer (0–0, 1–0, 0–1, 2–0, 1–1, or 0–2).',
    simpleExample:
      'A 1–1 draw has 2 total goals, so Under 2.5 succeeds. A 2–1 match has 3 goals, which is Over 2.5.',
    analystNote:
      'Because goals are integers, the ".5" half-goal line removes push/tie ambiguity. P(Under 2.5) sums every matrix cell where h + a <= 2.',
  },
  {
    id: 'over-25',
    term: 'Over 2.5 Goals',
    shortLabel: 'Over 2.5',
    category: 'Goals Markets',
    beginnerDefinition:
      'Means at least 3 total goals are scored by both teams combined during normal time.',
    simpleExample:
      'Scorelines like 2–1, 3–0, or 2–2 all qualify as Over 2.5 goals.',
    analystNote:
      'Exact complement of Under 2.5: P(Over 2.5) = 1 - P(Under 2.5).',
  },
  {
    id: 'btts',
    term: 'Both Teams To Score (BTTS — GG / NG)',
    shortLabel: 'GG / NG',
    category: 'Goals Markets',
    beginnerDefinition:
      'Asks whether both teams score at least 1 goal each: GG (Goal-Goal / Yes) means both score; NG (No Goal / No) means at least one team fails to score.',
    simpleExample:
      'GG succeeds on 1–1, 2–1, or 3–2. NG succeeds on 0–0, 1–0, or 3–0 because at least one side stays on zero.',
    analystNote:
      'Derived strictly from summing Poisson/Dixon-Coles scoreline matrix cells where homeGoals >= 1 AND awayGoals >= 1 (never from Elo alone).',
  },
  {
    id: 'correct-score',
    term: 'Correct Score Probability',
    shortLabel: 'Correct Score',
    category: 'Goals Markets',
    beginnerDefinition:
      'Shows the estimated chance of exact final scorelines such as 1–0, 1–1, or 2–1.',
    simpleExample:
      'Even the single most likely scoreline in football rarely exceeds 12–15%, showing how wide real score variation is.',
    analystNote:
      'Read directly from normalized Poisson + Dixon-Coles matrix cells M[h][a].',
  },
  {
    id: 'xg',
    term: 'Expected Goals (xG)',
    shortLabel: 'xG',
    category: 'Statistical Concepts',
    beginnerDefinition:
      'Measures the quality of scoring chances a team creates or allows, rather than only looking at final goals scored.',
    simpleExample:
      'A close-range open shot might be worth 0.45 xG (scored about 45% of the time), while a speculative 30-yard strike may be 0.03 xG.',
    analystNote:
      'Blended with competition-normalized attack/defense strength multipliers to estimate team goal rates (lambda home & lambda away).',
  },
  {
    id: 'elo-rating',
    term: 'Elo Rating',
    shortLabel: 'Elo',
    category: 'Statistical Concepts',
    beginnerDefinition:
      'A numerical strength score that goes up when a team outperforms expectations and drops after disappointing results.',
    simpleExample:
      'A club rated 1780 playing a club rated 1640 carries a meaningful underlying strength advantage, plus home-field adjustment.',
    analystNote:
      'Uses standard logistic expectancy: E = 1 / (1 + 10^(-(R_h + H_adv - R_a) / 400)).',
  },
  {
    id: 'poisson-distribution',
    term: 'Poisson Goal Distribution',
    shortLabel: 'Poisson',
    category: 'Statistical Concepts',
    beginnerDefinition:
      'A mathematical formula that turns a team’s average expected goals into probabilities for scoring 0, 1, 2, 3, or more goals.',
    simpleExample:
      'If a team averages 1.6 expected goals, Poisson calculates the exact likelihood of them being held to 0, scoring 1, scoring 2, etc.',
    analystNote:
      'P(k; lambda) = (lambda^k * e^(-lambda)) / k!, adjusted for low-score dependence with Dixon-Coles tau.',
  },
  {
    id: 'probability-vs-confidence',
    term: 'Probability vs. Confidence',
    shortLabel: 'Confidence',
    category: 'Risk & Odds',
    beginnerDefinition:
      'Probability is HOW LIKELY an outcome is to occur. Confidence is HOW RELIABLE the underlying estimate is based on data completeness and model agreement.',
    simpleExample:
      'A match can have 48% win probability with High confidence (models agree and data is rich), or 65% probability with Low confidence (limited data or conflicting signals).',
    analystNote:
      'Confidence integrates sample completeness, Elo vs. Poisson total variation distance, and normalized Shannon entropy sharpness.',
  },
  {
    id: 'odds-and-implied',
    term: 'Decimal Odds & Implied Probability',
    shortLabel: 'Odds',
    category: 'Risk & Odds',
    beginnerDefinition:
      'Decimal odds show total payout per 1 unit staked (including the stake). You can convert odds into probability by calculating 1 ÷ Odds.',
    simpleExample:
      'Odds of 2.00 imply a 50% probability (1 / 2.00). Odds of 4.00 imply a 25% probability (1 / 4.00).',
    analystNote:
      'Fair odds equal 1 / P_model without bookmaker overround (margin).',
  },
  {
    id: 'expected-value',
    term: 'Expected Value / Statistical Edge',
    shortLabel: 'Edge (EV)',
    category: 'Risk & Odds',
    beginnerDefinition:
      'Compares the model’s estimated probability against the odds on offer. Positive edge means the odds imply a lower chance than the model estimates.',
    simpleExample:
      'If model probability is 55% (fair odds 1.82) and available odds are 2.00, the mathematical edge is (0.55 × 2.00) − 1 = +10.0%.',
    analystNote:
      'Positive theoretical edge depends entirely on model accuracy and calibration; it does not eliminate short-term variance.',
  },
  {
    id: 'no-guarantee',
    term: 'Why High Probability Never Guarantees a Result',
    shortLabel: 'Variance',
    category: 'Risk & Odds',
    beginnerDefinition:
      'Football is a low-scoring sport. Even a 75% win probability means the favorite fails to win roughly 1 out of every 4 times.',
    simpleExample:
      'Red cards, deflections, penalties, goalkeeper performance, and finishing variance can reverse strong statistical advantages in a single 90-minute game.',
    analystNote:
      'Model quality is evaluated over hundreds of fixtures using proper scoring rules (Brier Score and Log Loss), never single-match outcomes.',
  },
];

export const GLOSSARY_BY_ID = Object.fromEntries(
  GLOSSARY_ENTRIES.map((entry) => [entry.id, entry])
) as Record<string, GlossaryEntry>;
