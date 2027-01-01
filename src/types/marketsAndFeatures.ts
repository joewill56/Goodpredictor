// Shared catalog of configurable subscription permissions, Odds API regions,
// and plain-language beginner + advanced explanations for every football prediction market.
// Imported safely by both Cloudflare Worker backend and React frontends.

export const ODDS_API_REGIONS = [
  {code: 'uk', label: 'UK', description: 'United Kingdom bookmakers'},
  {code: 'eu', label: 'EU', description: 'European bookmakers'},
  {code: 'us', label: 'US', description: 'United States sportsbooks'},
  {code: 'us2', label: 'US2', description: 'Additional US sportsbooks'},
  {code: 'au', label: 'AU', description: 'Australian bookmakers'},
] as const;

export type OddsApiRegionCode = (typeof ODDS_API_REGIONS)[number]['code'];

export const PREMIUM_FEATURE_CATALOG = [
  {
    key: 'advanced_mode',
    label: 'Full Advanced Mode',
    description: 'Unlock the complete statistical Advanced Mode dashboard and match overview.',
  },
  {
    key: 'elo_poisson_breakdown',
    label: 'Elo, xG & Dixon-Coles Breakdown',
    description: 'View team Elo ratings, expected goals (xG), Poisson distributions, and Dixon-Coles rho.',
  },
  {
    key: 'handicap_markets',
    label: 'Asian & European Handicaps',
    description: 'Access Asian handicap lines (-1.5 to +1.5) and 3-way European handicap probabilities.',
  },
  {
    key: 'halftime_markets',
    label: 'First-Half & Second-Half Markets',
    description: 'View HT 1X2, HT Draw, 1H Over/Under, 1H BTTS, and 2H Over/Under estimates.',
  },
  {
    key: 'ht_ft_markets',
    label: 'Half-Time / Full-Time Combinations',
    description: 'Access all 9 HT/FT combination probabilities (e.g., 1/1, X/1, 2/2).',
  },
  {
    key: 'correct_score_full',
    label: 'Full Correct Score Matrix',
    description: 'View the full 6×6 scoreline probability heatmap and top exact-score table.',
  },
  {
    key: 'extended_goal_lines',
    label: 'Extended Goal Lines (0.5–4.5)',
    description: 'Unlock Over/Under 0.5, 1.5, 2.5, 3.5, and 4.5 goal totals beyond basic previews.',
  },
  {
    key: 'team_totals_and_margin',
    label: 'Team Totals & Winning Margin',
    description: 'View individual home/away team goal totals and winning margin distributions.',
  },
  {
    key: 'bookmaker_comparison',
    label: 'Bookmaker Odds Comparison',
    description: 'Compare model probabilities against real bookmaker odds and implied probabilities.',
  },
  {
    key: 'expected_value',
    label: 'Expected Value (EV) Edge Analysis',
    description: 'Highlight where bookmaker odds differ positively or negatively from model fair odds.',
  },
  {
    key: 'expanded_explanations',
    label: 'Expanded Statistical Explanations',
    description: 'Show deeper statistical reasoning alongside beginner plain-language guides.',
  },
  {
    key: 'historical_calibration',
    label: 'Historical Calibration & Evaluation',
    description: 'Access extended Brier score, log loss, and historical reliability breakdowns.',
  },
] as const;

export type PremiumFeatureKey = (typeof PREMIUM_FEATURE_CATALOG)[number]['key'];

export type FeaturePermissionsMap = Record<PremiumFeatureKey, boolean>;

export const DEFAULT_FREE_PERMISSIONS: FeaturePermissionsMap = {
  advanced_mode: false,
  elo_poisson_breakdown: false,
  handicap_markets: false,
  halftime_markets: false,
  ht_ft_markets: false,
  correct_score_full: false,
  extended_goal_lines: false,
  team_totals_and_margin: false,
  bookmaker_comparison: false,
  expected_value: false,
  expanded_explanations: false,
  historical_calibration: false,
};

export const DEFAULT_PAID_PERMISSIONS: FeaturePermissionsMap = {
  advanced_mode: true,
  elo_poisson_breakdown: true,
  handicap_markets: true,
  halftime_markets: true,
  ht_ft_markets: true,
  correct_score_full: true,
  extended_goal_lines: true,
  team_totals_and_margin: true,
  bookmaker_comparison: true,
  expected_value: true,
  expanded_explanations: true,
  historical_calibration: true,
};

