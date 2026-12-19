import * as fs from 'fs/promises';
import * as path from 'path';
import * as Toml from '@iarna/toml';
import { ModelDef, ModelTier, OverrideFields, ProviderDef, ProviderOverride, ProviderProtocol } from './types';

export const PROVIDERS_FILE = 'providers.toml';

const PROTOCOLS: ProviderProtocol[] = ['openai', 'openai-responses', 'anthropic', 'google'];
const TIERS: ModelTier[] = ['weak', 'medium', 'strong', 'compaction'];

export function validateProviders(providers: ProviderDef[]): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const p of providers) {
    const slug = p.slug.trim();
    if (!slug) errors.push('Provider slug is required.');
    else if (seen.has(slug)) errors.push(`Duplicate provider slug "${slug}".`);
    else seen.add(slug);
    if (p.protocol && !PROTOCOLS.includes(p.protocol)) {
      errors.push(`${slug}: protocol must be one of ${PROTOCOLS.join(', ')}.`);
    }
    if (p.topP !== undefined && (!(p.topP > 0) || p.topP > 1)) {
      errors.push(`${slug}: top_p must be in (0, 1].`);
    }
    for (const model of p.models ?? []) {
      if (!model.id) errors.push(`${slug}: every model needs an id.`);
      if (model.tier && !TIERS.includes(model.tier)) {
        errors.push(`${slug}/${model.id}: tier must be one of ${TIERS.join(', ')}.`);
      }
      if (model.contextWindow !== undefined && (!Number.isInteger(model.contextWindow) || model.contextWindow <= 0)) {
        errors.push(`${slug}/${model.id}: context window must be a positive integer.`);
      }
    }
  }
  return errors;
}

function stringMap(value: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (typeof v === 'string') out[k] = v;
    }
  }
  return out;
}

function parseOverrideFields(t: Record<string, unknown>): OverrideFields {
  const fields: OverrideFields = {};
  if (typeof t.context_window === 'number') fields.contextWindow = t.context_window;
  if (typeof t.max_output_tokens === 'number') fields.maxOutputTokens = t.max_output_tokens;
  if (typeof t.supports_thinking === 'boolean') fields.supportsThinking = t.supports_thinking;
  if (typeof t.supports_vision === 'boolean') fields.supportsVision = t.supports_vision;
  if (typeof t.base === 'string') fields.base = t.base;
  if (typeof t.path_prefix === 'string') fields.pathPrefix = t.path_prefix;
  if (typeof t.like === 'string') fields.like = t.like;
  return fields;
}

