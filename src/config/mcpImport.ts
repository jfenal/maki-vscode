import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import * as Toml from '@iarna/toml';
import { readMcpFile, validateServerName, writeMcpFile } from './mcp';
import { projectConfigDir, userConfigDir } from './paths';
import { McpServerConfig } from './types';

export interface DiscoveredServer {
  id: string;
  name: string;
  sources: string[];
  preview: string;
  config: McpServerConfig;
}

export interface ExistingServer {
  name: string;
  key: string;
}

export interface McpImportDiscovery {
  servers: DiscoveredServer[];
  existing: { user: ExistingServer[]; project: ExistingServer[] };
  notes: string[];
}

/** True when a command element invokes the `mcp-remote` stdio-to-HTTP proxy (bare, versioned, or pathed). */
function isMcpRemote(arg: string): boolean {
  return arg.split(/[@/\\]/).some(part => part === 'mcp-remote');
}

/**
 * The effective remote endpoint of a server. `mcp-remote <url>` wrappers are normalised to the
 * bare URL so that a stdio-proxy entry and a direct URL entry for the same service compare equal.
 */
function endpointOf(config: McpServerConfig): string | undefined {
  if (config.url) return config.url;
  if (config.command && config.command.length) {
    if (config.command.some(isMcpRemote)) {
      const urlArg = config.command.find(arg => /^https?:\/\//.test(arg));
      if (urlArg) return urlArg;
    }
  }
  return undefined;
}

/** Stable content fingerprint used to decide whether two servers are "the same" server. */
export function contentKey(config: McpServerConfig): string {
  const endpoint = endpointOf(config);
  if (endpoint) return `url:${endpoint}`;
  if (config.command && config.command.length) return `cmd:${config.command.join(' ')}`;
  return '';
}

export interface ImportSelection {
  id: string;
  name: string;
  toUser: boolean;
  toProject: boolean;
}

export interface ImportedServer {
  name: string;
  level: 'user' | 'project';
  config: McpServerConfig;
}

export interface ImportOutcome {
  added: string[];
  addedServers: ImportedServer[];
  skipped: string[];
  notes: string[];
}

function toStringMap(value: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(value)) {
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') out[k] = String(v);
  }
  return out;
}

/** Index of the next significant character after `from`, skipping whitespace and comments. */
function nextSignificant(text: string, from: number): number {
  const n = text.length;
  let j = from;
  for (;;) {
    while (j < n && /\s/.test(text[j])) j += 1;
    if (text[j] === '/' && j + 1 < n && text[j + 1] === '/') {
      while (j < n && text[j] !== '\n') j += 1;
    } else if (text[j] === '/' && j + 1 < n && text[j + 1] === '*') {
      j += 2;
      while (j + 1 < n && !(text[j] === '*' && text[j + 1] === '/')) j += 1;
      j += 2;
    } else {
      return j;
    }
  }
}

