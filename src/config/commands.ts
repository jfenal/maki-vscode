import * as fs from 'fs/promises';
import * as path from 'path';
import { CommandFile } from './types';

export const COMMANDS_DIR = 'commands';

export function sanitizeCommandName(name: string): string | undefined {
  const trimmed = name.trim().replace(/^\/+/, '');
  if (!trimmed) return 'Command name is required.';
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(trimmed)) {
    return 'Command names may use letters, digits, dashes, and underscores, and must start with a letter or digit.';
  }
  return undefined;
}

interface ParsedCommand {
  name?: string;
  description?: string;
  argumentHint?: string;
  body: string;
}

export function parseCommandFile(text: string): ParsedCommand {
  const result: ParsedCommand = { body: text };
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!match) return result;
  const meta = match[1];
  result.body = text.slice(match[0].length).replace(/^\r?\n+/, '').trimEnd();
  for (const line of meta.split(/\r?\n/)) {
    const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line.trim());
    if (!kv) continue;
    const key = kv[1];
    const value = kv[2].trim().replace(/^["']|["']$/g, '');
    if (key === 'name') result.name = value;
    if (key === 'description') result.description = value;
    if (key === 'argument-hint') result.argumentHint = value;
  }
  return result;
}

export function serializeCommandFile(command: Omit<CommandFile, 'path'>): string {
  const frontmatter: string[] = [];
  if (command.description) frontmatter.push(`description: ${command.description}`);
  if (command.argumentHint) frontmatter.push(`argument-hint: ${command.argumentHint}`);
  const body = command.body.trimEnd();
  if (!frontmatter.length) return `${body}\n`;
  return `---\n${frontmatter.join('\n')}\n---\n\n${body}\n`;
}

export async function readCommands(dir: string): Promise<CommandFile[]> {
  const commandsDir = path.join(dir, COMMANDS_DIR);
  let entries: string[];
  try {
    entries = await fs.readdir(commandsDir);
  } catch {
    return [];
  }
  const commands: CommandFile[] = [];
  for (const entry of entries.sort()) {
    if (!entry.endsWith('.md')) continue;
    const filePath = path.join(commandsDir, entry);
    try {
      const stat = await fs.stat(filePath);
      if (!stat.isFile()) continue;
      const text = await fs.readFile(filePath, 'utf8');
      if (!text.trim()) continue;
      const parsed = parseCommandFile(text);
      commands.push({
        name: parsed.name || entry.replace(/\.md$/, ''),
        description: parsed.description,
        argumentHint: parsed.argumentHint,
        body: parsed.body,
        path: filePath,
      });
    } catch {
      // skip unreadable entries
    }
  }
  return commands;
}

export async function writeCommand(dir: string, name: string, command: Omit<CommandFile, 'path' | 'name'>): Promise<void> {
  const nameError = sanitizeCommandName(name);
  if (nameError) throw new Error(nameError);
  const commandsDir = path.join(dir, COMMANDS_DIR);
  await fs.mkdir(commandsDir, { recursive: true });
  const content = serializeCommandFile({
    name,
    description: command.description,
    argumentHint: command.argumentHint,
    body: command.body,
  });
  await fs.writeFile(path.join(commandsDir, `${name.trim().replace(/^\/+/, '')}.md`), content, 'utf8');
}

export async function deleteCommand(command: CommandFile): Promise<void> {
  await fs.unlink(command.path);
}