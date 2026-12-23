import type {
  AIAdminConfig,
  AIExplanationRequest,
  AIExplanationResponse,
} from '../../src/types/ai';
import {
  AI_DISCLAIMER,
  buildUserPrompt,
  createDeterministicFallback,
  sanitizeMatchContext,
  validateAIResponse,
} from '../../src/engine/aiSafeguards';
import {sha256Hex} from '../auth';
import {
  AI_PROVIDER_REGISTRY,
  type AIProviderAdapter,
  type ProviderEnvBindings,
} from './providers';

export interface AIServiceContext {
  config: AIAdminConfig;
  env: ProviderEnvBindings;
  clientKey: string;
  nowMs?: number;
  adapterOverride?: AIProviderAdapter;
  cache?: {
    get(key: string): Promise<string | null>;
    set(key: string, value: string, ttlSeconds: number): Promise<void>;
  };
  rateLimiter?: {
    checkAndIncrement(clientKey: string, dailyLimit: number, perMinuteLimit: number): Promise<{allowed: boolean; reason?: 'daily' | 'minute'}>;
  };
  onUsageEvent?: (event: 'success' | 'cache-hit' | 'fallback' | 'safeguard-rejected' | 'rate-limited') => Promise<void>;
}

/**
 * Orchestrates optional AI explanation requests with strict safeguards:
 * 1. If disabled or provider = 'disabled', returns deterministic explanation immediately.
 * 2. Checks credentials presence server-side (never exposes keys).
 * 3. Enforces daily and per-client minute rate limits.
 * 4. Checks response cache keyed by SHA-256 of verified context + prompt.
 * 5. Calls selected provider with timeout.
 * 6. Validates output against certainty claims, selection overrides, and fabricated stats.
 * 7. Falls back gracefully to deterministic non-AI explanation on any failure or rejection.
 */
export async function runAIExplanation(
  request: AIExplanationRequest,
  ctx: AIServiceContext
): Promise<AIExplanationResponse> {
  const safeRequest: AIExplanationRequest = {
    ...request,
    matchContext: request.matchContext
      ? sanitizeMatchContext(request.matchContext)
      : undefined,
  };

  const fallback = (
    reason: NonNullable<AIExplanationResponse['fallbackReason']>,
    violations?: string[]
  ): AIExplanationResponse => ({
    text: createDeterministicFallback(safeRequest),
    source: 'deterministic-fallback',
    provider: ctx.config.provider,
    model: ctx.config.enabled ? ctx.config.model : null,
    cached: false,
    fallbackReason: reason,
    safeguardViolations: violations,
    disclaimer: AI_DISCLAIMER,
  });

  // 1. Default disabled mode
  if (!ctx.config.enabled || ctx.config.provider === 'disabled') {
    await ctx.onUsageEvent?.('fallback');
    return fallback('ai-disabled');
  }

  // 2. Resolve provider adapter and check Worker secret/binding presence
  const adapter =
    ctx.adapterOverride ?? AI_PROVIDER_REGISTRY[ctx.config.provider];
  if (!adapter || !adapter.isConfigured(ctx.env)) {
    await ctx.onUsageEvent?.('fallback');
    return fallback('missing-credentials');
  }

  // 3. Rate limit check
  if (ctx.rateLimiter) {
    const allowed = await ctx.rateLimiter.checkAndIncrement(
      ctx.clientKey,
      ctx.config.dailyLimit,
      ctx.config.perClientMinuteLimit
    );
    if (!allowed.allowed) {
      await ctx.onUsageEvent?.('rate-limited');
      return fallback('rate-limited');
    }
  }

  // 4. Response cache check (stateless SHA-256 key)
  const cacheKey = await sha256Hex(
    JSON.stringify({
      provider: ctx.config.provider,
      model: ctx.config.model,
      task: safeRequest.task,
      q: (safeRequest.question ?? '').trim().toLowerCase(),
      term: safeRequest.termName ?? '',
      ctx: safeRequest.matchContext ?? null,
    })
  );

  if (ctx.cache) {
    const cachedText = await ctx.cache.get(cacheKey);
    if (cachedText) {
      await ctx.onUsageEvent?.('cache-hit');
      return {
        text: cachedText,
        source: 'ai',
        provider: ctx.config.provider,
        model: ctx.config.model,
        cached: true,
        disclaimer: AI_DISCLAIMER,
      };
    }
  }

  // 5. Invoke provider with timeout guard
  let rawText: string;
  try {
    rawText = await adapter.generate(
      {
        model: ctx.config.model,
        userPrompt: buildUserPrompt(safeRequest),
        timeoutMs: Math.max(1000, Math.min(20000, ctx.config.timeoutMs || 10000)),
      },
      ctx.env
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    const isTimeout = msg.includes('TIMEOUT') || msg.includes('AbortError');
    await ctx.onUsageEvent?.('fallback');
    return fallback(isTimeout ? 'timeout' : 'provider-error');
  }

  // 6. Validate AI output (never allow invented/altered predictions or guarantee claims)
  const validation = validateAIResponse(rawText, safeRequest.matchContext);
  if (!validation.safe) {
    await ctx.onUsageEvent?.('safeguard-rejected');
    return fallback('safeguard-rejected', validation.violations);
  }

  const cleanText = rawText.trim();
  if (ctx.cache) {
    await ctx.cache.set(cacheKey, cleanText, ctx.config.cacheTtlSeconds || 3600);
  }
  await ctx.onUsageEvent?.('success');

  return {
    text: cleanText,
    source: 'ai',
    provider: ctx.config.provider,
    model: ctx.config.model,
    cached: false,
    disclaimer: AI_DISCLAIMER,
  };
}
