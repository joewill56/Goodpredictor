import type {AIProviderId} from '../../src/types/ai';
import {buildSystemPrompt} from '../../src/engine/aiSafeguards';

export interface ProviderInvokeOptions {
  model: string;
  userPrompt: string;
  timeoutMs: number;
}

export interface ProviderEnvBindings {
  AI?: WorkersAIBinding;
  GEMINI_API_KEY?: string;
  OPENROUTER_API_KEY?: string;
}

export interface AIProviderAdapter {
  readonly id: Exclude<AIProviderId, 'disabled'>;
  isConfigured(env: ProviderEnvBindings): boolean;
  generate(opts: ProviderInvokeOptions, env: ProviderEnvBindings): Promise<string>;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {...init, signal: controller.signal});
  } finally {
    clearTimeout(timer);
  }
}

export const cloudflareWorkersAIProvider: AIProviderAdapter = {
  id: 'cloudflare-workers-ai',
  isConfigured(env) {
    return Boolean(env.AI && typeof env.AI.run === 'function');
  },
  async generate(opts, env) {
    if (!env.AI) {
      throw new Error('MISSING_CREDENTIALS');
    }
    const timeoutPromise = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('TIMEOUT')), opts.timeoutMs)
    );
    const runPromise = env.AI.run(opts.model || '@cf/meta/llama-3.1-8b-instruct', {
      messages: [
        {role: 'system', content: buildSystemPrompt()},
        {role: 'user', content: opts.userPrompt},
      ],
      max_tokens: 350,
    });
    const result = await Promise.race([runPromise, timeoutPromise]);
    if (typeof result === 'string') return result;
    return result.response ?? result.result?.response ?? '';
  },
};

export const geminiProvider: AIProviderAdapter = {
  id: 'gemini',
  isConfigured(env) {
    return Boolean(env.GEMINI_API_KEY && env.GEMINI_API_KEY.trim().length > 0);
  },
  async generate(opts, env) {
    if (!env.GEMINI_API_KEY) {
      throw new Error('MISSING_CREDENTIALS');
    }
    // Modern Gemini Interactions API REST endpoint (store: false keeps user inputs stateless).
    // Default model must be 'gemini-helium' (never deprecated gemini-1.5/2.0 models).
    const model = opts.model || 'gemini-helium';
    const res = await fetchWithTimeout(
      'https://generativelanguage.googleapis.com/v1beta/interactions',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-goog-api-key': env.GEMINI_API_KEY,
          'User-Agent': 'aistudio-build',
        },
        body: JSON.stringify({
          model,
          input: opts.userPrompt,
          system_instruction: buildSystemPrompt(),
          store: false,
          generation_config: {
            thinking_level: 'low',
          },
        }),
      },
      opts.timeoutMs
    );
    if (!res.ok) {
      throw new Error(`PROVIDER_HTTP_${res.status}`);
    }
    const data = (await res.json()) as {output_text?: string};
    return data.output_text ?? '';
  },
};

export const openRouterProvider: AIProviderAdapter = {
  id: 'openrouter',
  isConfigured(env) {
    return Boolean(env.OPENROUTER_API_KEY && env.OPENROUTER_API_KEY.trim().length > 0);
  },
  async generate(opts, env) {
    if (!env.OPENROUTER_API_KEY) {
      throw new Error('MISSING_CREDENTIALS');
    }
    const res = await fetchWithTimeout(
      'https://openrouter.ai/api/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${env.OPENROUTER_API_KEY}`,
        },
        body: JSON.stringify({
          model: opts.model || 'meta-llama/llama-3.1-8b-instruct:free',
          max_tokens: 350,
          messages: [
            {role: 'system', content: buildSystemPrompt()},
            {role: 'user', content: opts.userPrompt},
          ],
        }),
      },
      opts.timeoutMs
    );
    if (!res.ok) {
      throw new Error(`PROVIDER_HTTP_${res.status}`);
    }
    const data = (await res.json()) as {
      choices?: Array<{message?: {content?: string}}>;
    };
    return data.choices?.[0]?.message?.content ?? '';
  },
};

export const AI_PROVIDER_REGISTRY: Record<
  Exclude<AIProviderId, 'disabled'>,
  AIProviderAdapter
> = {
  'cloudflare-workers-ai': cloudflareWorkersAIProvider,
  gemini: geminiProvider,
  openrouter: openRouterProvider,
};

export const AI_PROVIDER_MODELS: Record<
  Exclude<AIProviderId, 'disabled'>,
  Array<{id: string; label: string}>
> = {
  'cloudflare-workers-ai': [
    {id: '@cf/meta/llama-3.1-8b-instruct', label: 'Llama 3.1 8B Instruct (Free tier friendly)'},
    {id: '@cf/mistral/mistral-7b-instruct-v0.2-lora', label: 'Mistral 7B Instruct'},
  ],
  gemini: [
    {id: 'gemini-helium', label: 'Gemini Helium (Default basic text)'},
    {id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash Lite (Low latency)'},
  ],
  openrouter: [
    {id: 'meta-llama/llama-3.1-8b-instruct:free', label: 'Llama 3.1 8B (Free route)'},
    {id: 'mistralai/mistral-7b-instruct:free', label: 'Mistral 7B (Free route)'},
  ],
};
