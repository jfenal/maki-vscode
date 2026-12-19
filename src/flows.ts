import * as vscode from 'vscode';
import { basename } from 'path';
import { SessionManager, type SessionSnapshot } from './sessions/manager';
import { createWorktree, listWorktrees, repoRoot } from './sessions/worktrees';

interface QuickPickItem extends vscode.QuickPickItem {
  action?: () => unknown;
}

export async function newSessionFlow(manager: SessionManager): Promise<void> {
  const items: QuickPickItem[] = [];
  const folders = vscode.workspace.workspaceFolders ?? [];
  for (const folder of folders) {
    items.push({
      label: `$(folder) ${basename(folder.uri.fsPath)}`,
      description: 'main checkout',
      detail: folder.uri.fsPath,
      action: () => manager.create(folder.uri.fsPath, { location: 'main' }),
    });
  }
  items.push({ label: '$(folder-opened) Choose folder…', action: () => chooseFolder(manager) });
  items.push({ label: '$(git-branch) New worktree session…', action: () => newWorktreeFlow(manager) });
  const picked = await vscode.window.showQuickPick(items, { placeHolder: 'Start a Maki session' });
  if (picked?.action) await picked.action();
}

async function chooseFolder(manager: SessionManager): Promise<void> {
  const uris = await vscode.window.showOpenDialog({
    canSelectFiles: false,
    canSelectFolders: true,
    title: 'Choose folder for Maki session',
  });
  if (uris?.[0]) await manager.create(uris[0].fsPath);
}

export async function newWorktreeFlow(manager: SessionManager): Promise<void> {
  const root = await findRepoDir();
  if (!root) {
    void vscode.window.showErrorMessage('No git repository found. Choose a folder containing a git repository.');
    return;
  }
  const worktrees = await listWorktrees(root);
  const items: QuickPickItem[] = worktrees.map(worktree => ({
    label: `$(git-branch) ${worktree.branch ?? (worktree.detached ? 'detached' : 'unknown')}${worktree.isMain ? ' (main)' : ''}`,
    description: worktree.path,
    action: () =>
      manager.create(worktree.path, {
        title: worktree.branch ?? basename(worktree.path),
        location: worktree.isMain ? 'main' : 'worktree',
      }),
  }));
  items.push({ label: '$(plus) Create new worktree…', action: () => createWorktreeSession(manager, root) });
  const picked = await vscode.window.showQuickPick(items, { placeHolder: `Repository: ${root}` });
  if (picked?.action) await picked.action();
}

async function createWorktreeSession(manager: SessionManager, root: string): Promise<void> {
  const name = await vscode.window.showInputBox({
    prompt: 'New worktree / branch name',
    value: `task-${Date.now().toString(36).slice(-4)}`,
    validateInput: value =>
      /^[\w][\w./-]*$/.test(value) ? undefined : 'Invalid name: use letters, digits, / . _ -',
  });
  if (!name) return;
  try {
    const path = await createWorktree(root, name);
    await manager.create(path, { title: name, location: 'worktree' });
  } catch (err) {
    void vscode.window.showErrorMessage(
      `Failed to create worktree: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

async function findRepoDir(): Promise<string | undefined> {
  const folders = vscode.workspace.workspaceFolders ?? [];
  for (const folder of folders) {
    const root = await repoRoot(folder.uri.fsPath);
    if (root) return root;
  }
  const uris = await vscode.window.showOpenDialog({
    canSelectFiles: false,
    canSelectFolders: true,
    title: 'Choose the git repository',
  });
  if (!uris?.[0]) return undefined;
  return repoRoot(uris[0].fsPath);
}

interface ManageItem extends vscode.QuickPickItem {
  sessionId?: string;
}

const STATUS_LABEL: Record<string, string> = {
  connecting: 'connecting',
  ready: 'ready',
  running: 'running',
  permission: 'needs permission',
  done: 'done',
  error: 'error',
  stopped: 'stopped',
};

export async function manageSessionsFlow(
  manager: SessionManager,
  onOpen: (id: string) => void,
): Promise<void> {
  for (;;) {
    const sessions = manager.snapshots();
    if (!sessions.length) {
      void vscode.window.showInformationMessage('No Maki sessions for this project yet.');
      return;
    }
    const active = sessions.filter(session => !session.archived);
    const archived = sessions.filter(session => session.archived);
    const items: ManageItem[] = [];
    if (active.length) {
      items.push({ label: 'Active', kind: vscode.QuickPickItemKind.Separator });
      items.push(...active.map(sessionItem));
    }
    if (archived.length) {
      items.push({ label: 'Archived', kind: vscode.QuickPickItemKind.Separator });
      items.push(...archived.map(session => ({ ...sessionItem(session), label: `$(archive) ${session.title}` })));
    }
    const picked = await vscode.window.showQuickPick(items, {
      placeHolder: 'Project sessions — pick one to manage (Esc to close)',
      matchOnDetail: true,
    });
    if (!picked?.sessionId) return;
    if (!(await sessionActionFlow(manager, onOpen, picked.sessionId))) return;
  }
}

function sessionItem(session: SessionSnapshot): ManageItem {
  return {
    label: session.title,
    description: `${STATUS_LABEL[session.status] ?? session.status} · ${session.location}${
      session.branch ? ` · ${session.branch}` : ''
    }`,
    detail: session.cwd,
    sessionId: session.id,
  };
}

interface ActionItem extends vscode.QuickPickItem {
  run?: () => void | Promise<void>;
}

/** Returns false when the action quick pick was dismissed. */
async function sessionActionFlow(
  manager: SessionManager,
  onOpen: (id: string) => void,
  id: string,
): Promise<boolean> {
  const session = manager.snapshots().find(candidate => candidate.id === id);
  if (!session) return false;
  const items: ActionItem[] = [
    {
      label: '$(play) Open',
      description: session.archived ? 'unarchive and show in the sidebar' : 'show in the sidebar',
      run: async () => {
        if (session.archived) manager.unarchive(id);
        onOpen(id);
        if (session.status === 'stopped' || session.status === 'error' || session.status === 'done') {
          await manager.resume(id);
        }
      },
    },
    {
      label: '$(edit) Rename',
      run: async () => {
        const title = await vscode.window.showInputBox({
          prompt: 'Session title',
          value: session.title,
          validateInput: value => (value.trim() ? undefined : 'Title must not be empty'),
        });
        if (title?.trim()) manager.rename(id, title.trim());
      },
    },
    session.archived
      ? { label: '$(file) Unarchive', run: () => manager.unarchive(id) }
      : { label: '$(archive) Archive', description: 'hide from tabs, keep for later', run: () => manager.archive(id) },
    {
      label: '$(trash) Delete…',
      description: 'remove from the list and delete the maki transcript',
      run: async () => {
        const answer = await vscode.window.showWarningMessage(
          `Delete session "${session.title}"? This removes it from the project list and deletes the transcript stored by maki.`,
          { modal: true, detail: `Folder: ${session.cwd}` },
          'Delete',
        );
        if (answer === 'Delete') await manager.deleteSession(id);
      },
    },
  ];
  const picked = await vscode.window.showQuickPick(items, {
    placeHolder: `${session.title}${session.archived ? ' (archived)' : ''}`,
  });
  if (!picked) return false;
  await picked.run?.();
  return true;
}
