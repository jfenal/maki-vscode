import { randomBytes } from 'crypto';
import { basename, sep } from 'path';
import * as vscode from 'vscode';
import { sanitizeCommandName } from '../config/commands';
import { validateServer } from '../config/mcp';
import { validatePermissions } from '../config/permissions';
import { validateProviders } from '../config/providers';
import { gitRoot, trustAdd, trustRemove, trustStatus } from '../config/paths';
import { applyMcpImport, contentKey, discoverMcpImports, DiscoveredServer, ImportSelection } from '../config/mcpImport';
import {
  deleteCommand,
  KNOWN_PLUGINS,
  readSnapshot,
  saveCommand,
  saveInitLua,
  saveMcp,
  savePermissions,
  saveProviders,
} from '../config/service';
import {
  CommandFile,
  ConfigLevel,
  InitLuaConfig,
  LevelSnapshot,
  McpFile,
  McpServerConfig,
  PermissionsFile,
  ProviderDef,
} from '../config/types';

let panel: vscode.WebviewPanel | undefined;
let controller: SettingsController | undefined;

export function openSettings(context: vscode.ExtensionContext, level: ConfigLevel): void {
  if (panel) {
    panel.reveal(vscode.ViewColumn.Beside);
    void controller?.setLevel(level);
    return;
  }
  panel = vscode.window.createWebviewPanel('maki.settings', 'Maki Settings', vscode.ViewColumn.Beside, {
    enableScripts: true,
    retainContextWhenHidden: true,
    localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, 'dist')],
  });
  controller = new SettingsController(context, panel.webview);
  panel.onDidDispose(() => {
    panel = undefined;
    controller = undefined;
  });
  void controller.setLevel(level);
}

function defaultProjectFolder(): string | undefined {
  const folders = vscode.workspace.workspaceFolders ?? [];
  if (folders.length === 0) return undefined;
  const editor = vscode.window.activeTextEditor;
  if (editor) {
    const file = editor.document.uri.fsPath;
    const containing = folders.find(f => file === f.uri.fsPath || file.startsWith(f.uri.fsPath + sep));
    if (containing) return containing.uri.fsPath;
  }
  return folders[0].uri.fsPath;
}

class SettingsController {
  private level: ConfigLevel = 'user';
  private snapshot?: LevelSnapshot;
  private folder?: string;
  private folderPinned = false;
  private trustedRoot?: string;
  private discovery?: { servers: DiscoveredServer[]; configs: Map<string, McpServerConfig> };

