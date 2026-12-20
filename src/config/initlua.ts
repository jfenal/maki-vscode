import * as fs from 'fs/promises';
import * as path from 'path';
import {
  AgentFileConfig,
  InitLuaConfig,
  InstructionsFileConfig,
  InitLuaFile,
  NetFileConfig,
  ProviderSectionConfig,
  StorageFileConfig,
  TelemetryFileConfig,
  TrustFileConfig,
  UiFileConfig,
} from './types';

export const INIT_LUA_FILE = 'init.lua';

export type LuaValue = string | number | boolean | null | LuaValue[] | LuaTable;
export interface LuaTable {
  [key: string]: LuaValue;
}

interface Token {
  kind: 'name' | 'string' | 'number' | 'punct' | 'keyword' | 'comment';
  value: string;
  pos: number;
}

class LuaParseError extends Error {}

const PUNCT = new Set(['{', '}', '(', ')', '[', ']', '=', ',', ';', '.', ':', '-']);

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (ch === '\n' || ch === ' ' || ch === '\r' || ch === '\t') {
      i++;
      continue;
    }
    if (ch === '-' && source[i + 1] === '-') {
      if (source.startsWith('--[[', i)) {
        const end = source.indexOf(']]', i + 4);
        if (end === -1) throw new LuaParseError('unterminated long comment');
        tokens.push({ kind: 'comment', value: source.slice(i, end + 2), pos: i });
        i = end + 2;
      } else {
        const end = source.indexOf('\n', i);
        const stop = end === -1 ? source.length : end;
        tokens.push({ kind: 'comment', value: source.slice(i, stop), pos: i });
        i = stop;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let out = '';
      i++;
      while (i < source.length && source[i] !== quote) {
        if (source[i] === '\\') {
          const esc = decodeEscape(source, i + 1);
          out += esc.value;
          i = esc.next;
        } else if (source[i] === '\n') {
          throw new LuaParseError('unterminated string');
        } else {
          out += source[i];
          i++;
        }
      }
      if (i >= source.length) throw new LuaParseError('unterminated string');
      i++;
      tokens.push({ kind: 'string', value: out, pos: i });
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(source[i + 1] ?? ''))) {
      const match = /^[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?/.exec(source.slice(i));
      if (!match) throw new LuaParseError(`invalid number at offset ${i}`);
      tokens.push({ kind: 'number', value: match[0], pos: i });
      i += match[0].length;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      const match = /^[A-Za-z_][A-Za-z0-9_]*/.exec(source.slice(i))!;
      const word = match[0];
      const kind = word === 'true' || word === 'false' || word === 'nil' ? 'keyword' : 'name';
      tokens.push({ kind, value: word, pos: i });
      i += word.length;
      continue;
    }
    if (PUNCT.has(ch)) {
      tokens.push({ kind: 'punct', value: ch, pos: i });
      i++;
      continue;
    }
    throw new LuaParseError(`unexpected character "${ch}" at offset ${i}`);
  }
  return tokens;
}

// Decodes the escape sequence starting at `source[i]` (the character after the backslash).
// Supports Lua's single-char escapes, \ddd (1-3 decimal digits), \xXX, and \u{XXX}.
// Returns the decoded text and the index just past the whole sequence.
function decodeEscape(source: string, i: number): { value: string; next: number } {
  const ch = source[i];
  if (ch === undefined) throw new LuaParseError('unterminated string');
  switch (ch) {
    case 'n':
      return { value: '\n', next: i + 1 };
    case 't':
      return { value: '\t', next: i + 1 };
    case 'r':
      return { value: '\r', next: i + 1 };
    case 'a':
      return { value: '\x07', next: i + 1 };
    case 'b':
      return { value: '\b', next: i + 1 };
    case 'f':
      return { value: '\f', next: i + 1 };
    case 'v':
      return { value: '\v', next: i + 1 };
    case '\\':
      return { value: '\\', next: i + 1 };
    case '"':
      return { value: '"', next: i + 1 };
    case "'":
      return { value: "'", next: i + 1 };
    case '\n':
      return { value: '', next: i + 1 };
    case 'x': {
      const hex = /^x([0-9A-Fa-f]{2})/.exec(source.slice(i));
      if (!hex) throw new LuaParseError(`invalid \\x escape at offset ${i}`);
      return { value: String.fromCharCode(parseInt(hex[1], 16)), next: i + 3 };
    }
    case 'u': {
      const uni = /^u\{([0-9A-Fa-f]{1,6})\}/.exec(source.slice(i));
      if (!uni) throw new LuaParseError(`invalid \\u{} escape at offset ${i}`);
      return { value: String.fromCodePoint(parseInt(uni[1], 16)), next: i + uni[0].length };
    }
    default: {
      if (/[0-9]/.test(ch)) {
        const digits = /^[0-9]{1,3}/.exec(source.slice(i))![0];
        const code = parseInt(digits, 10);
        if (code > 255) throw new LuaParseError(`decimal escape out of range at offset ${i}`);
        return { value: String.fromCharCode(code), next: i + digits.length };
      }
      return { value: ch, next: i + 1 };
    }
  }
}