function parseProviderDef(slug: string, value: Record<string, unknown>, errors: string[]): ProviderDef {
  const provider: ProviderDef = { slug };
  if (typeof value.display_name === 'string') provider.displayName = value.display_name;
  if (typeof value.protocol === 'string') {
    if (PROTOCOLS.includes(value.protocol as ProviderProtocol)) {
      provider.protocol = value.protocol as ProviderProtocol;
    } else {
      errors.push(`${slug}: unknown protocol "${value.protocol}".`);
    }
  }
  if (typeof value.base_url === 'string') provider.baseUrl = value.base_url;
  if (typeof value.plan === 'string') provider.plan = value.plan;
  if (typeof value.api_key_env === 'string') provider.apiKeyEnv = value.api_key_env;
  if (typeof value.api_key === 'string') provider.apiKey = value.api_key;
  if (typeof value.default_model === 'string') provider.defaultModel = value.default_model;
  if (typeof value.top_p === 'number') provider.topP = value.top_p;
  if (typeof value.discover_models === 'boolean') provider.discoverModels = value.discover_models;
  if (value.headers && typeof value.headers === 'object') {
    const headers = stringMap(value.headers);
    if (Object.keys(headers).length) provider.headers = headers;
  }
  if (typeof value.subsidised_by === 'string') provider.subsidisedBy = value.subsidised_by;
  if (typeof value.supports_deferred_tools === 'boolean') provider.supportsDeferredTools = value.supports_deferred_tools;
  if (typeof value.enable_free_models === 'boolean') provider.enableFreeModels = value.enable_free_models;
  if (typeof value.context_window === 'number') provider.contextWindow = value.context_window;

  if (value.models && Array.isArray(value.models)) {
    const models: ModelDef[] = [];
    for (const entry of value.models) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        errors.push(`${slug}: model entry is not a table: skipped.`);
        continue;
      }
      const m = entry as Record<string, unknown>;
      if (typeof m.id !== 'string' || !m.id) {
        errors.push(`${slug}: model without id: skipped.`);
        continue;
      }
      const model: ModelDef = { id: m.id };
      if (typeof m.tier === 'string') {
        if (TIERS.includes(m.tier as ModelTier)) model.tier = m.tier as ModelTier;
        else errors.push(`${slug}/${m.id}: unknown tier "${m.tier}".`);
      }
      if (typeof m.context_window === 'number') model.contextWindow = m.context_window;
      if (typeof m.max_output_tokens === 'number') model.maxOutputTokens = m.max_output_tokens;
      if (typeof m.supports_tool_examples === 'boolean') model.supportsToolExamples = m.supports_tool_examples;
      if (typeof m.supports_thinking === 'boolean') model.supportsThinking = m.supports_thinking;
      if (typeof m.requires_thinking === 'boolean') model.requiresThinking = m.requires_thinking;
      if (m.thinking_fields && typeof m.thinking_fields === 'object' && !Array.isArray(m.thinking_fields)) {
        model.thinkingFields = m.thinking_fields as Record<string, unknown>;
      }
      if (typeof m.supports_vision === 'boolean') model.supportsVision = m.supports_vision;
      if (typeof m.pricing_input === 'number') model.pricingInput = m.pricing_input;
      if (typeof m.pricing_output === 'number') model.pricingOutput = m.pricing_output;
      if (typeof m.pricing_cache_write === 'number') model.pricingCacheWrite = m.pricing_cache_write;
      if (typeof m.pricing_cache_read === 'number') model.pricingCacheRead = m.pricing_cache_read;
      if (typeof m.pricing_fast_input === 'number') model.pricingFastInput = m.pricing_fast_input;
      if (typeof m.pricing_fast_output === 'number') model.pricingFastOutput = m.pricing_fast_output;
      if (typeof m.like === 'string') model.like = m.like;
      models.push(model);
    }
    if (models.length) provider.models = models;
  }

  if (value.overrides && typeof value.overrides === 'object' && !Array.isArray(value.overrides)) {
    const overrides: Record<string, ProviderOverride> = {};
    for (const [gateway, ov] of Object.entries(value.overrides as Record<string, unknown>)) {
      if (!ov || typeof ov !== 'object' || Array.isArray(ov)) continue;
      const t = ov as Record<string, unknown>;
      const fields = parseOverrideFields(t);
      const entry: ProviderOverride = { fields };
      if (t.models && typeof t.models === 'object' && !Array.isArray(t.models)) {
        const models: Record<string, OverrideFields> = {};
        for (const [modelId, mv] of Object.entries(t.models as Record<string, unknown>)) {
          if (mv && typeof mv === 'object' && !Array.isArray(mv)) {
            models[modelId] = parseOverrideFields(mv as Record<string, unknown>);
          }
        }
        if (Object.keys(models).length) entry.models = models;
      }
      overrides[gateway] = entry;
    }
    if (Object.keys(overrides).length) provider.overrides = overrides;
  }
  return provider;
}

function serializeOverrideFields(fields: OverrideFields): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (fields.contextWindow !== undefined) out.context_window = fields.contextWindow;
  if (fields.maxOutputTokens !== undefined) out.max_output_tokens = fields.maxOutputTokens;
  if (fields.supportsThinking !== undefined) out.supports_thinking = fields.supportsThinking;
  if (fields.supportsVision !== undefined) out.supports_vision = fields.supportsVision;
  if (fields.base !== undefined) out.base = fields.base;
  if (fields.pathPrefix !== undefined) out.path_prefix = fields.pathPrefix;
  if (fields.like !== undefined) out.like = fields.like;
  return out;
}

