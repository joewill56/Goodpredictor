export type ExperienceMode = 'simple' | 'advanced';

import type {FeaturePermissionsMap} from './marketsAndFeatures';

export type NavRoute =
  | 'home'
  | 'today'
  | 'upcoming'
  | 'predictions'
  | 'opportunities'
  | 'analysis'
  | 'teams'
  | 'standings'
  | 'advanced'
  | 'history'
  | 'results'
  | 'settings'
  | 'ads-free';

export type ConfidenceLevel = 'LOW' | 'MODERATE' | 'STRONG';
export type FixtureBucket = 'today' | 'upcoming' | 'finished';
export type MatchStatus = 'SCHEDULED' | 'LIVE' | 'FINISHED' | 'POSTPONED' | 'CANCELLED';

export type Selection1X2Code = '1' | 'X' | '2';
export type SelectionDoubleChanceCode = '1X' | 'X2' | '12';
export type SelectionBttsCode = 'GG' | 'NG';
export type SelectionCode =
  | Selection1X2Code
  | SelectionDoubleChanceCode
  | SelectionBttsCode;

export interface MarketSelection<T extends string = SelectionCode> {
  code: T;
  label: string;
  market: '1X2' | 'Double Chance' | 'BTTS';
  probability: number;
  meetsThreshold: boolean;
  thresholdUsed: number;
  source: 'elo-poisson-blend' | 'goal-distribution';
}

export interface SelectionSummary {
  result1X2: MarketSelection<Selection1X2Code>;
  all1X2: Array<MarketSelection<Selection1X2Code>>;
  doubleChanceRanked: Array<MarketSelection<SelectionDoubleChanceCode>>;
  bestDoubleChance: MarketSelection<SelectionDoubleChanceCode>;
  bttsSelection: MarketSelection<SelectionBttsCode>;
  allBtts: Array<MarketSelection<SelectionBttsCode>>;
  hasStrongSelection: boolean;
  note: string;
}

export interface HistoricalCalibrationMetrics {
  sampleSize: number;
  brierScore: number; // Multi-class 1X2 Brier score: 0 = perfect, ~0.667 = random uniform
  reliabilityGap?: number; // Mean absolute calibration error across probability bins
}

export interface ReliabilityBin {
  binLabel: string;
  rangeStart: number;
  rangeEnd: number;
  count: number;
  meanPredicted: number;
  observedFrequency: number;
  calibrationGap: number;
}

export interface EvaluatedPredictionSample {
  probabilities: [number, number, number]; // [P(1), P(X), P(2)]
  actualOutcome: Selection1X2Code;
}

export interface Competition {
  id: string;
  name: string;
  shortName: string;
  country: string;
  season: string;
  avgHomeGoals: number;
  avgAwayGoals: number;
  logoUrl?: string | null;
}

export interface TeamStats {
  id: string;
  name: string;
  shortName: string;
  competitionId: string;
  eloRating: number;
  attackStrength: number; // Relative to league average (1.0 = average)
  defenseStrength: number; // Relative to league average (lower = stronger defense)
  homeXgAvg: number;
  awayXgAvg: number;
  homeXgaAvg: number;
  awayXgaAvg: number;
  recentForm: Array<'W' | 'D' | 'L'>;
  matchesPlayed: number;
  won: number;
  drawn: number;
  lost: number;
  goalsFor: number;
  goalsAgainst: number;
  points: number;
  sampleCompleteness: number; // 0 to 1
  logoUrl?: string | null;
}

export interface PreviewFixture {
  id: string;
  competitionId: string;
  competitionName: string;
  homeTeamId: string;
  awayTeamId: string;
  homeTeamName: string;
  awayTeamName: string;
  kickoffUtc: string;
  bucket: FixtureBucket;
  status: MatchStatus;
  venue: string;
  homeScore?: number;
  awayScore?: number;
  marketOdds?: {
    home: number;
    draw: number;
    away: number;
    over25?: number;
    bttsYes?: number;
  };
  homeTeamLogo?: string | null;
  awayTeamLogo?: string | null;
  matchday?: number | null;
  sourceProvider?: string | null;
  oddsUpdatedAt?: string | null;
  modelVersion?: string | null;
  isPreview: boolean;
  previewNote: string;
}