  constructor(
    private context: vscode.ExtensionContext,
    private webview: vscode.Webview,
  ) {
    webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'dist')],
    };
    const nonce = randomBytes(16).toString('hex');
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'webview', 'settingsApp.js'),
    );
    webview.html = `<!DOCTYPE html>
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
    webview.onDidReceiveMessage(message => {
      void this.handleMessage(message as { type: string; [key: string]: unknown });
    });
  }

  async setLevel(level: ConfigLevel): Promise<void> {
    // Follow the active editor's folder until the user explicitly picks one.
    if (!this.folderPinned) this.folder = defaultProjectFolder();
    let note: string | undefined;
    let effective = level;
    if (level === 'project' && !this.folder) {
      effective = 'user';
      note = 'No workspace folder is open, so project configuration is unavailable.';
    }
    this.level = effective;
    try {
      this.snapshot = await readSnapshot(effective, this.folder ?? '');
      if (effective === 'project' && this.folder) {
        this.trustedRoot = await gitRoot(this.folder);
      } else {
        this.trustedRoot = undefined;
      }
    } catch (error) {
      this.post({ type: 'error', message: error instanceof Error ? error.message : String(error) });
      return;
    }
    await this.postState(note);
  }

  private async postState(note?: string): Promise<void> {
    if (!this.snapshot) return;
    let trust: { trusted: boolean; storedPaths: string[] } | null = null;
    let trustError: string | undefined;
    if (this.level === 'project' && this.trustedRoot) {
      try {
        trust = await trustStatus(this.trustedRoot);
      } catch (error) {
        trustError = error instanceof Error ? error.message : String(error);
      }
    }
    const folders = (vscode.workspace.workspaceFolders ?? []).map(folder => ({
      name: basename(folder.uri.fsPath),
      path: folder.uri.fsPath,
    }));
    this.post({
      type: 'state',
      state: {
        level: this.level,
        dir: this.snapshot.dir,
        hasWorkspace: Boolean(this.folder),
        folders,
        folder: this.folder,
        note,
        trust,
        knownPlugins: KNOWN_PLUGINS,
        snapshot: this.snapshot,
      },
    });
    // Posted after the state: the webview resets the status row on level changes.
    if (trustError) {
      this.post({ type: 'error', message: `Could not read trust status: ${trustError}` });
    }
  }

  private post(message: Record<string, unknown>): void {
    void this.webview.postMessage(message);
  }

  private async handleMessage(message: { type: string; [key: string]: unknown }): Promise<void> {
    switch (message.type) {
      case 'setLevel': {
        const level = message.level;
        if (level === 'user' || level === 'project') await this.setLevel(level);
        break;
      }
      case 'setFolder': {
        const path = typeof message.path === 'string' ? message.path : '';
        const folders = vscode.workspace.workspaceFolders ?? [];
        if (!folders.some(f => f.uri.fsPath === path)) {
          this.post({ type: 'error', message: `Folder is not part of this workspace: ${path}` });
          break;
        }
        this.folder = path;
        this.folderPinned = true;
        await this.setLevel(this.level);
        break;
      }
      case 'save': {
        await this.handleSave(String(message.kind), message.payload);
        break;
      }
      case 'deleteCommand': {
        await this.handleDeleteCommands(Array.isArray(message.names) ? (message.names as string[]) : []);
        break;
      }
      case 'trustAdd': {
        if (!this.trustedRoot) {
          this.post({ type: 'error', message: 'No project folder to trust.' });
          break;
        }
        const stderr = await trustAdd(this.trustedRoot);
        this.post({ type: 'saved', kind: 'trust', message: stderr || `Trusted: ${this.trustedRoot}` });
        await this.postState();
        break;
      }
      case 'trustRemove': {
        if (!this.trustedRoot) break;
        const stderr = await trustRemove(this.trustedRoot);
        this.post({ type: 'saved', kind: 'trust', message: stderr || `Removed trust for ${this.trustedRoot}` });
        await this.postState();
        break;
      }
      case 'revealDir': {
        if (this.snapshot) {
          try {
            await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(this.snapshot.dir));
          } catch {
            // directory may not exist yet; ignore
          }
        }
        break;
      }
      case 'discoverMcpImports': {
        await this.handleDiscoverMcpImports();
        break;
      }
      case 'importMcp': {
        const selections = Array.isArray(message.selections) ? (message.selections as ImportSelection[]) : [];
        await this.handleImportMcp(selections);
        break;
      }
      default:
        break;
    }
  }

  private async handleDiscoverMcpImports(): Promise<void> {
    try {
      const discovery = await discoverMcpImports(this.folder);
      const configs = new Map<string, McpServerConfig>();
      for (const server of discovery.servers) configs.set(server.id, server.config);
      this.discovery = { servers: discovery.servers, configs };
      this.post({
        type: 'mcpImports',
        defaultLevel: this.level,
        hasWorkspace: Boolean(this.folder),
        notes: discovery.notes,
        existing: discovery.existing,
        servers: discovery.servers.map(server => ({
          id: server.id,
          name: server.name,
          sources: server.sources,
          preview: server.preview,
          key: contentKey(server.config),
        })),
      });
    } catch (error) {
      this.post({ type: 'error', message: error instanceof Error ? error.message : String(error) });
    }
  }

  private async handleImportMcp(selections: ImportSelection[]): Promise<void> {
    if (!this.discovery) {
      this.post({ type: 'error', message: 'Import discovery is stale. Click Import… again.' });
      return;
    }
    try {
      const outcome = await applyMcpImport(this.folder, this.discovery.configs, selections);
      this.discovery = undefined;
      // Imports are written straight to mcp.toml; re-read the snapshot so the state posted
      // below reflects them. Posting the cached snapshot would leave the webview showing a
      // stale server list — and a later Save would then overwrite the import with it.
      await this.setLevel(this.level);
      this.post({
        type: 'mcpImported',
        added: outcome.added,
        skipped: outcome.skipped,
        notes: outcome.notes,
        addedServers: outcome.addedServers,
      });
    } catch (error) {
      this.post({ type: 'error', message: error instanceof Error ? error.message : String(error) });
    }
  }

  private async handleSave(kind: string, payload: unknown): Promise<void> {
    try {
      switch (kind) {
        case 'mcp': {
          const file = payload as McpFile;
          const errors = validateMcp(file);
          if (errors.length) {
            this.post({ type: 'error', message: errors.join('\n') });
            return;
          }
          await saveMcp(this.level, this.folder ?? '', file);
          break;
        }
        case 'permissions': {
          const file = payload as PermissionsFile;
          const errors = validatePermissions(file, this.level);
          if (errors.length) {
            this.post({ type: 'error', message: errors.join('\n') });
            return;
          }
          await savePermissions(this.level, this.folder ?? '', file);
          break;
        }
        case 'providers': {
          const providers = payload as ProviderDef[];
          const errors = validateProviders(providers);
          if (errors.length) {
            this.post({ type: 'error', message: errors.join('\n') });
            return;
          }
          await saveProviders(this.level, this.folder ?? '', providers);
          break;
        }
        case 'initlua': {
          if (this.snapshot?.initLua.hasExtraCode) {
            const answer = await vscode.window.showWarningMessage(
              'The existing init.lua contains code outside the maki.setup() call. Saving rewrites the whole file and drops that code. Continue?',
              { modal: true, detail: this.snapshot.dir },
              'Rewrite file',
            );
            if (answer !== 'Rewrite file') return;
          }
          await saveInitLua(this.level, this.folder ?? '', payload as InitLuaConfig);
          break;
        }
        case 'commands': {
          const data = payload as { commands: Array<Omit<CommandFile, 'path'>>; deleted: string[] };
          const errors: string[] = [];
          for (const command of data.commands) {
            const nameError = sanitizeCommandName(command.name);
            if (nameError !== undefined) errors.push(nameError);
          }
          if (errors.length) {
            this.post({ type: 'error', message: errors.join('\n') });
            return;
          }
          for (const command of data.commands) {
            await saveCommand(this.level, this.folder ?? '', command.name, {
              description: command.description,
              argumentHint: command.argumentHint,
              body: command.body,
            });
          }
          await this.handleDeleteCommands(data.deleted ?? []);
          break;
        }
        default:
          this.post({ type: 'error', message: `Unknown save kind "${kind}".` });
          return;
      }
    } catch (error) {
      this.post({ type: 'error', message: error instanceof Error ? error.message : String(error) });
      return;
    }
    this.post({ type: 'saved', kind });
    await this.setLevel(this.level);
  }

  private async handleDeleteCommands(names: string[]): Promise<void> {
    if (!this.snapshot || names.length === 0) return;
    for (const name of names) {
      const command = this.snapshot.commands.find(candidate => candidate.name === name);
      if (command) await deleteCommand(command);
    }
  }
}

function validateMcp(file: McpFile): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const server of file.servers) {
    if (!server.name.trim()) {
      errors.push('Server name cannot be empty.');
      continue;
    }
    if (seen.has(server.name)) errors.push(`Duplicate server name "${server.name}".`);
    seen.add(server.name);
    errors.push(...validateServer(server));
  }
  if (file.deferTools !== undefined && (!Number.isInteger(file.deferTools) || file.deferTools < 0)) {
    errors.push('defer_tools must be a non-negative integer.');
  }
  return errors;
}