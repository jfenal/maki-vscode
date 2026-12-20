import { execFile } from 'child_process';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';

export function makiBinary(): string {
  return vscode.workspace.getConfiguration('maki').get<string>('binary') || 'maki';
}

export function userConfigDir(): string {
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appData, 'maki');
  }
  const base = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(base, 'maki');
}

interface ExecResult {
  stdout: string;
  stderr: string;
  failed: boolean;
}

function exec(args: string[], bin: string, cwd?: string): Promise<ExecResult> {
  return new Promise(resolve => {
    execFile(bin, args, { cwd, timeout: 15_000 }, (error, stdout, stderr) => {
      if (error) {
        const detail = stderr.trim() || stdout.trim() || error.message;
        resolve({ stdout: '', stderr: detail, failed: true });
        return;
      }
      resolve({ stdout, stderr, failed: false });
    });
  });
}

export function runMaki(args: string[], cwd?: string): Promise<ExecResult> {
  return exec(args, makiBinary(), cwd);
}

function runGit(args: string[], cwd?: string): Promise<ExecResult> {
  return exec(args, 'git', cwd);
}

export async function trustStoredPaths(): Promise<string[]> {
  const { stdout, stderr, failed } = await runMaki(['trust', 'list']);
  if (failed) {
    // Throwing keeps "could not determine trust" distinct from "nothing is trusted";
    // callers must not render a missing/failed CLI as an untrusted project.
    throw new Error(stderr || 'maki trust list failed');
  }
  return stdout
    .split('\n')
    .map(line => line.trim())
    .filter(line => line.startsWith('trusted'))
    .map(line => line.split('\t')[1]?.trim())
    .filter((p): p is string => Boolean(p));
}

function samePath(a: string, b: string): boolean {
  const norm = (p: string) => {
    const resolved = path.resolve(p);
    // Backslash folding and case folding are Windows quirks; applying them elsewhere
    // would falsely match distinct directories on case-sensitive filesystems.
    return process.platform === 'win32' ? resolved.replace(/\\/g, '/').toLowerCase() : resolved;
  };
  return norm(a) === norm(b);
}

export async function trustStatus(
  folder: string,
): Promise<{ trusted: boolean; storedPaths: string[] }> {
  const storedPaths = await trustStoredPaths();
  return { trusted: storedPaths.some(p => samePath(p, folder)), storedPaths };
}

export async function trustAdd(folder: string): Promise<string | undefined> {
  const { stderr } = await runMaki(['trust', 'add', '--yes', folder]);
  return stderr.trim() || undefined;
}

export async function trustRemove(folder: string): Promise<string | undefined> {
  const { stderr } = await runMaki(['trust', 'remove', folder]);
  return stderr.trim() || undefined;
}

export async function gitRoot(folder: string): Promise<string> {
  const { stdout } = await runGit(['rev-parse', '--show-toplevel'], folder);
  const root = stdout.trim();
  return root || folder;
}

export async function projectConfigDir(folder: string): Promise<string> {
  if (!folder) return userConfigDir();
  try {
    const root = await gitRoot(folder);
    return path.join(root, '.maki');
  } catch {
    return path.join(folder, '.maki');
  }
}