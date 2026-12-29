// Minimal Cloudflare Workers runtime type declarations so the project type-checks
// without requiring paid/external build plugins. Replace with `@cloudflare/workers-types`
// when configuring Wrangler CLI locally in Phase 2.

interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{results: T[]; success: boolean}>;
  run(): Promise<{success: boolean; meta?: {changes?: number; last_row_id?: number}}>;
}

interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch?<T = unknown>(
    statements: D1PreparedStatement[]
  ): Promise<Array<{results: T[]; success: boolean; meta?: {changes?: number}}>>;
}

interface Fetcher {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

interface ScheduledController {
  readonly cron: string;
  readonly scheduledTime: number;
}

interface WorkersAIBinding {
  run(
    model: string,
    input: {
      messages: Array<{role: 'system' | 'user' | 'assistant'; content: string}>;
      max_tokens?: number;
    }
  ): Promise<{response?: string; result?: {response?: string}} | string>;
}