export interface ScorelineProbability {
  home: number;
  away: number;
  label: string;
  probability: number;
}

export interface OddsComparisonRow {
  market: string;
  modelProb: number;
  fairOdds: number;
  marketOdds: number | null;
  impliedProb: number | null;
  edgePct: number | null;
}

export interface ConfidenceBreakdown {
  probabilitySeparation: number; // top1 - top2 (0 to 1)
  dataCompleteness: number; // 0 to 1
  averageSampleSize: number; // matches per team
  modelStability: number; // 1 - TVD(elo, poisson)
  calibrationAvailable: boolean;
  brierScore: number | null;
  calibrationSampleSize: number;
  isProvisional: boolean;
  calibrationLabel: string;
}

export interface AsianHandicapLine {
  line: number; // Applied to Home team (-1.5, -1.0, -0.5, 0, +0.5, +1.0, +1.5)
  label: string;
  homeWinProb: number;
  pushProb: number; // Refund probability for integer lines
  awayWinProb: number;
  homeEstimatedOdds: number;
  awayEstimatedOdds: number;
}

export interface EuropeanHandicapLine {
  line: number; // Integer line applied to Home team (-1, -2, +1, +2)
  label: string;
  homeProb: number;
  drawProb: number;
  awayProb: number;
}

export interface HalfMarketsEstimate {
  lambdaHome: number;
  lambdaAway: number;
  probHomeWin: number;
  probDraw: number;
  probAwayWin: number;
  over05: number;
  under05: number;
  over15: number;
  under15: number;
  over25: number;
  under25: number;
  bttsYes: number;
  bttsNo: number;
  sourceLabel: 'model-estimate';
}

export interface HtFtCombination {
  code: string; // e.g. '1/1', 'X/1', '2/2'
  label: string;
  probability: number;
  estimatedOdds: number;
}

export interface WinningMarginBucket {
  code: string;
  label: string;
  probability: number;
}

export interface TeamGoalTotals {
  homeOver05: number;
  homeUnder05: number;
  homeOver15: number;
  homeUnder15: number;
  homeOver25: number;
  homeUnder25: number;
  awayOver05: number;
  awayUnder05: number;
  awayOver15: number;
  awayUnder15: number;
  awayOver25: number;
  awayUnder25: number;
}

export interface DrawNoBetEstimate {
  homeProb: number;
  awayProb: number;
  drawRefundProb: number;
  homeEstimatedOdds: number;
  awayEstimatedOdds: number;
}

export interface ExtendedMarkets {
  drawNoBet: DrawNoBetEstimate;
  goalLines: {
    over05: number;
    under05: number;
    over15: number;
    under15: number;
    over25: number;
    under25: number;
    over35: number;
    under35: number;
    over45: number;
    under45: number;
  };
  asianHandicap: AsianHandicapLine[];
  europeanHandicap: EuropeanHandicapLine[];
  firstHalf: HalfMarketsEstimate;
  secondHalf: HalfMarketsEstimate;
  htFt: HtFtCombination[];
  teamTotals: TeamGoalTotals;
  winningMargins: WinningMarginBucket[];
  methodologyNote: string;
}

export interface FinalAssessment {
  recommendationType: 'SUPPORTED_SELECTION' | 'ALTERNATIVE_BETTER_SUPPORTED' | 'NO_BET';
  headline: string;
  strongestMarket: string | null;
  strongestSelectionCode: string | null;
  strongestSelectionLabel: string | null;
  supportingProbability: number | null;
  isLowConfidence: boolean;
  whyStrongest: string;
  uncertaintySummary: string;
  mainRiskFactors: string[];
  bookmakerAlignment: 'SUPPORTS_MODEL' | 'CONTRADICTS_MODEL' | 'MIXED' | 'NO_ODDS_AVAILABLE';
  bookmakerAlignmentNote: string;
  suitabilityNote: string;
  alternativeSelection: {
    market: string;
    code: string;
    label: string;
    probability: number;
    reasonBetterSupported: string;
    risksAndLimitations: string;
  } | null;
}

