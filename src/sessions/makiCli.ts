import { execFile } from 'child_process';
import * as vscode from 'vscode';

function binary(): string {
  return vscode.workspace.getConfiguration('maki').get<string>('binary', 'maki') || 'maki';
}

export function deleteMakiSession(sessionId: string, cwd: string): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(
      binary(),
      ['session', 'delete', sessionId, '--force'],
      { cwd, timeout: 15_000 },
      (err, _stdout, stderr) => {
        if (err) reject(new Error(stderr?.trim() || err.message));
        else resolve();
      },
    );
  });
}