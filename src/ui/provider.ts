import { randomBytes } from 'crypto';
import * as vscode from 'vscode';
import { manageSessionsFlow, newSessionFlow, newWorktreeFlow } from '../flows';
import { SessionManager } from '../sessions/manager';

export class MakiViewProvider implements vscode.WebviewViewProvider {
  static readonly viewType = 'maki.sidebar';

  private view?: vscode.WebviewView;

  constructor(private context: vscode.ExtensionContext, private manager: SessionManager) {
    manager.onDidChange = () => this.postState();
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'dist')],
    };
    const nonce = randomBytes(16).toString('hex');
    const scriptUri = view.webview.asWebviewUri(
      vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'webview', 'app.js'),
    );
    view.webview.html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
</head>
<body>
<div id="app"></div>
<script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
    view.webview.onDidReceiveMessage(message => {
      void this.handleMessage(message as { type: string; [key: string]: unknown });
    });
    view.onDidDispose(() => {
      this.view = undefined;
    });
    this.postState();
  }

  focus(): void {
    void vscode.commands.executeCommand(`${MakiViewProvider.viewType}.focus`);
  }

  selectSession(id: string): void {
    this.view?.webview.postMessage({ type: 'select', id });
    this.focus();
  }

  manageSessions(): void {
    void manageSessionsFlow(this.manager, id => this.selectSession(id));
  }

  private postState(): void {
    this.view?.webview.postMessage({ type: 'state', sessions: this.manager.snapshots() });
  }

  private async handleMessage(message: { type: string; [key: string]: unknown }): Promise<void> {
    const id = typeof message.id === 'string' ? message.id : undefined;
    switch (message.type) {
      case 'newSession':
        await newSessionFlow(this.manager);
        break;
      case 'newWorktree':
        await newWorktreeFlow(this.manager);
        break;
      case 'manageSessions':
        this.manageSessions();
        break;
      case 'send':
        if (id && typeof message.text === 'string') await this.manager.sendPrompt(id, message.text);
        break;
      case 'cancel':
        if (id) this.manager.cancel(id);
        break;
      case 'kill':
        if (id) this.manager.kill(id);
        break;
      case 'archive':
        if (id) this.manager.archive(id);
        break;
      case 'remove': {
        if (!id) break;
        const session = this.manager.snapshots().find(candidate => candidate.id === id);
        const answer = await vscode.window.showWarningMessage(
          `Delete session "${session?.title ?? id}"? This removes it from the project list and deletes the transcript stored by maki.`,
          { modal: true, detail: session ? `Folder: ${session.cwd}` : undefined },
          'Delete',
        );
        if (answer === 'Delete') await this.manager.deleteSession(id);
        break;
      }
      case 'resume':
        if (id) await this.manager.resume(id);
        break;
      case 'rename':
        if (id && typeof message.title === 'string' && message.title.trim()) {
          this.manager.rename(id, message.title.trim());
        }
        break;
      case 'setMode':
        if (id && typeof message.modeId === 'string') await this.manager.setMode(id, message.modeId);
        break;
      case 'replyPermission':
        if (id && typeof message.optionId === 'string') this.manager.replyPermission(id, message.optionId);
        break;
      case 'reveal':
        if (id) this.manager.reveal(id);
        break;
      default:
        break;
    }
  }
}