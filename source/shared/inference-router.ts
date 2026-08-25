import { validateBoxSecretKey } from "./box-secrets.js";

export const SAND_INFERENCE_PROVIDERS = ["cursor", "claude-code", "codex", "openrouter", "astree"] as const;
export type SandInferenceProvider = (typeof SAND_INFERENCE_PROVIDERS)[number];

// User-defined OpenAI-compatible providers. The id doubles as the secrets
// prefix (<ID>_API_KEY / <ID>_BASE_URL / <ID>_MODEL), so it is restricted to a
// conservative uppercase form that always yields valid, non-reserved env names.
export const SAND_CUSTOM_PROVIDER_ID_PATTERN = /^[A-Z][A-Z0-9_]{0,31}$/;
export const SAND_CUSTOM_PROVIDER_LIMIT = 32;
const SAND_CUSTOM_PROVIDER_RESERVED_IDS = new Set(SAND_INFERENCE_PROVIDERS.map(id => id.toUpperCase()));

export function isSandCustomProviderId(value: unknown): value is string {
  return typeof value === "string" && SAND_CUSTOM_PROVIDER_ID_PATTERN.test(value) && !SAND_CUSTOM_PROVIDER_RESERVED_IDS.has(value);
}

export interface SandCustomProviderConfig {
  readonly label: string;
  readonly baseUrl?: string;
  readonly model?: string;
}

export function normalizeSandCustomProviders(value: unknown): Record<string, SandCustomProviderConfig> | null {
  if (typeof value !== "object" || value == null || Array.isArray(value)) return null;
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > SAND_CUSTOM_PROVIDER_LIMIT) return null;
  const result: Record<string, SandCustomProviderConfig> = {};
  for (const [id, raw] of entries) {
    if (!isSandCustomProviderId(id)) return null;
    // The id becomes the secrets prefix (<ID>_API_KEY/_BASE_URL/_MODEL), so the
    // generated names must clear the box-secrets reserved rules as well.
    for (const suffix of ["API_KEY", "BASE_URL", "MODEL"]) {
      if (validateBoxSecretKey(`${id}_${suffix}`) != null) return null;
    }
    if (typeof raw !== "object" || raw == null || Array.isArray(raw)) return null;
    const config = raw as Record<string, unknown>;
    if (typeof config.label !== "string" || config.label.trim().length === 0 || config.label.length > 100) return null;
    const provider: { label: string; baseUrl?: string; model?: string } = { label: config.label.trim() };
    if (config.baseUrl !== undefined) {
      if (typeof config.baseUrl !== "string" || !/^https?:\/\/.+/i.test(config.baseUrl) || config.baseUrl.length > 512) return null;
      provider.baseUrl = config.baseUrl;
    }
    if (config.model !== undefined) {
      if (typeof config.model !== "string" || config.model.trim().length === 0 || config.model.length > 200) return null;
      provider.model = config.model.trim();
    }
    result[id] = provider;
  }
  return result;
}

export function isRegisteredInferenceProvider(value: unknown, customProviderIds: readonly string[]): boolean {
  if (isSandInferenceProvider(value)) return true;
  return typeof value === "string" && customProviderIds.includes(value);
}

export interface SandInferenceRouterUsageProvider {
  readonly requests: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
  readonly lastUsedAt: string | null;
}

export interface SandInferenceRouterUsage {
  readonly schemaVersion: 1;
  readonly providers: Record<string, SandInferenceRouterUsageProvider>;
}

export function isSandInferenceProvider(value: unknown): value is SandInferenceProvider {
  return (SAND_INFERENCE_PROVIDERS as readonly string[]).includes(value as string);
}

export function emptySandInferenceRouterUsage(): SandInferenceRouterUsage {
  const empty = (): SandInferenceRouterUsageProvider => ({ requests: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, lastUsedAt: null });
  const providers: Record<string, SandInferenceRouterUsageProvider> = {};
  for (const provider of SAND_INFERENCE_PROVIDERS) providers[provider] = empty();
  return { schemaVersion: 1, providers };
}