export function serializeProviders(providers: ProviderDef[]): string {
  const root: Record<string, unknown> = {};
  for (const p of providers) {
    const entry: Record<string, unknown> = {};
    if (p.displayName) entry.display_name = p.displayName;
    if (p.protocol) entry.protocol = p.protocol;
    if (p.baseUrl) entry.base_url = p.baseUrl;
    if (p.plan) entry.plan = p.plan;
    if (p.apiKeyEnv) entry.api_key_env = p.apiKeyEnv;
    if (p.apiKey) entry.api_key = p.apiKey;
    if (p.defaultModel) entry.default_model = p.defaultModel;
    if (p.topP !== undefined) entry.top_p = p.topP;
    if (p.discoverModels) entry.discover_models = true;
    if (p.headers && Object.keys(p.headers).length) entry.headers = p.headers;
    if (p.subsidisedBy) entry.subsidised_by = p.subsidisedBy;
    if (p.supportsDeferredTools !== undefined) entry.supports_deferred_tools = p.supportsDeferredTools;
    if (p.enableFreeModels !== undefined) entry.enable_free_models = p.enableFreeModels;
    if (p.contextWindow !== undefined) entry.context_window = p.contextWindow;
    if (p.models?.length) {
      entry.models = p.models.map(m => {
        const row: Record<string, unknown> = { id: m.id };
        if (m.tier) row.tier = m.tier;
        if (m.contextWindow !== undefined) row.context_window = m.contextWindow;
        if (m.maxOutputTokens !== undefined) row.max_output_tokens = m.maxOutputTokens;
        if (m.supportsToolExamples !== undefined) row.supports_tool_examples = m.supportsToolExamples;
        if (m.supportsThinking !== undefined) row.supports_thinking = m.supportsThinking;
        if (m.requiresThinking !== undefined) row.requires_thinking = m.requiresThinking;
        if (m.thinkingFields) row.thinking_fields = m.thinkingFields;
        if (m.supportsVision !== undefined) row.supports_vision = m.supportsVision;
        if (m.pricingInput !== undefined) row.pricing_input = m.pricingInput;
        if (m.pricingOutput !== undefined) row.pricing_output = m.pricingOutput;
        if (m.pricingCacheWrite !== undefined) row.pricing_cache_write = m.pricingCacheWrite;
        if (m.pricingCacheRead !== undefined) row.pricing_cache_read = m.pricingCacheRead;
        if (m.pricingFastInput !== undefined) row.pricing_fast_input = m.pricingFastInput;
        if (m.pricingFastOutput !== undefined) row.pricing_fast_output = m.pricingFastOutput;
        if (m.like) row.like = m.like;
        return row;
      });
    }
    if (p.overrides && Object.keys(p.overrides).length) {
      const overrides: Record<string, unknown> = {};
      for (const [gateway, ov] of Object.entries(p.overrides)) {
        const entry2 = serializeOverrideFields(ov.fields);
        if (ov.models && Object.keys(ov.models).length) {
          const models: Record<string, unknown> = {};
          for (const [modelId, fields] of Object.entries(ov.models)) {
            models[modelId] = serializeOverrideFields(fields);
          }
          entry2.models = models;
        }
        overrides[gateway] = entry2;
      }
      entry.overrides = overrides;
    }
    root[p.slug] = entry;
  }
  return Toml.stringify(root as Toml.JsonMap);
}

export function parseProvidersFile(text: string): { providers: ProviderDef[]; errors: string[] } {
  let root: Toml.JsonMap;
  try {
    root = Toml.parse(text);
  } catch (err) {
    return { providers: [], errors: [`Failed to parse providers.toml: ${(err as Error).message}`] };
  }
  const errors: string[] = [];
  const providers: ProviderDef[] = [];
  for (const [slug, value] of Object.entries(root)) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      errors.push(`[${slug}] is not a table: skipped.`);
      continue;
    }
    providers.push(parseProviderDef(slug, value as Record<string, unknown>, errors));
  }
  return { providers, errors };
}

export async function readProvidersFile(
  dir: string,
): Promise<{ providers: ProviderDef[]; errors: string[]; exists: boolean }> {
  const file = path.join(dir, PROVIDERS_FILE);
  try {
    const text = await fs.readFile(file, 'utf8');
    return { ...parseProvidersFile(text), exists: true };
  } catch {
    return { providers: [], errors: [], exists: false };
  }
}

export async function writeProvidersFile(dir: string, providers: ProviderDef[]): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, PROVIDERS_FILE), serializeProviders(providers), 'utf8');
}