class TableParser {
  private tokens: Token[];
  private pos = 0;

  constructor(tokens: Token[]) {
    this.tokens = tokens;
  }

  parseValue(): LuaValue {
    const token = this.peek();
    if (!token) throw new LuaParseError('unexpected end of input');
    if (token.kind === 'punct' && token.value === '{') return this.parseTable();
    if (token.kind === 'string') {
      this.pos++;
      return token.value;
    }
    if (token.kind === 'number') {
      this.pos++;
      const n = Number(token.value);
      if (Number.isNaN(n)) throw new LuaParseError(`invalid number ${token.value}`);
      return n;
    }
    if (token.kind === 'keyword') {
      this.pos++;
      if (token.value === 'true') return true;
      if (token.value === 'false') return false;
      return null;
    }
    if (token.kind === 'punct' && token.value === '-') {
      this.pos++;
      const next = this.parseValue();
      if (typeof next !== 'number') throw new LuaParseError('only numbers can be negated');
      return -next;
    }
    throw new LuaParseError(`unsupported value at offset ${token.pos}: "${token.value}"`);
  }

  parseTable(): LuaTable | LuaValue[] {
    this.expect('{');
    const fields: Array<{ key: string | null; value: LuaValue }> = [];
    for (;;) {
      this.skipSeparators();
      const token = this.peek();
      if (!token) throw new LuaParseError('unterminated table');
      if (token.kind === 'punct' && token.value === '}') {
        this.pos++;
        break;
      }
      fields.push(this.parseField());
    }
    const hasNamedKeys = fields.some(field => field.key !== null);
    if (!hasNamedKeys) {
      return fields.map(field => field.value);
    }
    const table: LuaTable = {};
    let index = 1;
    for (const field of fields) {
      if (field.key === null) {
        table[String(index++)] = field.value;
      } else {
        table[field.key] = field.value;
      }
    }
    return table;
  }

  private parseField(): { key: string | null; value: LuaValue } {
    const token = this.peek();
    if (!token) throw new LuaParseError('unexpected end of table');
    if (token.kind === 'punct' && token.value === '[') {
      this.pos++;
      const keyToken = this.peek();
      if (!keyToken || (keyToken.kind !== 'string' && keyToken.kind !== 'number')) {
        throw new LuaParseError('only string or number table keys are supported in [..]');
      }
      this.pos++;
      this.expect(']');
      this.expect('=');
      const value = this.parseValue();
      const key = keyToken.kind === 'number' ? null : keyToken.value;
      return { key, value };
    }
    if (token.kind === 'name') {
      this.pos++;
      const next = this.peek();
      if (next && next.kind === 'punct' && next.value === '=') {
        this.pos++;
        return { key: token.value, value: this.parseValue() };
      }
      throw new LuaParseError(`unsupported construct after name "${token.value}" at offset ${token.pos}`);
    }
    const value = this.parseValue();
    return { key: null, value };
  }

  private peek(): Token | undefined {
    return this.tokens[this.pos];
  }

  remaining(): boolean {
    return this.pos < this.tokens.length;
  }

  private expect(value: string): void {
    const token = this.peek();
    if (!token || token.kind !== 'punct' || token.value !== value) {
      throw new LuaParseError(`expected "${value}"`);
    }
    this.pos++;
  }

