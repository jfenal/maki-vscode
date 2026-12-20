import { randomUUID } from 'crypto';
import { basename } from 'path';
import * as vscode from 'vscode';
import { AcpClient } from '../acp/client';
import type { NewSessionResult, PermissionRequestParams, SessionUpdate } from '../acp/protocol';
import { deleteMakiSession } from './makiCli';
import { currentBranch, listWorktrees, repoRoot } from './worktrees';

export type SessionStatus =
  | 'connecting'
  | 'ready'
  | 'running'
  | 'permission'
  | 'done'
  | 'error'
  | 'stopped';

export type SessionLocation = 'main' | 'worktree' | 'folder';

export type TextBlockKind = 'agent' | 'thought' | 'user';

export interface TextBlock {
  kind: TextBlockKind;
  text: string;
}

export interface ToolBlock {
  kind: 'tool';
  id: string;
  title: string;
  toolKind?: string;
  status?: string;
}

export interface PlanBlock {
  kind: 'plan';
  entries: Array<{ content: string; status?: string }>;
}

export interface InfoBlock {
  kind: 'info';
  text: string;
}

export type Block = TextBlock | ToolBlock | PlanBlock | InfoBlock;

export interface PermissionInfo {
  toolCall?: { title?: string; kind?: string };
  options: Array<{ optionId: string; name: string; kind?: string }>;
}

export interface SessionSnapshot {
  id: string;
  acpSessionId?: string;
  title: string;
  cwd: string;
  location: SessionLocation;
  branch?: string;
  status: SessionStatus;
  connected: boolean;
  usage?: { used: number; size: number };
  mode?: string;
  modes: Array<{ id: string; name: string }>;
  error?: string;
  permission?: PermissionInfo;
  archived: boolean;
  transcript: Block[];
}

interface Session {
  id: string;
  acpSessionId?: string;
  title: string;
  cwd: string;
  location: SessionLocation;
  branch?: string;
  status: SessionStatus;
  usage?: { used: number; size: number };
  mode?: string;
  modes: Array<{ id: string; name: string }>;
  error?: string;
  permission?: PermissionInfo;
  archived: boolean;
  permissionResolve?: (result: unknown) => void;
  client?: AcpClient;
  transcript: Block[];
  openText: Partial<Record<TextBlockKind, TextBlock>>;
  tools: Map<string, ToolBlock>;
  plan?: PlanBlock;
}

interface PersistedSession {
  id: string;
  acpSessionId?: string;
  title: string;
  cwd: string;
  location: SessionLocation;
  archived: boolean;
}

const STATE_KEY = 'maki.sessions';

export class SessionManager {
  private sessions = new Map<string, Session>();
  private emitScheduled = false;

  onDidChange: (() => void) | null = null;

  constructor(private state: vscode.Memento) {
    for (const persisted of state.get<PersistedSession[]>(STATE_KEY, [])) {
      this.sessions.set(persisted.id, {
        ...persisted,
        archived: persisted.archived ?? false,
        status: 'stopped',
        modes: [],
        transcript: [],
        openText: {},
        tools: new Map(),
      });
    }
  }

  snapshots(): SessionSnapshot[] {
    return [...this.sessions.values()].map(session => this.snapshot(session));
  }

  async create(cwd: string, opts: { title?: string; location?: SessionLocation } = {}): Promise<string> {
    const location = opts.location ?? (await this.detectLocation(cwd));
    const session: Session = {
      id: randomUUID(),
      title: opts.title ?? basename(cwd),
      cwd,
      location,
      status: 'connecting',
      archived: false,
      modes: [],
      transcript: [],
      openText: {},
      tools: new Map(),
    };
    this.sessions.set(session.id, session);
    this.persist();
    this.emit();
    await this.connect(session, false);
    return session.id;
  }

  async resume(id: string): Promise<void> {
    const session = this.sessions.get(id);
    if (!session) return;
    await this.connect(session, true);
  }

  async sendPrompt(id: string, text: string): Promise<void> {
    const session = this.sessions.get(id);
    if (!session || !session.acpSessionId) return;
    if (session.status === 'running' || session.status === 'permission') return;
    if (!session.client || session.client.exited) {
      await this.connect(session, true);
      if (session.status === 'error' || !session.client) return;
    }
    session.transcript.push({ kind: 'user', text });
    session.openText = {};
    session.tools.clear();
    session.plan = undefined;
    session.status = 'running';
    session.error = undefined;
    this.emit();
    try {
      await session.client.request('session/prompt', {
        sessionId: session.acpSessionId,
        prompt: [{ type: 'text', text }],
      });
      if (session.status === 'running') session.status = 'done';
    } catch (err) {
      const current = session.status as SessionStatus;
      if (current === 'running' || current === 'permission') {
        session.status = 'error';
        session.error = err instanceof Error ? err.message : String(err);
      }
    }
    this.emit();
  }

