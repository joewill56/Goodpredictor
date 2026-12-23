import type {
  ConfidenceLevel,
  Selection1X2Code,
  SelectionBttsCode,
  SelectionDoubleChanceCode,
} from './football';

export type AIProviderId = 'disabled' | 'cloudflare-workers-ai' | 'gemini' | 'openrouter';

export type AITaskMode =
  | 'explain_prediction'
  | 'explain_term'
  | 'match_report'
  | 'explain_confidence'
  | 'explain_chart'
  | 'interpret_history'
  | 'question';

export interface VerifiedMatchContext {
  fixtureId: string;
  homeTeam: string;
  awayTeam: string;
  competition: string;
  isPreview: boolean;
  eloHome: number;
  eloAway: number;
  lambdaHome: number;
  lambdaAway: number;
  prob1: number; // 0..100 rounded 1dp
  probX: number;
  prob2: number;
  prob1X: number;
  probX2: number;
  prob12: number;
  probGG: number;
  probNG: number;
  probOver15: number;
  probOver25: number;
  probUnder25: number;
  primaryCode: Selection1X2Code;
  primaryDescription: string;
  bestDoubleChanceCode: SelectionDoubleChanceCode;
  bttsCode: SelectionBttsCode;
  topScoreline: string;
  confidenceLevel: ConfidenceLevel;
  confidenceScore: number;
  confidenceProvisional: boolean;
  riskFactors: string[];
  hasStrongSelection: boolean;
  fairOddsHome: number;
  fairOddsDraw: number;
  fairOddsAway: number;
  marketOdds?: {
    home?: number;
    draw?: number;
    away?: number;
  };
  calibrationSampleSize: number;
  brierScore: number | null;
}

export interface AIExplanationRequest {
  task: AITaskMode;
  question?: string;
  termName?: string;
  termDefinition?: string;
  matchContext?: VerifiedMatchContext;
}

export interface AIExplanationResponse {
  text: string;
  source: 'ai' | 'deterministic-fallback';
  provider: AIProviderId;
  model: string | null;
  cached: boolean;
  fallbackReason?:
    | 'ai-disabled'
    | 'missing-credentials'
    | 'rate-limited'
    | 'timeout'
    | 'provider-error'
    | 'safeguard-rejected';
  safeguardViolations?: string[];
  disclaimer: string;
}

export interface AIAdminConfig {
  enabled: boolean;
  provider: AIProviderId;
  model: string;
  dailyLimit: number;
  perClientMinuteLimit: number;
  timeoutMs: number;
  cacheTtlSeconds: number;
  updatedAt?: string;
  secretsConfigured?: {
    cloudflareWorkersAI: boolean;
    gemini: boolean;
    openrouter: boolean;
  };
}

export interface AIUsageSummary {
  dateUtc: string;
  totalRequests: number;
  aiCallsSucceeded: number;
  cacheHits: number;
  fallbackCount: number;
  safeguardRejections: number;
  rateLimitedCount: number;
  dailyLimit: number;
}