  private skipSeparators(): void {
    while (this.peek() && this.peek()!.kind === 'punct' && (this.peek()!.value === ',' || this.peek()!.value === ';')) {
      this.pos++;
    }
  }
}

function findSetupCall(tokens: Token[]): { name: number; start: number } | undefined {
  for (let i = 0; i < tokens.length - 3; i++) {
    const t = tokens[i];
    if (t.kind !== 'name' || t.value !== 'maki') continue;
    if (tokens[i + 1]?.kind === 'punct' && tokens[i + 1].value === '.') {
      if (tokens[i + 2]?.kind === 'name' && tokens[i + 2].value === 'setup') {
        if (tokens[i + 3]?.kind === 'punct' && tokens[i + 3].value === '(') {
          return { name: i, start: i + 3 };
        }
      }
    }
  }
  return undefined;
}

function matchParen(tokens: Token[], open: number): number {
  let depth = 0;
  for (let i = open; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.kind === 'punct' && token.value === '(') depth++;
    if (token.kind === 'punct' && token.value === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

export function parseInitLua(text: string): InitLuaFile {
  try {
    const tokens = tokenize(text);
    const meaningful = tokens.filter(t => t.kind !== 'comment');
    const call = findSetupCall(meaningful);
    if (!call) {
      return { parsed: null, raw: text, hasExtraCode: meaningful.length > 0 };
    }
    const close = matchParen(meaningful, call.start);
    if (close === -1) {
      return { parsed: null, raw: text, hasExtraCode: true };
    }
    const inner = meaningful.slice(call.start + 1, close);
    if (!inner.length) {
      return { parsed: null, raw: text, hasExtraCode: true };
    }
    const parser = new TableParser(inner);
    const value = parser.parseTable();
    if (parser.remaining()) {
      throw new LuaParseError('unsupported argument after maki.setup table');
    }
    const afterCall = meaningful.slice(close + 1);
    const beforeCall = meaningful.slice(0, call.name);
    const hasExtraCode = beforeCall.length > 0 || afterCall.length > 0;
    const parsed = Array.isArray(value) ? (value.length === 0 ? {} : null) : treeToConfig(value as LuaTable);
    return { parsed, raw: text, hasExtraCode };
  } catch {
    return { parsed: null, raw: text, hasExtraCode: true };
  }
}

function tableOf(value: LuaValue | undefined): LuaTable | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as LuaTable;
  return undefined;
}

function asBool(value: LuaValue | undefined): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined;
}

function asNumber(value: LuaValue | undefined): number | undefined {
  return typeof value === 'number' ? value : undefined;
}

function asString(value: LuaValue | undefined): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function asStringArray(value: LuaValue | undefined): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string') return undefined;
    out.push(entry);
  }
  return out.length ? out : undefined;
}