  cancel(id: string): void {
    const session = this.sessions.get(id);
    if (!session?.client || !session.acpSessionId) return;
    session.client.notify('session/cancel', { sessionId: session.acpSessionId });
  }

  kill(id: string): void {
    const session = this.sessions.get(id);
    if (!session) return;
    session.status = 'stopped';
    session.permission = undefined;
    session.permissionResolve = undefined;
    session.client?.kill();
    session.client = undefined;
    this.emit();
  }

  archive(id: string): void {
    const session = this.sessions.get(id);
    if (!session || session.archived) return;
    session.client?.kill();
    session.client = undefined;
    session.status = 'stopped';
    session.permission = undefined;
    session.permissionResolve = undefined;
    session.archived = true;
    this.persist();
    this.emit();
  }

  unarchive(id: string): void {
    const session = this.sessions.get(id);
    if (!session || !session.archived) return;
    session.archived = false;
    this.persist();
    this.emit();
  }

  remove(id: string): void {
    const session = this.sessions.get(id);
    if (!session) return;
    session.client?.kill();
    this.sessions.delete(id);
    this.persist();
    this.emit();
  }

  async deleteSession(id: string): Promise<void> {
    const session = this.sessions.get(id);
    if (!session) return;
    const acpSessionId = session.acpSessionId;
    const cwd = session.cwd;
    session.client?.kill();
    this.sessions.delete(id);
    this.persist();
    this.emit();
    if (!acpSessionId) return;
    try {
      await deleteMakiSession(acpSessionId, cwd);
    } catch (err) {
      void vscode.window.showWarningMessage(
        `Removed from the list, but deleting the maki transcript failed: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  rename(id: string, title: string): void {
    const session = this.sessions.get(id);
    if (!session) return;
    session.title = title;
    this.persist();
    this.emit();
  }

  async setMode(id: string, modeId: string): Promise<void> {
    const session = this.sessions.get(id);
    if (!session?.client || session.client.exited || !session.acpSessionId) return;
    try {
      await session.client.request('session/set_mode', { sessionId: session.acpSessionId, modeId });
      session.mode = modeId;
      this.emit();
    } catch (err) {
      void vscode.window.showWarningMessage(
        `Maki: could not change mode — ${err instanceof Error ? err.message : String(err)}`,
      );
      // Re-emit so the dropdown snaps back to the mode that is actually active.
      this.emit();
    }
  }

  replyPermission(id: string, optionId: string): void {
    const session = this.sessions.get(id);
    if (!session?.permissionResolve) return;
    const resolve = session.permissionResolve;
    session.permissionResolve = undefined;
    session.permission = undefined;
    if (session.status === 'permission') session.status = 'running';
    resolve({ outcome: { outcome: 'selected', optionId } });
    this.emit();
  }

  reveal(id: string): void {
    const session = this.sessions.get(id);
    if (!session) return;
    void vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(session.cwd));
  }

  disposeAll(): void {
    for (const session of this.sessions.values()) {
      session.client?.kill();
      session.client = undefined;
    }
  }

  private async detectLocation(cwd: string): Promise<SessionLocation> {
    const folders = vscode.workspace.workspaceFolders ?? [];
    if (folders.some(folder => folder.uri.fsPath === cwd)) return 'main';
    const root = await repoRoot(cwd);
    if (root) {
      const worktrees = await listWorktrees(root);
      if (worktrees.some(worktree => worktree.path === cwd)) return 'worktree';
      if (cwd === root) return 'main';
    }
    return 'folder';
  }

  private async connect(session: Session, resume: boolean): Promise<void> {
    if (session.client && !session.client.exited) {
      session.client.kill();
      session.client = undefined;
    }
    session.status = 'connecting';
    session.error = undefined;
    this.emit();
    try {
      const client = this.spawnClient(session);
      await client.request('initialize', {
        protocolVersion: 1,
        clientCapabilities: { fs: { readTextFile: true, writeTextFile: true } },
      });
      if (resume && session.acpSessionId) {
        session.transcript = [];
        session.openText = {};
        session.tools.clear();
        session.plan = undefined;
        await client.request('session/load', {
          sessionId: session.acpSessionId,
          cwd: session.cwd,
          mcpServers: [],
        });
      } else if (!session.acpSessionId) {
        const result = await client.request<NewSessionResult>('session/new', {
          cwd: session.cwd,
          mcpServers: [],
        });
        session.acpSessionId = result.sessionId;
        session.modes = result.modes?.availableModes ?? [];
        session.mode = result.modes?.currentModeId;
        this.persist();
      }
      session.branch = await currentBranch(session.cwd);
      session.status = 'ready';
    } catch (err) {
      session.status = 'error';
      const message = err instanceof Error ? err.message : String(err);
      const client = session.client;
      session.error = client?.stderrTail ? `${message}\n${client.stderrTail.trim()}` : message;
      client?.kill();
      session.client = undefined;
    }
    this.emit();
  }

  private spawnClient(session: Session): AcpClient {
    const config = vscode.workspace.getConfiguration('maki');
    const client = AcpClient.spawn({
      cwd: session.cwd,
      binary: config.get<string>('binary', 'maki'),
      args: config.get<boolean>('yolo', false) ? ['acp', '--yolo'] : ['acp'],
    });
    session.client = client;
    client.onNotification = (method, params) => {
      if (method !== 'session/update') return;
      const update = (params as { update?: SessionUpdate } | undefined)?.update;
      if (update) this.applyUpdate(session, update);
    };
    client.onRequest = (method, params) => this.handleAgentRequest(session, method, params);
    client.onExit = code => {
      if (session.client !== client) return;
      session.client = undefined;
      session.permission = undefined;
      session.permissionResolve = undefined;
      if (session.status === 'connecting') {
        session.status = 'error';
        session.error = client.spawnError?.message ?? 'maki exited while connecting';
      } else if (session.status !== 'stopped') {
        session.status = code === 0 ? 'done' : 'error';
        if (code !== 0) {
          const tail = client.stderrTail.trim();
          session.error = tail
            ? `maki exited (code ${code ?? 'null'}): ${tail.slice(-800)}`
            : `maki exited (code ${code ?? 'null'})`;
        }
      }
      this.emit();
    };
    return client;
  }

  private applyUpdate(session: Session, update: SessionUpdate): void {
    switch (update.sessionUpdate) {
      case 'agent_message_chunk':
        this.appendText(session, 'agent', update.content?.text ?? '');
        break;
      case 'agent_thought_chunk':
        this.appendText(session, 'thought', update.content?.text ?? '');
        break;
      case 'user_message_chunk':
        this.appendText(session, 'user', update.content?.text ?? '');
        break;
      case 'tool_call': {
        if (!update.toolCallId) break;
        const block: ToolBlock = {
          kind: 'tool',
          id: update.toolCallId,
          title: update.title ?? 'Tool call',
          toolKind: update.kind,
          status: update.status,
        };
        session.tools.set(update.toolCallId, block);
        session.transcript.push(block);
        break;
      }
      case 'tool_call_update': {
        if (!update.toolCallId) break;
        const block = session.tools.get(update.toolCallId);
        if (!block) break;
        if (update.status) block.status = update.status;
        if (update.title) block.title = update.title;
        break;
      }
      case 'plan':
      case 'plan_update': {
        const entries = update.entries ?? [];
        if (session.plan) session.plan.entries = entries;
        else {
          session.plan = { kind: 'plan', entries };
          session.transcript.push(session.plan);
        }
        break;
      }
      case 'plan_removed': {
        const plan = session.plan;
        session.plan = undefined;
        if (plan) session.transcript = session.transcript.filter(block => block !== plan);
        break;
      }
      case 'usage_update':
        session.usage = { used: update.used ?? 0, size: update.size ?? 0 };
        break;
      case 'current_mode_update':
        if (update.modeId) session.mode = update.modeId;
        break;
      case 'session_info_update':
        if (update.title) {
          session.title = update.title;
          this.persist();
        }
        break;
      default:
        break;
    }
    this.emit();
  }

  private appendText(session: Session, kind: TextBlockKind, text: string): void {
    if (!text) return;
    const open = session.openText[kind];
    if (open) {
      open.text += text;
      return;
    }
    const block: TextBlock = { kind, text };
    session.openText[kind] = block;
    session.transcript.push(block);
  }

  private handleAgentRequest(session: Session, method: string, params: unknown): Promise<unknown> {
    if (method !== 'session/request_permission') return Promise.resolve({});
    const request = params as PermissionRequestParams;
    session.permission = {
      toolCall: request.toolCall
        ? { title: request.toolCall.title, kind: request.toolCall.kind }
        : undefined,
      options: request.options ?? [],
    };
    session.status = 'permission';
    this.emit();
    return new Promise(resolve => {
      session.permissionResolve = resolve;
    });
  }

  private snapshot(session: Session): SessionSnapshot {
    return {
      id: session.id,
      acpSessionId: session.acpSessionId,
      title: session.title,
      cwd: session.cwd,
      location: session.location,
      branch: session.branch,
      status: session.status,
      connected: !!session.client && !session.client.exited,
      usage: session.usage,
      mode: session.mode,
      modes: session.modes,
      error: session.error,
      permission: session.permission,
      archived: session.archived,
      transcript: session.transcript,
    };
  }

  private persist(): void {
    const data: PersistedSession[] = [...this.sessions.values()].map(session => ({
      id: session.id,
      acpSessionId: session.acpSessionId,
      title: session.title,
      cwd: session.cwd,
      location: session.location,
      archived: session.archived,
    }));
    void this.state.update(STATE_KEY, data);
  }

  private emit(): void {
    if (this.emitScheduled) return;
    this.emitScheduled = true;
    setTimeout(() => {
      this.emitScheduled = false;
      this.onDidChange?.();
    }, 50);
  }
}