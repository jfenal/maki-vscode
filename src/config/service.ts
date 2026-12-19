import { deleteCommand, readCommands, writeCommand } from './commands';
import { readInitLua, writeInitLua } from './initlua';
import { readMcpFile, writeMcpFile } from './mcp';
import { readPermissionsFile, writePermissionsFile } from './permissions';
import { readProvidersFile, writeProvidersFile } from './providers';
import { projectConfigDir, userConfigDir } from './paths';
import {
  CommandFile,
  ConfigLevel,
  InitLuaConfig,
  LevelSnapshot,
  McpFile,
  PermissionsFile,
  ProviderDef,
} from './types';

export { projectConfigDir, userConfigDir };

export const KNOWN_PLUGINS = [
  'bash',
  'batch',
  'code_execution',
  'compaction',
  'completion',
  'deepseek',
  'edit',
  'glob',
  'grep',
  'index',
  'languages',
  'lint',
  'list',
  'memory',
  'mistral',
  'openrouter',
  'question',
  'read',
  'regolo',
  'requesty',
  'sessions',
  'skill',
  'synthetic',
  'task',
  'tensorx',
  'thinking',
  'todo_write',
  'view_image',
  'webfetch',
  'websearch',
  'write',
];

export async function resolveDir(level: ConfigLevel, folder: string): Promise<string> {
  if (level === 'user') return userConfigDir();
  return projectConfigDir(folder);
}

export async function readSnapshot(level: ConfigLevel, folder: string): Promise<LevelSnapshot> {
  const dir = await resolveDir(level, folder);
  const errors: string[] = [];

  const [mcp, permissions, providers, initLua, commands] = await Promise.all([
    readMcpFile(dir),
    readPermissionsFile(dir),
    readProvidersFile(dir),
    readInitLua(dir),
    readCommands(dir),
  ]);

  errors.push(...mcp.errors, ...permissions.errors, ...providers.errors);

  const exists = mcp.exists || permissions.exists || providers.exists || initLua.exists || commands.length > 0;

  return {
    level,
    dir,
    exists,
    mcp: mcp.file,
    permissions: permissions.file,
    providers: providers.providers,
    initLua: initLua.file,
    commands,
    errors,
  };
}

export async function saveMcp(level: ConfigLevel, folder: string, file: McpFile): Promise<void> {
  const dir = await resolveDir(level, folder);
  await writeMcpFile(dir, file);
}

export async function savePermissions(
  level: ConfigLevel,
  folder: string,
  file: PermissionsFile,
): Promise<void> {
  const dir = await resolveDir(level, folder);
  await writePermissionsFile(dir, file);
}

export async function saveProviders(level: ConfigLevel, folder: string, providers: ProviderDef[]): Promise<void> {
  const dir = await resolveDir(level, folder);
  await writeProvidersFile(dir, providers);
}

export async function saveInitLua(level: ConfigLevel, folder: string, config: InitLuaConfig): Promise<void> {
  const dir = await resolveDir(level, folder);
  await writeInitLua(dir, config);
}

export async function saveCommand(
  level: ConfigLevel,
  folder: string,
  name: string,
  command: Omit<CommandFile, 'path' | 'name'>,
): Promise<void> {
  const dir = await resolveDir(level, folder);
  await writeCommand(dir, name, command);
}

export { deleteCommand };