function treeToConfig(table: LuaTable): InitLuaConfig {
  const config: InitLuaConfig = {};
  const alwaysYolo = asBool(table.always_yolo);
  if (alwaysYolo !== undefined) config.alwaysYolo = alwaysYolo;
  const alwaysFast = asBool(table.always_fast);
  if (alwaysFast !== undefined) config.alwaysFast = alwaysFast;
  const alwaysWorkflow = asBool(table.always_workflow);
  if (alwaysWorkflow !== undefined) config.alwaysWorkflow = alwaysWorkflow;
  const thinking = table.always_thinking;
  if (typeof thinking === 'boolean' || typeof thinking === 'number' || typeof thinking === 'string') {
    config.alwaysThinking = thinking;
  }
  const contextWindow = asNumber(table.context_window);
  if (contextWindow !== undefined) config.contextWindow = contextWindow;

  const ui = tableOf(table.ui);
  if (ui) {
    const section: UiFileConfig = {};
    const splash = asBool(ui.splash_animation);
    if (splash !== undefined) section.splashAnimation = splash;
    const scrollbar = asBool(ui.scrollbar);
    if (scrollbar !== undefined) section.scrollbar = scrollbar;
    const inlineImages = asBool(ui.inline_images);
    if (inlineImages !== undefined) section.inlineImages = inlineImages;
    const notifications = asString(ui.notifications);
    if (notifications !== undefined) section.notifications = notifications;
    const programStatus = asBool(ui.program_status);
    if (programStatus !== undefined) section.programStatus = programStatus;
    const flash = asNumber(ui.flash_duration_ms);
    if (flash !== undefined) section.flashDurationMs = flash;
    const typewriter = asNumber(ui.typewriter_ms_per_char);
    if (typewriter !== undefined) section.typewriterMsPerChar = typewriter;
    const mouseScroll = asNumber(ui.mouse_scroll_lines);
    if (mouseScroll !== undefined) section.mouseScrollLines = mouseScroll;
    const thinkingLines = asNumber(ui.thinking_lines);
    if (thinkingLines !== undefined) section.thinkingLines = thinkingLines;
    const theme = tableOf(ui.theme);
    if (theme) {
      const light = asString(theme.light);
      const dark = asString(theme.dark);
      if (light && dark) section.theme = { light, dark };
    } else {
      const themeName = asString(ui.theme);
      if (themeName !== undefined) section.theme = themeName;
    }
    const clockFormat = asString(ui.clock_format);
    if (clockFormat !== undefined) section.clockFormat = clockFormat;
    const toolLines = tableOf(ui.tool_output_lines);
    if (toolLines) {
      const out: Record<string, number> = {};
      for (const [key, value] of Object.entries(toolLines)) {
        const n = asNumber(value);
        if (n !== undefined) out[key] = n;
      }
      if (Object.keys(out).length) section.toolOutputLines = out;
    }
    const maxInputLines = asNumber(ui.max_input_lines);
    if (maxInputLines !== undefined) section.maxInputLines = maxInputLines;
    if (Object.keys(section).length) config.ui = section;
  }

  const agent = tableOf(table.agent);
  if (agent) {
    const section: AgentFileConfig = {};
    const maxOutputBytes = asNumber(agent.max_output_bytes);
    if (maxOutputBytes !== undefined) section.maxOutputBytes = maxOutputBytes;
    const maxOutputLines = asNumber(agent.max_output_lines);
    if (maxOutputLines !== undefined) section.maxOutputLines = maxOutputLines;
    const maxContinuation = asNumber(agent.max_continuation_turns);
    if (maxContinuation !== undefined) section.maxContinuationTurns = maxContinuation;
    const maxTurnOutput = asNumber(agent.max_turn_output);
    if (maxTurnOutput !== undefined) section.maxTurnOutput = maxTurnOutput;
    const buffer = agent.compaction_buffer;
    if (typeof buffer === 'number') section.compactionBuffer = buffer;
    else if (typeof buffer === 'string' && /^\d+%$/.test(buffer)) section.compactionBuffer = buffer;
    const compactionInstructions = asString(agent.compaction_instructions);
    if (compactionInstructions !== undefined) section.compactionInstructions = compactionInstructions;
    const postCompaction = asString(agent.post_compaction_instructions);
    if (postCompaction !== undefined) section.postCompactionInstructions = postCompaction;
    const staleReadCheck = asBool(agent.stale_read_check);
    if (staleReadCheck !== undefined) section.staleReadCheck = staleReadCheck;
    const rtk = asBool(agent.rtk);
    if (rtk !== undefined) section.rtk = rtk;
    const shell = agent.shell;
    if (shell === 'auto' || typeof shell === 'string') section.shell = shell;
    const thinkingDisplay = asString(agent.thinking_display);
    if (thinkingDisplay !== undefined) section.thinkingDisplay = thinkingDisplay;
    if (Object.keys(section).length) config.agent = section;
  }

  const provider = tableOf(table.provider);
  if (provider) {
    const section: ProviderSectionConfig = {};
    const defaultModel = asString(provider.default_model);
    if (defaultModel !== undefined) section.defaultModel = defaultModel;
    const allowedModels = asStringArray(provider.allowed_models);
    if (allowedModels) section.allowedModels = allowedModels;
    const excludedModels = asStringArray(provider.excluded_models);
    if (excludedModels) section.excludedModels = excludedModels;
    const connectTimeout = asNumber(provider.connect_timeout_secs);
    if (connectTimeout !== undefined) section.connectTimeoutSecs = connectTimeout;
    const lowSpeedTimeout = asNumber(provider.low_speed_timeout_secs);
    if (lowSpeedTimeout !== undefined) section.lowSpeedTimeoutSecs = lowSpeedTimeout;
    const streamTimeout = asNumber(provider.stream_timeout_secs);
    if (streamTimeout !== undefined) section.streamTimeoutSecs = streamTimeout;
    const retryBase = asNumber(provider.retry_base_ms);
    if (retryBase !== undefined) section.retryBaseMs = retryBase;
    const retryMax = asNumber(provider.retry_max_ms);
    if (retryMax !== undefined) section.retryMaxMs = retryMax;
    const maxRetries = asNumber(provider.max_retries);
    if (maxRetries !== undefined) section.maxRetries = maxRetries;
    const maxTimeoutRetries = asNumber(provider.max_timeout_retries);
    if (maxTimeoutRetries !== undefined) section.maxTimeoutRetries = maxTimeoutRetries;
    if (Object.keys(section).length) config.provider = section;
  }

  const storage = tableOf(table.storage);
  if (storage) {
    const section: StorageFileConfig = {};
    const maxLogBytes = asNumber(storage.max_log_bytes_mb);
    if (maxLogBytes !== undefined) section.maxLogBytesMb = maxLogBytes;
    const maxLogFiles = asNumber(storage.max_log_files);
    if (maxLogFiles !== undefined) section.maxLogFiles = maxLogFiles;
    const inputHistory = asNumber(storage.input_history_size);
    if (inputHistory !== undefined) section.inputHistorySize = inputHistory;
    if (Object.keys(section).length) config.storage = section;
  }

  const net = tableOf(table.net);
  if (net) {
    const section: NetFileConfig = {};
    const hosts = asStringArray(net.allowed_private_hosts);
    if (hosts) section.allowedPrivateHosts = hosts;
    if (Object.keys(section).length) config.net = section;
  }

  const trust = tableOf(table.trust);
  if (trust) {
    const section: TrustFileConfig = {};
    const paths = asStringArray(trust.paths);
    if (paths) section.paths = paths;
    const prompt = asBool(trust.prompt);
    if (prompt !== undefined) section.prompt = prompt;
    if (Object.keys(section).length) config.trust = section;
  }

  const telemetry = tableOf(table.telemetry);
  if (telemetry) {
    const section: TelemetryFileConfig = {};
    const enabled = asBool(telemetry.enabled);
    if (enabled !== undefined) section.enabled = enabled;
    const metricsExporter = asString(telemetry.metrics_exporter);
    if (metricsExporter !== undefined) section.metricsExporter = metricsExporter;
    const logsExporter = asString(telemetry.logs_exporter);
    if (logsExporter !== undefined) section.logsExporter = logsExporter;
    const protocol = asString(telemetry.protocol);
    if (protocol !== undefined) section.protocol = protocol;
    const endpoint = asString(telemetry.endpoint);
    if (endpoint !== undefined) section.endpoint = endpoint;
    const timeoutMs = asNumber(telemetry.timeout_ms);
    if (timeoutMs !== undefined) section.timeoutMs = timeoutMs;
    const compression = asString(telemetry.compression);
    if (compression !== undefined) section.compression = compression;
    const headers = tableOf(telemetry.headers);
    if (headers) {
      const out: Record<string, string> = {};
      for (const [key, value] of Object.entries(headers)) {
        const s = asString(value);
        if (s !== undefined) out[key] = s;
      }
      if (Object.keys(out).length) section.headers = out;
    }
    if (Object.keys(section).length) config.telemetry = section;
  }

  const plugins = tableOf(table.plugins);
  if (plugins) {
    const out: InitLuaConfig['plugins'] = {};
    for (const [name, value] of Object.entries(plugins)) {
      const entry = tableOf(value);
      if (!entry) continue;
      const plugin: { enabled?: boolean; [key: string]: unknown } = {};
      const enabled = asBool(entry.enabled);
      if (enabled !== undefined) plugin.enabled = enabled;
      for (const [key, entryValue] of Object.entries(entry)) {
        if (key !== 'enabled') plugin[key] = entryValue;
      }
      out[name] = plugin;
    }
    if (Object.keys(out).length) config.plugins = out;
  }

  const instructions = tableOf(table.instructions);
  if (instructions) {
    const section: InstructionsFileConfig = {};
    const files = asStringArray(instructions.files);
    if (files !== undefined) section.files = files;
    if (Array.isArray(instructions.overrides)) {
      const overrides: NonNullable<InstructionsFileConfig['overrides']> = [];
      for (const entry of instructions.overrides) {
        const override = tableOf(entry);
        if (!override) continue;
        const item: { path?: string; remote?: string; files?: string[] } = {};
        const overridePath = asString(override.path);
        if (overridePath !== undefined) item.path = overridePath;
        const remote = asString(override.remote);
        if (remote !== undefined) item.remote = remote;
        const overrideFiles = asStringArray(override.files);
        if (overrideFiles !== undefined) item.files = overrideFiles;
        overrides.push(item);
      }
      if (overrides.length) section.overrides = overrides;
    }
    if (Object.keys(section).length) config.instructions = section;
  }

  return config;
}

