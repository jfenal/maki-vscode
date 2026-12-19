import { execFile, spawn } from 'child_process';
import * as vscode from 'vscode';
import { promisify } from 'util';
import { repoRoot } from './sessions/worktrees';

const runGit = promisify(execFile);
const DIFF_LIMIT = 60_000;
const GEN_TIMEOUT_MS = 180_000;

interface GitInputBox {
  value?: string;
}

interface GitRepository {
  inputBox?: GitInputBox;
  rootUri?: { fsPath: string };
}

interface GitApi {
  repositories?: GitRepository[];
}

export async function generateCommitMessage(): Promise<void> {
  const repo = await findRepo();
  if (!repo) {
    void vscode.window.showWarningMessage('Maki: no git repository found for the current context.');
    return;
  }
  const diff = await stagedDiff(repo);
  if (!diff.trim()) {
    void vscode.window.showInformationMessage(
      'Maki: no staged changes to summarize. Stage changes first (git add).',
    );
    return;
  }
  const message = await vscode.window.withProgress(
    { location: vscode.ProgressLocation.SourceControl, title: 'Maki is drafting a commit message…' },
    () => summarize(repo, diff),
  );
  if (!message) return;
  await deliver(repo, message);
}

async function findRepo(): Promise<string | undefined> {
  const editor = vscode.window.activeTextEditor;
  if (editor) {
    const root = await repoRoot(editor.document.uri.fsPath);
    if (root) return root;
  }
  for (const folder of vscode.workspace.workspaceFolders ?? []) {
    const root = await repoRoot(folder.uri.fsPath);
    if (root) return root;
  }
  return undefined;
}

async function stagedDiff(repo: string): Promise<string> {
  try {
    const { stdout } = await runGit('git', ['diff', '--cached'], { cwd: repo, maxBuffer: 32 * 1024 * 1024 });
    return stdout.slice(0, DIFF_LIMIT);
  } catch {
    return '';
  }
}

async function summarize(repo: string, diff: string): Promise<string | undefined> {
  const config = vscode.workspace.getConfiguration('maki');
  const binary = config.get<string>('binary', 'maki');
  const instruction = [
    'The text below is a staged git diff.',
    'Write a concise git commit message for it: a subject line (imperative mood, max 72 chars),',
    'optionally followed by a blank line and a short body explaining the why.',
    'Output only the commit message. No code fences, no commentary, do not use any tools.',
    '',
    diff,
  ].join('\n');
  const output = await runMakiPrint(binary, repo, instruction);
  if (output === undefined) return undefined;
  return extractResult(output);
}

function runMakiPrint(binary: string, repo: string, input: string): Promise<string | undefined> {
  return new Promise(resolve => {
    const proc = spawn(binary, ['--print', '--output-format', 'json'], { cwd: repo });
    let stdout = '';
    const timer = setTimeout(() => proc.kill(), GEN_TIMEOUT_MS);
    proc.stdout.on('data', chunk => {
      stdout += chunk;
    });
    proc.on('error', () => {
      clearTimeout(timer);
      resolve(undefined);
    });
    proc.on('close', () => {
      clearTimeout(timer);
      resolve(stdout || undefined);
    });
    proc.stdin.on('error', () => {});
    proc.stdin.end(input);
  });
}

function extractResult(output: string): string | undefined {
  const lines = output.split('\n').filter(line => line.trim());
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      const parsed = JSON.parse(lines[i]) as { type?: string; is_error?: boolean; result?: string };
      if (parsed.type === 'result' || parsed.result !== undefined) {
        if (parsed.is_error) return undefined;
        return parsed.result?.trim() || undefined;
      }
    } catch {
      continue;
    }
  }
  return output.trim() || undefined;
}

async function deliver(repo: string, message: string): Promise<void> {
  if (await fillGitInputBox(repo, message)) return;
  await vscode.env.clipboard.writeText(message);
  const paste = 'Paste into commit box';
  const picked = await vscode.window.showInformationMessage(
    'Maki: commit message copied to clipboard — focus the commit message box, then paste.',
    paste,
  );
  if (picked === paste) {
    await vscode.commands.executeCommand('type', { text: message });
  }
}

async function fillGitInputBox(repo: string, message: string): Promise<boolean> {
  const git = vscode.extensions.getExtension('vscode.git');
  if (!git) return false;
  if (!git.isActive) await git.activate();
  const api = git.exports?.getAPI?.(1) as GitApi | undefined;
  const repositories = api?.repositories ?? [];
  const repository =
    repositories.find(item => item.rootUri?.fsPath === repo) ??
    (repositories.length === 1 ? repositories[0] : undefined);
  if (repository?.inputBox) {
    repository.inputBox.value = message;
    return true;
  }
  return false;
}