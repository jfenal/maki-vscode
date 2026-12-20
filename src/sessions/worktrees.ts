import { execFile } from 'child_process';
import { basename, dirname, join } from 'path';
import { promisify } from 'util';

const run = promisify(execFile);
const GIT_OPTS = { maxBuffer: 16 * 1024 * 1024 };

export interface WorktreeInfo {
  path: string;
  head?: string;
  branch?: string;
  detached?: boolean;
  isMain?: boolean;
}

export async function isGitRepo(dir: string): Promise<boolean> {
  try {
    await run('git', ['rev-parse', '--is-inside-work-tree'], { cwd: dir, ...GIT_OPTS });
    return true;
  } catch {
    return false;
  }
}

export async function repoRoot(dir: string): Promise<string | undefined> {
  try {
    const { stdout } = await run('git', ['rev-parse', '--show-toplevel'], { cwd: dir, ...GIT_OPTS });
    return stdout.trim();
  } catch {
    return undefined;
  }
}

export async function currentBranch(dir: string): Promise<string | undefined> {
  try {
    const { stdout } = await run('git', ['branch', '--show-current'], { cwd: dir, ...GIT_OPTS });
    return stdout.trim() || undefined;
  } catch {
    return undefined;
  }
}

export async function listWorktrees(repoDir: string): Promise<WorktreeInfo[]> {
  const { stdout } = await run('git', ['worktree', 'list', '--porcelain'], { cwd: repoDir, ...GIT_OPTS });
  const worktrees: WorktreeInfo[] = [];
  let current: Partial<WorktreeInfo> | undefined;
  const flush = (): void => {
    if (current?.path) worktrees.push(current as WorktreeInfo);
    current = undefined;
  };
  for (const line of stdout.split('\n')) {
    if (!line.trim()) {
      flush();
      continue;
    }
    const space = line.indexOf(' ');
    const key = space === -1 ? line : line.slice(0, space);
    const value = space === -1 ? '' : line.slice(space + 1);
    switch (key) {
      case 'worktree':
        flush();
        current = { path: value };
        break;
      case 'HEAD':
        if (current) current.head = value;
        break;
      case 'branch':
        if (current) current.branch = value.replace(/^refs\/heads\//, '');
        break;
      case 'detached':
        if (current) current.detached = true;
        break;
      default:
        break;
    }
  }
  flush();
  if (worktrees.length > 0) worktrees[0].isMain = true;
  return worktrees;
}

export async function branchExists(repoDir: string, branch: string): Promise<boolean> {
  try {
    await run('git', ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], { cwd: repoDir, ...GIT_OPTS });
    return true;
  } catch {
    return false;
  }
}

export function worktreePathFor(repoDir: string, name: string): string {
  return join(dirname(repoDir), `${basename(repoDir)}.worktrees`, name);
}

export async function validateWorktreeName(name: string): Promise<string | undefined> {
  // Cheap structural gate first: keeps the character contract and stops names that
  // git could parse as flags. check-ref-format is the authority for the rest.
  if (!/^[\w][\w./-]*$/.test(name)) {
    return 'Invalid name: use letters, digits, / . _ -';
  }
  try {
    await run('git', ['check-ref-format', '--branch', name], GIT_OPTS);
    return undefined;
  } catch {
    return 'Invalid name: not a valid git branch (no "..", trailing "." or "/", or ".lock").';
  }
}

export async function createWorktree(repoDir: string, name: string, base?: string): Promise<string> {
  const nameError = await validateWorktreeName(name);
  if (nameError) throw new Error(nameError);
  const root = (await repoRoot(repoDir)) ?? repoDir;
  const target = worktreePathFor(root, name);
  if (await branchExists(root, name)) {
    await run('git', ['worktree', 'add', target, name], { cwd: root, ...GIT_OPTS });
  } else {
    const args = ['worktree', 'add', '-b', name, target];
    if (base) args.push(base);
    await run('git', args, { cwd: root, ...GIT_OPTS });
  }
  return target;
}