// JSON.stringify is not a valid Lua string serializer: \u00XX escapes do not exist in Lua.
// Control characters use the portable 3-digit decimal escape (\0NN); everything else, including
// UTF-8 text, is emitted literally.
function luaString(value: string): string {
  let out = '"';
  for (const ch of value) {
    switch (ch) {
      case '"':
        out += '\\"';
        break;
      case '\\':
        out += '\\\\';
        break;
      case '\n':
        out += '\\n';
        break;
      case '\r':
        out += '\\r';
        break;
      case '\t':
        out += '\\t';
        break;
      default: {
        const code = ch.codePointAt(0) as number;
        if (code < 0x20 || code === 0x7f) {
          // Always 3 digits so a following digit cannot be absorbed into the escape.
          out += `\\${code.toString(10).padStart(3, '0')}`;
        } else {
          out += ch;
        }
      }
    }
  }
  return `${out}"`;
}

function luaLiteral(value: LuaValue, indent = 0): string {
  const pad = '  '.repeat(indent);
  const inner = '  '.repeat(indent + 1);
  if (value === null) return 'nil';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return String(value);
  if (typeof value === 'string') return luaString(value);
  if (Array.isArray(value)) {
    if (!value.length) return '{}';
    const items = value.map(item => luaLiteral(item, indent));
    if (items.every(item => item.length <= 60)) return `{ ${items.join(', ')} }`;
    return `{\n${value.map(item => `${inner}${luaLiteral(item, indent + 1)},`).join('\n')}\n${pad}}`;
  }
  const table = value as LuaTable;
  const keys = Object.keys(table);
  if (!keys.length) return '{}';
  const lines = keys.map(key => `${inner}${keyName(key)} = ${luaLiteral(table[key], indent + 1)}`);
  return `{\n${lines.join(',\n')}\n${pad}}`;
}