/** Strip // and /* *​/ comments and trailing commas without touching string contents. */
function parseJsonLenient(text: string): unknown {
  const stripped: string[] = [];
  let i = 0;
  const n = text.length;
  let inString = false;
  let escaped = false;
  while (i < n) {
    const c = text[i];
    if (inString) {
      stripped.push(c);
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') inString = false;
      i += 1;
      continue;
    }
    if (c === '"') {
      inString = true;
      stripped.push(c);
      i += 1;
      continue;
    }
    if (c === '/' && i + 1 < n && text[i + 1] === '/') {
      while (i < n && text[i] !== '\n') i += 1;
      continue;
    }
    if (c === '/' && i + 1 < n && text[i + 1] === '*') {
      i += 2;
      while (i + 1 < n && !(text[i] === '*' && text[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }
    // Drop trailing commas — a comma whose next significant character is } or ]. Decided inside
    // the string-aware lexer so commas inside string literals are never touched.
    if (c === ',' && !inString) {
      const next = text[nextSignificant(text, i + 1)];
      if (next === '}' || next === ']') {
        i += 1;
        continue;
      }
    }
    stripped.push(c);
    i += 1;
  }
  return JSON.parse(stripped.join(''));
}

/** Convert a Claude/Cursor/Codex-style server object into a maki McpServerConfig. */
function toMcpServerConfig(name: string, raw: unknown): McpServerConfig | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const t = raw as Record<string, unknown>;
  const config: McpServerConfig = { name, enabled: true };
  let hasTransport = false;
  if (typeof t.command === 'string' && t.command.trim()) {
    const args = Array.isArray(t.args) ? t.args.filter((a): a is string => typeof a === 'string') : [];
    config.command = [t.command, ...args];
    hasTransport = true;
  } else if (typeof t.url === 'string' && t.url.trim()) {
    config.url = t.url;
    hasTransport = true;
    if (t.headers && typeof t.headers === 'object' && !Array.isArray(t.headers)) {
      config.headers = toStringMap(t.headers as Record<string, unknown>);
    }
  }
  if (!hasTransport) return undefined;
  if (t.env && typeof t.env === 'object' && !Array.isArray(t.env)) {
    config.environment = toStringMap(t.env as Record<string, unknown>);
  }
  return config;
}

function extractFromMap(
  map: Record<string, unknown>,
  source: string,
  servers: DiscoveredServer[],
): void {
  for (const [name, raw] of Object.entries(map)) {
    const config = toMcpServerConfig(name, raw);
    if (!config) continue;
    servers.push({
      id: `${source}::${name}`,
      name,
      sources: [source],
      preview: config.command ? config.command.join(' ') : (config.url ?? ''),
      config,
    });
  }
}

/** Pull servers out of a parsed config object that wraps them under mcpServers / mcp_servers. */
function extractFromRoot(root: unknown, source: string, servers: DiscoveredServer[], allowRootMap = false): void {
  if (!root || typeof root !== 'object' || Array.isArray(root)) return;
  const obj = root as Record<string, unknown>;
  const wrapper = obj.mcpServers ?? obj.mcp_servers;
  if (wrapper && typeof wrapper === 'object' && !Array.isArray(wrapper)) {
    extractFromMap(wrapper as Record<string, unknown>, source, servers);
    return;
  }
  if (allowRootMap) {
    // Some configs place the server map at the top level. Only accept when every value
    // looks like a server (has command or url), to avoid misreading arbitrary settings.
    const entries = Object.entries(obj);
    if (entries.length > 0 && entries.every(([, v]) => v && typeof v === 'object' && !Array.isArray(v))) {
      extractFromMap(obj, source, servers);
    }
  }
}

async function readText(file: string): Promise<string | undefined> {
  try {
    return await fs.readFile(file, 'utf8');
  } catch {
    return undefined;
  }
}

async function scanJsonFile(file: string, source: string, servers: DiscoveredServer[], notes: string[], allowRootMap = false): Promise<void> {
  const text = await readText(file);
  if (text === undefined) return;
  let root: unknown;
  try {
    root = parseJsonLenient(text);
  } catch (err) {
    notes.push(`${source}: could not parse ${file} (${(err as Error).message}).`);
    return;
  }
  extractFromRoot(root, source, servers, allowRootMap);
}

async function scanTomlFile(file: string, source: string, servers: DiscoveredServer[], notes: string[]): Promise<void> {
  const text = await readText(file);
  if (text === undefined) return;
  let root: Toml.JsonMap;
  try {
    root = Toml.parse(text);
  } catch (err) {
    notes.push(`${source}: could not parse ${file} (${(err as Error).message}).`);
    return;
  }
  const section = (root as Record<string, unknown>).mcp_servers ?? (root as Record<string, unknown>).mcpServers;
  if (section && typeof section === 'object' && !Array.isArray(section)) {
    extractFromMap(section as Record<string, unknown>, source, servers);
  }
}

function claudeDesktopPath(): string {
  const home = os.homedir();
  if (process.platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json');
  }
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    return path.join(appData, 'Claude', 'claude_desktop_config.json');
  }
  const base = process.env.XDG_CONFIG_HOME || path.join(home, '.config');
  return path.join(base, 'Claude', 'claude_desktop_config.json');
}

const AGENTS_FILES = ['mcp.json', 'mcp_config.json', 'config.json', 'settings.json'];

async function scanAgentsDir(dir: string, source: string, servers: DiscoveredServer[], notes: string[]): Promise<void> {
  for (const file of AGENTS_FILES) {
    await scanJsonFile(path.join(dir, file), source, servers, notes, true);
  }
}

/** Merge servers that share a name across sources; the first scanned config wins. */
function dedupeByName(servers: DiscoveredServer[]): DiscoveredServer[] {
  const byName = new Map<string, DiscoveredServer>();
  for (const server of servers) {
    const existing = byName.get(server.name);
    if (existing) existing.sources.push(...server.sources);
    else byName.set(server.name, server);
  }
  return [...byName.values()];
}

/**
 * Merge servers that point at the same endpoint even when different tools registered them under
 * different names (e.g. `dataverse-mcp` with a url vs `dataverse` launched via `mcp-remote <url>`).
 * The first occurrence keeps its name and config; later occurrences only contribute their source chips.
 */
function dedupeByEndpoint(servers: DiscoveredServer[]): DiscoveredServer[] {
  const out: DiscoveredServer[] = [];
  const indexByKey = new Map<string, number>();
  for (const server of servers) {
    const key = contentKey(server.config);
    if (!key) {
      out.push(server);
      continue;
    }
    const index = indexByKey.get(key);
    if (index === undefined) {
      indexByKey.set(key, out.length);
      out.push(server);
    } else {
      out[index].sources.push(...server.sources);
    }
  }
  return out;
}

/** Scan every known MCP source and report candidates plus existing names per level. */
export async function discoverMcpImports(folder: string | undefined): Promise<McpImportDiscovery> {
  const notes: string[] = [];
  const servers: DiscoveredServer[] = [];
  const home = os.homedir();

  await scanJsonFile(claudeDesktopPath(), 'Claude Desktop', servers, notes);
  await scanJsonFile(path.join(home, '.claude.json'), 'Claude Code (user)', servers, notes);
  if (folder) {
    await scanJsonFile(path.join(folder, '.mcp.json'), 'Claude Code (project)', servers, notes);
  }
  await scanJsonFile(path.join(home, '.cursor', 'mcp.json'), 'Cursor', servers, notes);
  await scanJsonFile(path.join(home, '.gemini', 'config', 'mcp_config.json'), 'Antigravity', servers, notes);
  await scanAgentsDir(path.join(home, '.agents'), 'Agents (user)', servers, notes);
  if (folder) {
    await scanAgentsDir(path.join(folder, '.agents'), 'Agents (project)', servers, notes);
  }
  await scanTomlFile(path.join(home, '.codex', 'config.toml'), 'Codex CLI', servers, notes);

  const userExisting = (await readMcpFile(userConfigDir())).file.servers.map(s => ({ name: s.name, key: contentKey(s) }));
  const projectExisting = folder
    ? (await readMcpFile(await projectConfigDir(folder))).file.servers.map(s => ({ name: s.name, key: contentKey(s) }))
    : [];

  return { servers: dedupeByEndpoint(dedupeByName(servers)), existing: { user: userExisting, project: projectExisting }, notes };
}

/** Merge selected servers into the chosen level(s), skipping name collisions. */
export async function applyMcpImport(
  folder: string | undefined,
  configs: Map<string, McpServerConfig>,
  selections: ImportSelection[],
): Promise<ImportOutcome> {
  const outcome: ImportOutcome = { added: [], addedServers: [], skipped: [], notes: [] };
  const byLevel: Record<'user' | 'project', Array<{ name: string; config: McpServerConfig }>> = {
    user: [],
    project: [],
  };

  for (const selection of selections) {
    const base = configs.get(selection.id);
    if (!base) {
      outcome.skipped.push(`${selection.name} (unknown)`);
      continue;
    }
    const name = selection.name.trim() || base.name;
    // maki rejects servers whose names are not ASCII alphanumeric + dashes (1-64 chars) at
    // load time, so never write an invalid name into mcp.toml.
    if (validateServerName(name) !== undefined) {
      outcome.skipped.push(`${name} (invalid name: 1-64 chars of letters, digits, or dashes)`);
      continue;
    }
    const config: McpServerConfig = { ...base, name };
    if (selection.toUser) byLevel.user.push({ name, config });
    if (selection.toProject) byLevel.project.push({ name, config });
  }

  for (const level of ['user', 'project'] as const) {
    const entries = byLevel[level];
    if (!entries.length) continue;
    let dir: string;
    if (level === 'user') {
      dir = userConfigDir();
    } else {
      if (!folder) {
        outcome.notes.push('No workspace folder is open; project-level imports were skipped.');
        continue;
      }
      dir = await projectConfigDir(folder);
    }
    const { file, errors } = await readMcpFile(dir);
    if (errors.length) {
      // Never write over a file we could not parse — readMcpFile returns an empty server list on
      // failure, and writing that back would clobber the user's entire mcp.toml.
      outcome.notes.push(`${level}: import skipped — ${errors.join(' ')}`);
      continue;
    }
    const taken = new Set(file.servers.map(s => s.name));
    for (const entry of entries) {
      if (taken.has(entry.name)) {
        outcome.skipped.push(`${entry.name} (${level}: already exists)`);
        continue;
      }
      file.servers.push(entry.config);
      taken.add(entry.name);
      outcome.added.push(`${entry.name} → ${level}`);
      outcome.addedServers.push({ name: entry.name, level, config: entry.config });
    }
    if (file.servers.length) {
      await writeMcpFile(dir, file);
    }
  }

  return outcome;
}