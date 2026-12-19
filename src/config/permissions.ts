import * as fs from 'fs/promises';
import * as path from 'path';
import * as Toml from '@iarna/toml';
import { Effect, PermissionsFile, ToolPermissions } from './types';

export const PERMISSIONS_FILE = 'permissions.toml';

const WIRE_NAME_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const SERVER_NAME_RE = /^[a-zA-Z0-9-]{1,64}$/;
const EFFECTS: Effect[] = ['prompt', 'allow', 'deny'];

export function validatePermissions(file: PermissionsFile, level: 'user' | 'project'): string[] {
  const errors: string[] = [];
  if (file.default !== undefined && !EFFECTS.includes(file.default)) {
    errors.push(`default must be one of: prompt, allow, deny.`);
  }
  if (level === 'project' && file.default === 'allow') {
    errors.push('Project files cannot set default = "allow"; it is ignored by maki.');
  }
  for (const [name, tool] of Object.entries(file.tools)) {
    if (name.includes('.')) errors.push(`Tool section [${name}] contains a dot: did you mean [mcp.${name}]?`);
    if (!WIRE_NAME_RE.test(name)) errors.push(`Invalid tool name "${name}": use letters, digits, dashes, underscores (max 64).`);
    const sectionErrors = validateToolSection(name, tool, level);
    errors.push(...sectionErrors);
  }
  for (const [server, mcp] of Object.entries(file.mcpServers)) {
    if (!SERVER_NAME_RE.test(server)) errors.push(`Invalid MCP server name "${server}": use letters, digits, dashes (max 64).`);
    for (const list of [mcp.allow, mcp.deny]) {
      for (const entry of list ?? []) {
        if (!WIRE_NAME_RE.test(entry)) {
          errors.push(`[mcp.${server}] "${entry}" is not a valid tool name (letters, digits, dashes, underscores; max 64).`);
        }
      }
    }
    if (mcp.default !== undefined && !EFFECTS.includes(mcp.default)) {
      errors.push(`[mcp.${server}] default must be prompt, allow, or deny.`);
    }
    if (level === 'project' && mcp.default === 'allow') {
      errors.push(`Project files cannot set [mcp.${server}] default = "allow".`);
    }
  }
  return errors;
}

function validateToolSection(name: string, tool: ToolPermissions, level: 'user' | 'project'): string[] {
  const errors: string[] = [];
  if (tool.allow !== undefined && tool.allow !== true && !Array.isArray(tool.allow)) {
    errors.push(`[${name}] allow must be true or a list of scope patterns.`);
  }
  if (tool.deny !== undefined && !Array.isArray(tool.deny)) {
    errors.push(`[${name}] deny must be a list of scope patterns.`);
  }
  if (tool.default !== undefined && !EFFECTS.includes(tool.default)) {
    errors.push(`[${name}] default must be prompt, allow, or deny.`);
  }
  if (level === 'project' && tool.default === 'allow') {
    errors.push(`Project files cannot set [${name}] default = "allow".`);
  }
  return errors;
}

function parseEffect(value: unknown): Effect | undefined {
  if (value === 'prompt' || value === 'allow' || value === 'deny') return value;
  return undefined;
}

function parseScopeList(value: unknown): string[] | true | undefined {
  if (value === true) return true;
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string');
  return undefined;
}

export function parsePermissionsFile(text: string): { file: PermissionsFile; errors: string[] } {
  const errors: string[] = [];
  let root: Toml.JsonMap;
  try {
    root = Toml.parse(text);
  } catch (err) {
    return { file: { tools: {}, mcpServers: {} }, errors: [`Failed to parse permissions.toml: ${(err as Error).message}`] };
  }
  const file: PermissionsFile = { tools: {}, mcpServers: {} };
  const def = parseEffect(root.default);
  if (root.default !== undefined && def === undefined) {
    errors.push(`Unknown default "${String(root.default)}": expected prompt, allow, or deny.`);
  }
  file.default = def;

  for (const [key, value] of Object.entries(root)) {
    if (key === 'default' || key === 'mcp') continue;
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      errors.push(`[${key}] is not a table: skipped.`);
      continue;
    }
    const t = value as Record<string, unknown>;
    const tool: ToolPermissions = {};
    const allow = parseScopeList(t.allow);
    if (allow !== undefined) tool.allow = allow;
    const deny = parseScopeList(t.deny);
    if (Array.isArray(deny)) tool.deny = deny;
    const toolDefault = parseEffect(t.default);
    if (t.default !== undefined && toolDefault === undefined) {
      errors.push(`[${key}] has unknown default "${String(t.default)}".`);
    }
    if (toolDefault) tool.default = toolDefault;
    if (key.includes('.')) {
      errors.push(`Section [${key}] contains a dot: did you mean [mcp.${key}]? Skipped.`);
      continue;
    }
    file.tools[key] = tool;
  }

  const mcp = root.mcp;
  if (mcp !== undefined) {
    if (!mcp || typeof mcp !== 'object' || Array.isArray(mcp)) {
      errors.push('[mcp] is not a table: skipped.');
    } else {
      for (const [server, value] of Object.entries(mcp as Record<string, unknown>)) {
        if (!value || typeof value !== 'object' || Array.isArray(value)) {
          errors.push(`[mcp.${server}] is not a table: skipped.`);
          continue;
        }
        const t = value as Record<string, unknown>;
        const entry: PermissionsFile['mcpServers'][string] = {};
        const allow = parseScopeList(t.allow);
        if (Array.isArray(allow)) entry.allow = allow;
        const deny = parseScopeList(t.deny);
        if (Array.isArray(deny)) entry.deny = deny;
        const serverDefault = parseEffect(t.default);
        if (serverDefault) entry.default = serverDefault;
        file.mcpServers[server] = entry;
      }
    }
  }
  return { file, errors };
}

export function serializePermissionsFile(file: PermissionsFile): string {
  const root: Record<string, unknown> = {};
  if (file.default) root.default = file.default;
  for (const [name, tool] of Object.entries(file.tools)) {
    const section: Record<string, unknown> = {};
    if (tool.allow !== undefined) section.allow = tool.allow;
    if (tool.deny !== undefined && tool.deny.length) section.deny = tool.deny;
    if (tool.default) section.default = tool.default;
    root[name] = section;
  }
  const mcp: Record<string, unknown> = {};
  for (const [server, entry] of Object.entries(file.mcpServers)) {
    const section: Record<string, unknown> = {};
    if (entry.allow !== undefined && entry.allow.length) section.allow = entry.allow;
    if (entry.deny !== undefined && entry.deny.length) section.deny = entry.deny;
    if (entry.default) section.default = entry.default;
    mcp[server] = section;
  }
  if (Object.keys(mcp).length) root.mcp = mcp;
  return Toml.stringify(root as Toml.JsonMap);
}

export async function readPermissionsFile(
  dir: string,
): Promise<{ file: PermissionsFile; errors: string[]; exists: boolean }> {
  const file = path.join(dir, PERMISSIONS_FILE);
  try {
    const text = await fs.readFile(file, 'utf8');
    return { ...parsePermissionsFile(text), exists: true };
  } catch {
    return { file: { tools: {}, mcpServers: {} }, errors: [], exists: false };
  }
}

export async function writePermissionsFile(dir: string, file: PermissionsFile): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, PERMISSIONS_FILE), serializePermissionsFile(file), 'utf8');
}