export function normalizePermissionsMap(
  raw: unknown,
  fallback: FeaturePermissionsMap = DEFAULT_FREE_PERMISSIONS
): FeaturePermissionsMap {
  const result = {...fallback};
  if (!raw || typeof raw !== 'object') return result;
  const obj = raw as Record<string, unknown>;
  for (const item of PREMIUM_FEATURE_CATALOG) {
    if (typeof obj[item.key] === 'boolean') {
      result[item.key] = obj[item.key] as boolean;
    }
  }
  return result;
}

export interface MarketExplanationTemplate {
  marketId: string;
  title: string;
  whatItMeans: string;
  whyModelUsesIt: string;
  whatCouldFail: string;
  howConfidenceApplies: string;
}

export const MARKET_EXPLANATIONS: Record<string, MarketExplanationTemplate> = {
  '1x2': {
    marketId: '1x2',
    title: 'Full-Time Result (1X2)',
    whatItMeans:
      'Predicts who wins after 90 minutes plus stoppage time: 1 = Home team win, X = Draw, 2 = Away team win.',
    whyModelUsesIt:
      'Combines long-term team strength ratings with expected scoring rates from recent attack and defense form.',
    whatCouldFail:
      'Red cards, early injuries, penalties, or clinical finishing against the run of play can quickly flip a close game.',
    howConfidenceApplies:
      'A high win percentage in a single team is still not guaranteed. Confidence reflects how strongly the inputs agree and how wide the gap is over the second-best result.',
  },
  double_chance: {
    marketId: 'double_chance',
    title: 'Double Chance (1X, X2, 12)',
    whatItMeans:
      'Covers two of the three possible match results in one selection: 1X = Home win or Draw, X2 = Draw or Away win, 12 = Either team wins (no draw).',
    whyModelUsesIt:
      'Reduces variance compared with picking a single winner, especially in tight fixtures where the draw chance is high.',
    whatCouldFail:
      'The single uncovered result happens — for example, an away upset defeats 1X, or a goalless draw defeats 12.',
    howConfidenceApplies:
      'Double chance carries higher probability because it covers two outcomes, but prices are shorter so it is not automatically good value.',
  },
  draw_no_bet: {
    marketId: 'draw_no_bet',
    title: 'Draw No Bet (DNB)',
    whatItMeans:
      'You pick either the home or away team to win. If the match finishes in a draw, the stake is refunded (neither a win nor a loss).',
    whyModelUsesIt:
      'Removes draw probability to show the relative winning strength between the two sides head-to-head.',
    whatCouldFail:
      'If the opposing team wins outright, the selection loses. Draws simply return the stake rather than producing profit.',
    howConfidenceApplies:
      'Useful when one team holds a clear strength edge, though low-scoring games still carry higher draw frequency.',
  },
  over_under: {
    marketId: 'over_under',
    title: 'Total Goals (Over / Under)',
    whatItMeans:
      'Over 2.5 means at least 3 total goals in the match. Under 2.5 means no more than 2 total goals (0, 1, or 2). The same rule applies to 0.5, 1.5, 3.5, and 4.5 lines.',
    whyModelUsesIt:
      'Derived directly from each team’s expected scoring opportunities and defensive records across simulated scorelines.',
    whatCouldFail:
      'Tactical caution, weather, goalkeeper form, or an unusually early goal opening the game can push totals past or under the line.',
    howConfidenceApplies:
      'Goal lines near the expected total hover around 50/50 and have high swing; wider gaps away from the projected total indicate clearer leans.',
  },
  btts: {
    marketId: 'btts',
    title: 'Both Teams To Score (BTTS / GG-NG)',
    whatItMeans:
      'GG (Yes) requires both teams to score at least 1 goal each. NG (No) wins if at least one team fails to score (a clean sheet or 0–0).',
    whyModelUsesIt:
      'Calculated from the probability that both teams produce at least 1 goal using attack vs defense matchup strength.',
    whatCouldFail:
      'One team dominating possession without allowing chances ruins GG; a late consolation goal or defensive error ruins NG.',
    howConfidenceApplies:
      'Even teams with strong attacking numbers produce clean sheets occasionally, so treat BTTS as a likelihood rather than a certainty.',
  },
  asian_handicap: {
    marketId: 'asian_handicap',
    title: 'Asian Handicap',
    whatItMeans:
      'Applies a virtual goal head start or deficit (such as -1.0, -0.5, +0.5, +1.5) to balance uneven teams. Whole-goal lines like -1.0 refund the stake if the margin matches the handicap exactly.',
    whyModelUsesIt:
      'Uses the full scoreline probability grid to sum winning, pushing (refund), and losing goal-difference margins.',
    whatCouldFail:
      'A favourite winning by only 1 goal loses a -1.5 handicap; late garbage-time goals frequently swing handicap outcomes.',
    howConfidenceApplies:
      'Check push/refund odds separately from win odds. Larger handicap lines demand stronger attacking separation and reliable data.',
  },
  european_handicap: {
    marketId: 'european_handicap',
    title: 'European Handicap (3-Way)',
    whatItMeans:
      'Applies a whole-goal start or deficit (such as -1, +1) with three outcomes including Handicap Draw. There is no stake refund if the adjusted score ties.',
    whyModelUsesIt:
      'Sums exact goal-margin buckets from the scoreline matrix to separate multi-goal wins from 1-goal victories.',
    whatCouldFail:
      'Winning by the exact handicap margin counts as a Handicap Draw, causing a -1 win selection to lose.',
    howConfidenceApplies:
      'More demanding than Asian Handicap because ties do not push. Treat cautiously when low-confidence signals are active.',
  },
  half_time: {
    marketId: 'half_time',
    title: 'First-Half & Second-Half Predictions',
    whatItMeans:
      'Applies strictly to either the first 45 minutes (Half-Time) or the second 45 minutes alone — never the full 90-minute combined score.',
    whyModelUsesIt:
      'Statistical model estimate using a conservative first-half scoring share (typically ~45% of full-match expected goals) and remaining share for the second half.',
    whatCouldFail:
      'Slow tactical starts, fitness drop-offs, substitutions, or stoppage-time surges can cause half-by-half scores to diverge sharply from full-match averages.',
    howConfidenceApplies:
      'These are statistical model estimates derived from full-match parameters (not direct bookmaker prices unless quoted separately), so variance is naturally higher.',
  },
  ht_ft: {
    marketId: 'ht_ft',
    title: 'Half-Time / Full-Time (HT/FT)',
    whatItMeans:
      'Combines the result at the end of the first half AND the final result after 90 minutes (for example, X/1 means Draw at half-time, Home win at full-time).',
    whyModelUsesIt:
      'Multiplies independent first-half and second-half scoreline transitions across all 9 possible combinations.',
    whatCouldFail:
      'Requiring two sequential milestones makes HT/FT far more volatile than a simple full-time pick.',
    howConfidenceApplies:
      'Individual HT/FT probabilities are usually modest; view them as scenario breakdowns rather than safe single outcomes.',
  },
  correct_score: {
    marketId: 'correct_score',
    title: 'Correct Score',
    whatItMeans:
      'Predicts the exact final scoreline (such as 1–0 or 2–1) after 90 minutes plus stoppage time.',
    whyModelUsesIt:
      'Displays the highest-likelihood cells from the full scoreline probability distribution grid.',
    whatCouldFail:
      'Even the single most likely scoreline typically occurs only 10%–14% of the time in real football matches.',
    howConfidenceApplies:
      'Never interpret the top scoreline as the expected score — it simply sits at the peak of many plausible outcomes.',
  },
  team_totals: {
    marketId: 'team_totals',
    title: 'Team Total Goals & Winning Margin',
    whatItMeans:
      'Tracks how many goals one specific team scores (e.g., Home Over 1.5 goals) or the exact goal gap separating winner and loser.',
    whyModelUsesIt:
      'Isolates each team’s individual attacking probability against the opponent’s defensive concession rate.',
    whatCouldFail:
      'A single red card or tactical parking-the-bus shift can freeze one team’s scoring output unexpectedly.',
    howConfidenceApplies:
      'Team totals can be steadier than exact scores, while exact winning margins carry high variance.',
  },
  expected_goals: {
    marketId: 'expected_goals',
    title: 'Expected Goals (xG)',
    whatItMeans:
      'A statistical estimate of the average number of goals a team would score from its typical chances against this opponent — not a guaranteed scoreline.',
    whyModelUsesIt:
      'Forms the underlying scoring rate that drives goal totals, BTTS, handicaps, and exact-score probabilities.',
    whatCouldFail:
      'Real teams can outperform or underperform xG over single matches due to finishing quality, goalkeeping, or luck.',
    howConfidenceApplies:
      'Always read xG alongside sample size and data completeness; thin early-season samples produce noisier xG estimates.',
  },
};
