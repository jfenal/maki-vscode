export type ConfigLevel = 'user' | 'project';

export interface McpOauthConfig {
  clientId?: string;
  clientSecret?: string;
  callbackPort?: number;
  callbackPath?: string;
  callbackHostname?: string;
  callbackScheme?: string;
}

export interface McpServerConfig {
  name: string;
  enabled: boolean;
  timeout?: number;
  startupTimeout?: number;
  alwaysLoad?: boolean;
  command?: string[];
  environment?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
  oauth?: McpOauthConfig;
  caFile?: string;
}

export interface McpFile {
  deferTools?: number;
  servers: McpServerConfig[];
}

export type Effect = 'prompt' | 'allow' | 'deny';

export interface ToolPermissions {
  allow?: string[] | true;
  deny?: string[];
  default?: Effect;
}

export interface McpPermissions {
  allow?: string[];
  deny?: string[];
  default?: Effect;
}

export interface PermissionsFile {
  default?: Effect;
  tools: Record<string, ToolPermissions>;
  mcpServers: Record<string, McpPermissions>;
}

export type ProviderProtocol = 'openai' | 'openai-responses' | 'anthropic' | 'google';

export type ModelTier = 'weak' | 'medium' | 'strong' | 'compaction';

export interface ModelDef {
  id: string;
  tier?: ModelTier;
  contextWindow?: number;
  maxOutputTokens?: number;
  supportsToolExamples?: boolean;
  supportsThinking?: boolean;
  requiresThinking?: boolean;
  thinkingFields?: Record<string, unknown>;
  supportsVision?: boolean;
  pricingInput?: number;
  pricingOutput?: number;
  pricingCacheWrite?: number;
  pricingCacheRead?: number;
  pricingFastInput?: number;
  pricingFastOutput?: number;
  like?: string;
}

export interface OverrideFields {
  contextWindow?: number;
  maxOutputTokens?: number;
  supportsThinking?: boolean;
  supportsVision?: boolean;
  base?: string;
  pathPrefix?: string;
  like?: string;
}

export interface ProviderOverride {
  fields: OverrideFields;
  models?: Record<string, OverrideFields>;
}

export interface ProviderDef {
  slug: string;
  displayName?: string;
  protocol?: ProviderProtocol;
  baseUrl?: string;
  plan?: string;
  apiKeyEnv?: string;
  apiKey?: string;
  defaultModel?: string;
  topP?: number;
  discoverModels?: boolean;
  headers?: Record<string, string>;
  subsidisedBy?: string;
  supportsDeferredTools?: boolean;
  enableFreeModels?: boolean;
  contextWindow?: number;
  overrides?: Record<string, ProviderOverride>;
  models?: ModelDef[];
}

export interface UiFileConfig {
  splashAnimation?: boolean;
  scrollbar?: boolean;
  inlineImages?: boolean;
  notifications?: string;
  programStatus?: boolean;
  flashDurationMs?: number;
  typewriterMsPerChar?: number;
  mouseScrollLines?: number;
  thinkingLines?: number;
  theme?: string | { light: string; dark: string };
  clockFormat?: string;
  toolOutputLines?: Record<string, number>;
  maxInputLines?: number;
}

export interface AgentFileConfig {
  maxOutputBytes?: number;
  maxOutputLines?: number;
  maxContinuationTurns?: number;
  maxTurnOutput?: number;
  compactionBuffer?: number | string;
  compactionInstructions?: string;
  postCompactionInstructions?: string;
  staleReadCheck?: boolean;
  rtk?: boolean;
  shell?: string;
  thinkingDisplay?: string;
}

export interface ProviderSectionConfig {
  defaultModel?: string;
  allowedModels?: string[];
  excludedModels?: string[];
  connectTimeoutSecs?: number;
  lowSpeedTimeoutSecs?: number;
  streamTimeoutSecs?: number;
  retryBaseMs?: number;
  retryMaxMs?: number;
  maxRetries?: number;
  maxTimeoutRetries?: number;
}

export interface StorageFileConfig {
  maxLogBytesMb?: number;
  maxLogFiles?: number;
  inputHistorySize?: number;
}

export interface NetFileConfig {
  allowedPrivateHosts?: string[];
}

export interface TrustFileConfig {
  paths?: string[];
  prompt?: boolean;
}

export interface InstructionsFileConfig {
  files?: string[];
  overrides?: Array<{ path?: string; remote?: string; files?: string[] }>;
}

export interface TelemetryFileConfig {
  enabled?: boolean;
  metricsExporter?: string;
  logsExporter?: string;
  protocol?: string;
  endpoint?: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
  compression?: string;
}

export interface InitLuaConfig {
  alwaysYolo?: boolean;
  alwaysFast?: boolean;
  alwaysWorkflow?: boolean;
  alwaysThinking?: boolean | number | string;
  contextWindow?: number;
  ui?: UiFileConfig;
  agent?: AgentFileConfig;
  provider?: ProviderSectionConfig;
  storage?: StorageFileConfig;
  net?: NetFileConfig;
  trust?: TrustFileConfig;
  instructions?: InstructionsFileConfig;
  telemetry?: TelemetryFileConfig;
  plugins?: Record<string, { enabled?: boolean; [key: string]: unknown }>;
}

export interface InitLuaFile {
  parsed: InitLuaConfig | null;
  raw: string;
  hasExtraCode: boolean;
}

export interface CommandFile {
  name: string;
  description?: string;
  argumentHint?: string;
  body: string;
  path: string;
}

export interface TrustInfo {
  trusted: boolean;
  path: string;
  storedPaths: string[];
}

export interface LevelSnapshot {
  level: ConfigLevel;
  dir: string;
  exists: boolean;
  mcp: McpFile;
  permissions: PermissionsFile;
  providers: ProviderDef[];
  initLua: InitLuaFile;
  commands: CommandFile[];
  errors: string[];
}