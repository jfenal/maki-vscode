import * as fs from 'fs/promises';
import * as path from 'path';
import * as Toml from '@iarna/toml';
import { McpFile, McpServerConfig } from './types';

export const MCP_FILE = 'mcp.toml';

const SERVER_NAME_RE = /^[a-zA-Z0-9-]{1,64}$/;

export function validateServerName(name: string): string | undefined {
  if (!name) return 'Server name is required.';
  if (!SERVER_NAME_RE.test(name)) {
    return 'Server names must be 1-64 chars of letters, digits, or dashes.';
  }
  return undefined;
}

export function validateServer(server: McpServerConfig): string[] {
  const errors: string[] = [];
  const nameError = validateServerName(server.name);
  if (nameError) errors.push(server.name.trim() ? `${server.name}: ${nameError}` : nameError);
  if (!server.command && !server.url) errors.push(`${server.name}: set either command (stdio) or url (HTTP).`);
  if (server.command && server.url) errors.push(`${server.name}: set either command or url, not both.`);
  if (server.command && server.command.length === 0) errors.push(`${server.name}: command must not be empty.`);
  if (server.url && !/^https?:\/\//.test(server.url)) errors.push(`${server.name}: url must start with http:// or https://.`);
  if (server.timeout !== undefined && (!Number.isInteger(server.timeout) || server.timeout <= 0)) {
    errors.push(`${server.name}: timeout must be a positive integer in milliseconds.`);
  }
  if (server.startupTimeout !== undefined && (!Number.isInteger(server.startupTimeout) || server.startupTimeout <= 0)) {
    errors.push(`${server.name}: startup timeout must be a positive integer in milliseconds.`);
  }
  return errors;
}

function parseOauth(value: unknown): McpServerConfig['oauth'] {
  if (!value || typeof value !== 'object') return undefined;
  const t = value as Record<string, unknown>;
  const oauth: McpServerConfig['oauth'] = {};
  if (typeof t.client_id === 'string') oauth.clientId = t.client_id;
  if (typeof t.client_secret === 'string') oauth.clientSecret = t.client_secret;
  if (typeof t.callback_port === 'number') oauth.callbackPort = t.callback_port;
  if (typeof t.callback_path === 'string') oauth.callbackPath = t.callback_path;
  if (typeof t.callback_hostname === 'string') oauth.callbackHostname = t.callback_hostname;
  if (typeof t.callback_scheme === 'string') oauth.callbackScheme = t.callback_scheme;
  return Object.keys(oauth).length ? oauth : undefined;
}

export function parseMcpFile(text: string): { file: McpFile; errors: string[] } {
  const errors: string[] = [];
  let root: Toml.JsonMap;
  try {
    root = Toml.parse(text);
  } catch (err) {
    return { file: { servers: [] }, errors: [`Failed to parse mcp.toml: ${(err as Error).message}`] };
  }
  const file: McpFile = { servers: [] };
  if (typeof root.defer_tools === 'number') file.deferTools = root.defer_tools;
  const mcp = root.mcp;
  if (mcp && typeof mcp === 'object') {
    for (const [name, value] of Object.entries(mcp as Record<string, unknown>)) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        errors.push(`[mcp.${name}] is not a table: skipped.`);
        continue;
      }
      const t = value as Record<string, unknown>;
      const server: McpServerConfig = {
        name,
        enabled: typeof t.enabled === 'boolean' ? t.enabled : true,
      };
      if (typeof t.timeout === 'number') server.timeout = t.timeout;
      if (typeof t.startup_timeout === 'number') server.startupTimeout = t.startup_timeout;
      if (typeof t.always_load === 'boolean') server.alwaysLoad = t.always_load;
      if (Array.isArray(t.command)) {
        server.command = t.command.filter((c): c is string => typeof c === 'string');
      }
      if (t.environment && typeof t.environment === 'object' && !Array.isArray(t.environment)) {
        server.environment = stringMap(t.environment as Record<string, unknown>);
      }
      if (typeof t.url === 'string') server.url = t.url;
      if (t.headers && typeof t.headers === 'object' && !Array.isArray(t.headers)) {
        server.headers = stringMap(t.headers as Record<string, unknown>);
      }
      if (typeof t.ca_file === 'string') server.caFile = t.ca_file;
      const oauth = parseOauth(t.oauth);
      if (oauth) server.oauth = oauth;
      file.servers.push(server);
    }
  }
  return { file, errors };
}

function stringMap(value: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(value)) {
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
      out[k] = String(v);
    }
  }
  return out;
}

export function serializeMcpFile(file: McpFile): string {
  const root: Record<string, unknown> = {};
  if (file.deferTools !== undefined) root.defer_tools = file.deferTools;
  const mcp: Record<string, unknown> = {};
  for (const server of file.servers) {
    const entry: Record<string, unknown> = {};
    if (server.command) {
      entry.command = server.command;
      if (server.environment && Object.keys(server.environment).length) {
        entry.environment = server.environment;
      }
    }
    if (server.url) {
      entry.url = server.url;
      if (server.headers && Object.keys(server.headers).length) entry.headers = server.headers;
      if (server.oauth) {
        const oauth: Record<string, unknown> = {};
        if (server.oauth.clientId) oauth.client_id = server.oauth.clientId;
        if (server.oauth.clientSecret) oauth.client_secret = server.oauth.clientSecret;
        if (server.oauth.callbackPort !== undefined) oauth.callback_port = server.oauth.callbackPort;
        if (server.oauth.callbackPath) oauth.callback_path = server.oauth.callbackPath;
        if (server.oauth.callbackHostname) oauth.callback_hostname = server.oauth.callbackHostname;
        if (server.oauth.callbackScheme) oauth.callback_scheme = server.oauth.callbackScheme;
        // Only write the table when it has keys; an empty one is pure noise.
        if (Object.keys(oauth).length) entry.oauth = oauth;
      }
      if (server.caFile) entry.ca_file = server.caFile;
    }
    if (!server.enabled) entry.enabled = false;
    if (server.timeout !== undefined) entry.timeout = server.timeout;
    if (server.startupTimeout !== undefined) entry.startup_timeout = server.startupTimeout;
    if (server.alwaysLoad) entry.always_load = true;
    mcp[server.name] = entry;
  }
  if (Object.keys(mcp).length) root.mcp = mcp;
  return Toml.stringify(root as Toml.JsonMap);
}

export async function readMcpFile(dir: string): Promise<{ file: McpFile; errors: string[]; exists: boolean }> {
  const file = path.join(dir, MCP_FILE);
  try {
    const text = await fs.readFile(file, 'utf8');
    return { ...parseMcpFile(text), exists: true };
  } catch {
    return { file: { servers: [] }, errors: [], exists: false };
  }
}

export async function writeMcpFile(dir: string, file: McpFile): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, MCP_FILE), serializeMcpFile(file), 'utf8');
}