import * as vscode from 'vscode';
import { generateCommitMessage } from './commitMessage';
import { newSessionFlow, newWorktreeFlow } from './flows';
import { SessionManager } from './sessions/manager';
import { MakiViewProvider } from './ui/provider';
import { openSettings } from './ui/settingsProvider';

export function activate(context: vscode.ExtensionContext): void {
  const manager = new SessionManager(context.workspaceState);
  const provider = new MakiViewProvider(context, manager);
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(MakiViewProvider.viewType, provider),
    vscode.commands.registerCommand('maki.newSession', () => newSessionFlow(manager)),
    vscode.commands.registerCommand('maki.newWorktreeSession', () => newWorktreeFlow(manager)),
    vscode.commands.registerCommand('maki.generateCommitMessage', () => generateCommitMessage()),
    vscode.commands.registerCommand('maki.openSidebar', () => provider.focus()),
    vscode.commands.registerCommand('maki.manageSessions', () => provider.manageSessions()),
    vscode.commands.registerCommand('maki.openSettings', () => openSettings(context, 'project')),
    vscode.commands.registerCommand('maki.openUserSettings', () => openSettings(context, 'user')),
    { dispose: () => manager.disposeAll() },
  );
}

export function deactivate(): void {}