export interface MatchPrediction {
  lambdaHome: number;
  lambdaAway: number;
  expectedTotalGoals: number;
  eloHomeWin: number;
  eloDraw: number;
  eloAwayWin: number;
  poissonHomeWin: number;
  poissonDraw: number;
  poissonAwayWin: number;
  probHomeWin: number;
  probDraw: number;
  probAwayWin: number;
  doubleChance: {
    homeOrDraw: number; // 1X
    homeOrAway: number; // 12
    drawOrAway: number; // X2
  };
  totals: {
    over05: number;
    under05: number;
    over15: number;
    under15: number;
    over25: number;
    under25: number;
    over35: number;
    under35: number;
    over45?: number;
    under45?: number;
  };
  btts: {
    yes: number;
    no: number;
  };
  selections: SelectionSummary;
  homeGoalDistribution: Array<{goals: string; probability: number}>;
  awayGoalDistribution: Array<{goals: string; probability: number}>;
  matrix: number[][]; // [homeGoals][awayGoals]
  topScorelines: ScorelineProbability[];
  primaryCode: Selection1X2Code;
  primaryPick: string;
  primaryPickMarket: string;
  primaryProbability: number;
  confidenceLevel: ConfidenceLevel;
  confidenceScore: number; // 0-100 structural model agreement & data completeness (distinct from win probability)
  confidenceProvisional: boolean;
  confidenceBreakdown: ConfidenceBreakdown;
  confidenceDrivers: string[];
  riskFactors: string[];
  simpleExplanation: string;
  oddsComparison: OddsComparisonRow[];
  bestValueEdge: {
    market: string;
    edgePct: number;
    modelProb: number;
    marketOdds: number;
  } | null;
  extendedMarkets?: ExtendedMarkets;
  finalAssessment?: FinalAssessment;
}

export interface EnrichedFixture {
  fixture: PreviewFixture;
  competition: Competition;
  homeTeam: TeamStats;
  awayTeam: TeamStats;
  prediction: MatchPrediction;
}

export interface GlossaryEntry {
  id: string;
  term: string;
  shortLabel: string;
  category: 'Core Markets' | 'Goals Markets' | 'Statistical Concepts' | 'Risk & Odds';
  beginnerDefinition: string;
  simpleExample: string;
  analystNote: string;
}

export interface EntitlementState {
  tier: 'free' | 'premium';
  licenseHint: string | null;
  planName: string | null;
  adsFree: boolean;
  rewardedUnlockUntil: number | null; // epoch ms for voluntary rewarded ad preview unlock
  permissions?: FeaturePermissionsMap;
  entitlementToken?: string | null;
}

export interface AdminLogItem {
  id: string;
  level: 'INFO' | 'WARN' | 'ERROR';
  source: string;
  message: string;
  timestamp: string;
}

export interface StandingEntry {
  id: string;
  competitionId: string;
  competitionName: string;
  season: string;
  name: string;
  shortName: string;
  logoUrl: string | null;
  matchesPlayed: number;
  won: number;
  drawn: number;
  lost: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDiff: number;
  points: number;
  recentForm: Array<'W' | 'D' | 'L'>;
  eloRating: number;
  sampleCompleteness: number;
  updatedAt: string | null;
}

export interface MatchResultEntry {
  id: string;
  kickoffUtc: string;
  status: MatchStatus;
  homeScore: number | null;
  awayScore: number | null;
  venue: string | null;
  competitionId: string;
  competitionName: string;
  competitionCode: string | null;
  homeTeam: string;
  awayTeam: string;
  primaryCode: Selection1X2Code | null;
  primaryPick: string | null;
  primaryProbability: number | null;
  probHome: number | null;
  probDraw: number | null;
  probAway: number | null;
  confidenceLevel: ConfidenceLevel | null;
  confidenceScore: number | null;
  confidenceProvisional: boolean;
  brierScore: number | null;
  logLoss: number | null;
  primaryPickHit: boolean | null;
  evaluatedAt: string | null;
}

export interface CalibrationSummary {
  totalResults: number;
  evaluatedCount: number;
  meanBrierScore: number | null;
  meanLogLoss: number | null;
  primaryPickHitRate: number | null;
}