// All Lua reserved words; none may appear as a bare table key.
const LUA_RESERVED = new Set([
  'and', 'break', 'do', 'else', 'elseif', 'end', 'false', 'for', 'function', 'goto',
  'if', 'in', 'local', 'nil', 'not', 'or', 'repeat', 'return', 'then', 'true', 'until', 'while',
]);

function keyName(key: string): string {
  if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) && !LUA_RESERVED.has(key)) {
    return key;
  }
  // Quoted keys must be bracketed in a table constructor: ["key"] = value, not "key" = value.
  return `[${JSON.stringify(key)}]`;
}

export function serializeInitLua(config: InitLuaConfig): string {
  const entries: string[] = [];
  const scalar = (key: string, value: LuaValue): void => {
    entries.push(`${keyName(key)} = ${luaLiteral(value)}`);
  };
  const section = (key: string, fields: Array<[string, LuaValue]>): void => {
    const present = fields.filter(([, value]) => value !== undefined);
    if (!present.length) return;
    const body = present.map(([fieldKey, value]) => `  ${keyName(fieldKey)} = ${luaLiteral(value, 1)}`);
    entries.push(`${keyName(key)} = {\n${body.join(',\n')},\n}`);
  };

  if (config.alwaysYolo !== undefined) scalar('always_yolo', config.alwaysYolo);
  if (config.alwaysFast !== undefined) scalar('always_fast', config.alwaysFast);
  if (config.alwaysWorkflow !== undefined) scalar('always_workflow', config.alwaysWorkflow);
  if (config.alwaysThinking !== undefined) scalar('always_thinking', config.alwaysThinking);
  if (config.contextWindow !== undefined) scalar('context_window', config.contextWindow);

  if (config.ui) {
    const ui = config.ui;
    const fields: Array<[string, LuaValue]> = [];
    if (ui.splashAnimation !== undefined) fields.push(['splash_animation', ui.splashAnimation]);
    if (ui.scrollbar !== undefined) fields.push(['scrollbar', ui.scrollbar]);
    if (ui.inlineImages !== undefined) fields.push(['inline_images', ui.inlineImages]);
    if (ui.notifications !== undefined) fields.push(['notifications', ui.notifications]);
    if (ui.programStatus !== undefined) fields.push(['program_status', ui.programStatus]);
    if (ui.flashDurationMs !== undefined) fields.push(['flash_duration_ms', ui.flashDurationMs]);
    if (ui.typewriterMsPerChar !== undefined) fields.push(['typewriter_ms_per_char', ui.typewriterMsPerChar]);
    if (ui.mouseScrollLines !== undefined) fields.push(['mouse_scroll_lines', ui.mouseScrollLines]);
    if (ui.thinkingLines !== undefined) fields.push(['thinking_lines', ui.thinkingLines]);
    if (typeof ui.theme === 'string') fields.push(['theme', ui.theme]);
    else if (ui.theme) fields.push(['theme', { light: ui.theme.light, dark: ui.theme.dark }]);
    if (ui.clockFormat !== undefined) fields.push(['clock_format', ui.clockFormat]);
    if (ui.toolOutputLines) fields.push(['tool_output_lines', ui.toolOutputLines]);
    if (ui.maxInputLines !== undefined) fields.push(['max_input_lines', ui.maxInputLines]);
    section('ui', fields);
  }

  if (config.agent) {
    const agent = config.agent;
    const fields: Array<[string, LuaValue]> = [];
    if (agent.maxOutputBytes !== undefined) fields.push(['max_output_bytes', agent.maxOutputBytes]);
    if (agent.maxOutputLines !== undefined) fields.push(['max_output_lines', agent.maxOutputLines]);
    if (agent.maxContinuationTurns !== undefined) fields.push(['max_continuation_turns', agent.maxContinuationTurns]);
    if (agent.maxTurnOutput !== undefined) fields.push(['max_turn_output', agent.maxTurnOutput]);
    if (agent.compactionBuffer !== undefined) fields.push(['compaction_buffer', agent.compactionBuffer]);
    if (agent.compactionInstructions !== undefined) fields.push(['compaction_instructions', agent.compactionInstructions]);
    if (agent.postCompactionInstructions !== undefined) {
      fields.push(['post_compaction_instructions', agent.postCompactionInstructions]);
    }
    if (agent.staleReadCheck !== undefined) fields.push(['stale_read_check', agent.staleReadCheck]);
    if (agent.rtk !== undefined) fields.push(['rtk', agent.rtk]);
    if (agent.shell !== undefined) fields.push(['shell', agent.shell]);
    if (agent.thinkingDisplay !== undefined) fields.push(['thinking_display', agent.thinkingDisplay]);
    section('agent', fields);
  }

  if (config.provider) {
    const provider = config.provider;
    const fields: Array<[string, LuaValue]> = [];
    if (provider.defaultModel !== undefined) fields.push(['default_model', provider.defaultModel]);
    if (provider.allowedModels !== undefined) fields.push(['allowed_models', provider.allowedModels]);
    if (provider.excludedModels !== undefined) fields.push(['excluded_models', provider.excludedModels]);
    if (provider.connectTimeoutSecs !== undefined) fields.push(['connect_timeout_secs', provider.connectTimeoutSecs]);
    if (provider.lowSpeedTimeoutSecs !== undefined) fields.push(['low_speed_timeout_secs', provider.lowSpeedTimeoutSecs]);
    if (provider.streamTimeoutSecs !== undefined) fields.push(['stream_timeout_secs', provider.streamTimeoutSecs]);
    if (provider.retryBaseMs !== undefined) fields.push(['retry_base_ms', provider.retryBaseMs]);
    if (provider.retryMaxMs !== undefined) fields.push(['retry_max_ms', provider.retryMaxMs]);
    if (provider.maxRetries !== undefined) fields.push(['max_retries', provider.maxRetries]);
    if (provider.maxTimeoutRetries !== undefined) fields.push(['max_timeout_retries', provider.maxTimeoutRetries]);
    section('provider', fields);
  }

  if (config.storage) {
    const storage = config.storage;
    const fields: Array<[string, LuaValue]> = [];
    if (storage.maxLogBytesMb !== undefined) fields.push(['max_log_bytes_mb', storage.maxLogBytesMb]);
    if (storage.maxLogFiles !== undefined) fields.push(['max_log_files', storage.maxLogFiles]);
    if (storage.inputHistorySize !== undefined) fields.push(['input_history_size', storage.inputHistorySize]);
    section('storage', fields);
  }

  if (config.net) {
    const hosts = config.net.allowedPrivateHosts;
    if (hosts !== undefined) section('net', [['allowed_private_hosts', hosts]]);
  }

  if (config.trust) {
    const trust = config.trust;
    const fields: Array<[string, LuaValue]> = [];
    if (trust.paths !== undefined) fields.push(['paths', trust.paths]);
    if (trust.prompt !== undefined) fields.push(['prompt', trust.prompt]);
    section('trust', fields);
  }

  if (config.instructions) {
    const instructions = config.instructions;
    const fields: Array<[string, LuaValue]> = [];
    if (instructions.files !== undefined) fields.push(['files', instructions.files]);
    if (instructions.overrides !== undefined) {
      fields.push([
        'overrides',
        instructions.overrides.map(override => {
          const entry: LuaTable = {};
          if (override.path !== undefined) entry.path = override.path;
          if (override.remote !== undefined) entry.remote = override.remote;
          if (override.files !== undefined) entry.files = override.files;
          return entry;
        }),
      ]);
    }
    section('instructions', fields);
  }

  if (config.telemetry) {
    const telemetry = config.telemetry;
    const fields: Array<[string, LuaValue]> = [];
    if (telemetry.enabled !== undefined) fields.push(['enabled', telemetry.enabled]);
    if (telemetry.metricsExporter !== undefined) fields.push(['metrics_exporter', telemetry.metricsExporter]);
    if (telemetry.logsExporter !== undefined) fields.push(['logs_exporter', telemetry.logsExporter]);
    if (telemetry.protocol !== undefined) fields.push(['protocol', telemetry.protocol]);
    if (telemetry.endpoint !== undefined) fields.push(['endpoint', telemetry.endpoint]);
    if (telemetry.headers) fields.push(['headers', telemetry.headers]);
    if (telemetry.timeoutMs !== undefined) fields.push(['timeout_ms', telemetry.timeoutMs]);
    if (telemetry.compression !== undefined) fields.push(['compression', telemetry.compression]);
    section('telemetry', fields);
  }

  if (config.plugins && Object.keys(config.plugins).length) {
    const pluginBlocks = Object.entries(config.plugins).map(([name, plugin]) => {
      const fields = Object.entries(plugin).map(
        ([key, value]) => `    ${keyName(key)} = ${luaLiteral(value as LuaValue, 2)}`,
      );
      return `  ${keyName(name)} = {\n${fields.join(',\n')},\n  }`;
    });
    entries.push(`plugins = {\n${pluginBlocks.join(',\n')},\n}`);
  }

  if (!entries.length) return '-- Edited with the maki-vscode settings UI.\nreturn {}\n';
  const body = entries.map(entry => entry.split('\n').map(line => `  ${line}`).join('\n')).join(',\n');
  return `-- Edited with the maki-vscode settings UI.\nmaki.setup({\n${body},\n})\n`;
}

export async function readInitLua(dir: string): Promise<{ file: InitLuaFile; exists: boolean }> {
  const file = path.join(dir, INIT_LUA_FILE);
  try {
    const text = await fs.readFile(file, 'utf8');
    return { file: parseInitLua(text), exists: true };
  } catch {
    return { file: { parsed: null, raw: '', hasExtraCode: false }, exists: false };
  }
}

export async function writeInitLua(dir: string, config: InitLuaConfig): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, INIT_LUA_FILE), serializeInitLua(config), 'utf8');
}