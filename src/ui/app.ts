declare const acquireVsCodeApi: () => {
  postMessage(message: unknown): void;
  setState(state: unknown): void;
  getState(): unknown;
};

const vscodeApi = acquireVsCodeApi();

type Block =
  | { kind: 'user'; text: string }
  | { kind: 'agent'; text: string }
  | { kind: 'thought'; text: string }
  | { kind: 'tool'; id: string; title: string; toolKind?: string; status?: string }
  | { kind: 'plan'; entries: Array<{ content: string; status?: string }> }
  | { kind: 'info'; text: string };

interface Snapshot {
  id: string;
  acpSessionId?: string;
  title: string;
  cwd: string;
  location: 'main' | 'worktree' | 'folder';
  branch?: string;
  status: 'connecting' | 'ready' | 'running' | 'permission' | 'done' | 'error' | 'stopped';
  connected: boolean;
  usage?: { used: number; size: number };
  mode?: string;
  modes: Array<{ id: string; name: string }>;
  error?: string;
  permission?: {
    toolCall?: { title?: string; kind?: string };
    options: Array<{ optionId: string; name: string; kind?: string }>;
  };
  archived: boolean;
  transcript: Block[];
}

interface UiState {
  selectedId: string | null;
  detailsOpen: boolean;
}

const saved = (vscodeApi.getState() as UiState | undefined) ?? { selectedId: null, detailsOpen: true };
let sessions: Snapshot[] = [];
let selectedId = saved.selectedId;
let detailsOpen = saved.detailsOpen;
let renaming: string | null = null;
let renameValue = '';
let followBottom = true;
// Which thought blocks the user has expanded, keyed by session + content hash
// so the open state survives the wholesale re-render on every state broadcast.
const openThoughts = new Set<string>();

const root = document.getElementById('app') as HTMLElement;
const style = document.createElement('style');
document.head.appendChild(style);

const STATUS_TEXT: Record<Snapshot['status'], string> = {
  connecting: 'connecting…',
  ready: 'ready',
  running: 'running',
  permission: 'needs permission',
  done: 'done',
  error: 'error',
  stopped: 'stopped',
};

function visible(): Snapshot[] {
  return sessions.filter(session => !session.archived);
}

function selected(): Snapshot | undefined {
  return visible().find(session => session.id === selectedId);
}

function post(message: Record<string, unknown>): void {
  vscodeApi.postMessage(message);
}

function persist(): void {
  vscodeApi.setState({ selectedId, detailsOpen });
}

function esc(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtTokens(value: number): string {
  return value >= 1000 ? `${Math.round(value / 1000)}k` : String(value);
}

function hash(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = (h * 33) ^ text.charCodeAt(i);
  return (h >>> 0).toString(36);
}

interface FieldState {
  value: string;
  start: number;
  end: number;
  focused: boolean;
}

function captureField(field: HTMLInputElement | HTMLTextAreaElement | null): FieldState | undefined {
  if (!field) return undefined;
  return {
    value: field.value,
    start: field.selectionStart ?? 0,
    end: field.selectionEnd ?? 0,
    focused: document.activeElement === field,
  };
}

window.addEventListener('message', event => {
  const data = event.data as { type?: string; id?: string; sessions?: Snapshot[] };
  if (data.type === 'select' && data.id) {
    selectedId = data.id;
    renaming = null;
    followBottom = true;
    persist();
    render();
    return;
  }
  if (data.type !== 'state' || !data.sessions) return;
  sessions = data.sessions;
  const shown = visible();
  if (!selectedId || !shown.some(session => session.id === selectedId)) {
    selectedId = shown[0]?.id ?? null;
  }
  render();
});

window.addEventListener('keydown', event => {
  if (event.key === 'F2' && selectedId) {
    event.preventDefault();
    startRename(selectedId);
  } else if (event.key === 'Escape' && renaming) {
    renaming = null;
    render();
  }
});

function startRename(id: string): void {
  if (!id || renaming === id) return;
  renaming = id;
  renameValue = sessions.find(session => session.id === id)?.title ?? '';
  render();
}

function commitRename(): void {
  if (!renaming) return;
  const title = renameValue.trim();
  if (title) post({ type: 'rename', id: renaming, title });
  renaming = null;
  render();
}

function render(): void {
  const transcriptEl = root.querySelector<HTMLElement>('.transcript');
  const atBottom = transcriptEl
    ? transcriptEl.scrollHeight - transcriptEl.scrollTop - transcriptEl.clientHeight < 40
    : true;
  if (!atBottom) followBottom = false;

  // State broadcasts arrive ~20/s while any session streams; capture in-flight
  // input so the re-render doesn't wipe what the user is typing.
  const promptState = captureField(root.querySelector<HTMLTextAreaElement>('.prompt'));
  const renameState = captureField(root.querySelector<HTMLInputElement>('.rename-input'));

  const current = selected();
  root.innerHTML = `
    <div class="tabbar">
      ${visible().map(tabHtml).join('')}
      <button class="tab add" id="tab-add" title="New session">+</button>
      <div class="spacer"></div>
      <button class="iconbtn" id="tab-manage" title="Manage project sessions (archive, delete, reopen)">≡</button>
      <button class="iconbtn" id="details-toggle" title="Toggle session details">${detailsOpen ? '⇥' : '⇤'}</button>
    </div>
    <div class="body">
      <div class="chat">${chatHtml(current)}</div>
      ${detailsOpen && current ? `<div class="details">${detailsHtml(current)}</div>` : ''}
    </div>`;
  wire(current);

  const prompt = root.querySelector<HTMLTextAreaElement>('.prompt');
  if (prompt && promptState) {
    prompt.value = promptState.value;
    if (promptState.focused && !prompt.disabled) {
      prompt.focus();
      prompt.setSelectionRange(promptState.start, promptState.end);
    }
  }

  if (followBottom) {
    root.querySelector<HTMLElement>('.transcript')?.scrollTo(0, 1e9);
  }
  const renameInput = root.querySelector<HTMLInputElement>('.rename-input');
  if (renameInput) {
    renameInput.value = renameValue;
    // Keep focus while renaming; restore the caret instead of re-selecting
    // all text on every re-render (select() would fight the user's typing).
    if (!renameState || renameState.focused) {
      renameInput.focus();
      if (renameState?.focused) renameInput.setSelectionRange(renameState.start, renameState.end);
      else renameInput.select();
    }
  }
}

function tabHtml(session: Snapshot): string {
  const active = session.id === selectedId ? ' active' : '';
  if (renaming === session.id) {
    return `<span class="tab rename${active}"><input class="rename-input"></span>`;
  }
  return `<button class="tab${active}" data-id="${session.id}" title="${esc(session.cwd)}">
    <span class="dot ${session.status}"></span>
    <span class="tab-title">${esc(session.title)}</span>
  </button>`;
}

function chatHtml(session: Snapshot | undefined): string {
  if (!session) {
    const allArchived = sessions.length > 0;
    return `<div class="empty"><div>${
      allArchived ? 'All sessions are archived.' : 'No sessions yet.'
    }</div>${allArchived ? '<div class="empty-hint">Use ≡ to reopen archived sessions</div>' : ''}<button class="btn primary" id="empty-new">Start a session</button></div>`;
  }
  const blocks = session.transcript.map(block => blockHtml(block, session.id)).join('');
  const error = session.error ? `<div class="block info error">${esc(session.error)}</div>` : '';
  return `<div class="transcript">${blocks}${error}</div>${permissionHtml(session)}${composerHtml(session)}`;
}

function blockHtml(block: Block, sessionKey: string): string {
  switch (block.kind) {
    case 'user':
      return `<div class="block user"><div class="who">You</div><div class="text">${esc(block.text)}</div></div>`;
    case 'agent':
      return `<div class="block agent"><div class="text">${esc(block.text)}</div></div>`;
    case 'thought': {
      const key = `${sessionKey}:${hash(block.text)}`;
      return `<details class="block thought" data-thought="${esc(key)}"${openThoughts.has(key) ? ' open' : ''}><summary>Thinking…</summary><div class="text">${esc(block.text)}</div></details>`;
    }
    case 'tool':
      return `<div class="block tool"><span class="kind">${esc(block.toolKind ?? 'tool')}</span><span class="tool-title">${esc(block.title)}</span>${block.status ? `<span class="tstatus ${esc(block.status)}">${esc(block.status)}</span>` : ''}</div>`;
    case 'plan':
      return `<div class="block plan">${block.entries
        .map(
          entry =>
            `<div class="plan-row"><span class="plan-glyph">${glyphFor(entry.status)}</span>${esc(entry.content)}</div>`,
        )
        .join('')}</div>`;
    case 'info':
      return `<div class="block info">${esc(block.text)}</div>`;
  }
}

function glyphFor(status: string | undefined): string {
  if (status === 'completed') return '✓';
  if (status === 'in_progress') return '▸';
  return '○';
}

function permissionHtml(session: Snapshot): string {
  if (!session.permission) return '';
  const title = session.permission.toolCall?.title ?? 'Maki is asking for permission';
  const options = session.permission.options
    .map(
      option =>
        `<button class="btn" data-permission="${esc(option.optionId)}">${esc(option.name)}</button>`,
    )
    .join('');
  return `<div class="permission"><div class="perm-title">${esc(title)}</div><div class="perm-options">${options}</div></div>`;
}

function composerHtml(session: Snapshot): string {
  const busy = session.status === 'running' || session.status === 'connecting';
  const disconnected = !session.connected;
  const disabled = busy || session.status === 'permission' || disconnected;
  const usage = session.usage
    ? `<div class="usage">${fmtTokens(session.usage.used)} / ${fmtTokens(session.usage.size)}</div>`
    : '';
  const hint = disconnected
    ? `<div class="resume-hint">Session not running — resume to continue.</div>`
    : '';
  const cancel = session.status === 'running' ? `<button class="btn" id="cancel">Cancel</button>` : '';
  const actions = disconnected
    ? `<button class="btn primary" id="resume">Resume session</button>`
    : `${cancel}<button class="btn primary" id="send" ${disabled ? 'disabled' : ''}>Send</button>`;
  return `<div class="composer">
    ${usage}
    ${hint}
    <textarea class="prompt" rows="2" placeholder="Ask Maki… (Enter to send, Shift+Enter for newline)" ${disabled ? 'disabled' : ''}></textarea>
    <div class="composer-buttons">${actions}</div>
  </div>`;
}

function detailsHtml(session: Snapshot): string {
  const locationLabel =
    session.location === 'main' ? 'main checkout' : session.location === 'worktree' ? 'worktree' : 'folder';
  const rows = [
    kv('Where', `${locationLabel}${session.branch ? ` · ${session.branch}` : ''}`),
    kvLink('Folder', session.cwd, 'd-reveal'),
    kv('Status', STATUS_TEXT[session.status]),
  ];
  if (session.modes.length > 1) {
    rows.push(
      `<div class="kv"><span>Mode</span><select id="d-mode">${session.modes
        .map(
          mode =>
            `<option value="${esc(mode.id)}"${mode.id === session.mode ? ' selected' : ''}>${esc(mode.name)}</option>`,
        )
        .join('')}</select></div>`,
    );
  }
  if (session.usage) {
    rows.push(kv('Context', `${fmtTokens(session.usage.used)} / ${fmtTokens(session.usage.size)} tokens`));
  }
  rows.push(kv('Session', session.acpSessionId ?? '—'));
  const active =
    session.status === 'connecting' ||
    session.status === 'ready' ||
    session.status === 'running' ||
    session.status === 'permission';
  const stop = active ? `<button class="btn" id="d-kill">Stop</button>` : '';
  const resume = !active ? `<button class="btn" id="d-resume">Resume</button>` : '';
  return `<div class="details-inner">
    <div class="details-head"><span class="details-title">${esc(session.title)}</span><button class="iconbtn" id="d-rename" title="Rename (F2)">✎</button></div>
    ${rows.join('')}
    <div class="details-actions">${resume}${stop}<button class="btn" id="d-archive" title="Hide from tabs, keep for later">Archive</button><button class="btn danger" id="d-remove" title="Remove from list and delete the maki transcript">Delete</button></div>
  </div>`;
}

function kv(key: string, value: string): string {
  return `<div class="kv"><span>${esc(key)}</span><span class="val">${esc(value)}</span></div>`;
}

function kvLink(key: string, value: string, revealId: string): string {
  return `<div class="kv"><span>${esc(key)}</span><span class="val link" id="${revealId}" title="${esc(value)}">${esc(value)}</span></div>`;
}

function wire(session: Snapshot | undefined): void {
  root.querySelectorAll<HTMLButtonElement>('.tab[data-id]').forEach(tab => {
    tab.addEventListener('click', () => {
      const id = tab.dataset.id;
      if (!id) return;
      selectedId = id;
      renaming = null;
      followBottom = true;
      persist();
      render();
    });
    tab.addEventListener('dblclick', () => startRename(tab.dataset.id ?? ''));
  });
  root.querySelector('#tab-add')?.addEventListener('click', () => post({ type: 'newSession' }));
  root.querySelector('#empty-new')?.addEventListener('click', () => post({ type: 'newSession' }));
  root.querySelector('#tab-manage')?.addEventListener('click', () => post({ type: 'manageSessions' }));
  root.querySelector('#details-toggle')?.addEventListener('click', () => {
    detailsOpen = !detailsOpen;
    persist();
    render();
  });

  // Resume auto-follow when the user scrolls back to the bottom.
  const transcript = root.querySelector<HTMLElement>('.transcript');
  transcript?.addEventListener('scroll', () => {
    followBottom = transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < 40;
  });
  // Remember which thought blocks the user expands across re-renders.
  root.querySelectorAll<HTMLDetailsElement>('.transcript details[data-thought]').forEach(el => {
    el.addEventListener('toggle', () => {
      const key = el.dataset.thought;
      if (!key) return;
      if (el.open) openThoughts.add(key);
      else openThoughts.delete(key);
    });
  });

  const renameInput = root.querySelector<HTMLInputElement>('.rename-input');
  if (renameInput) {
    renameInput.addEventListener('input', () => {
      renameValue = renameInput.value;
    });
    renameInput.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.key === 'Enter') commitRename();
      if (event.key === 'Escape') {
        renaming = null;
        render();
      }
    });
    renameInput.addEventListener('blur', commitRename);
  }

  if (!session) return;

  root.querySelector('#send')?.addEventListener('click', sendPrompt);
  const prompt = root.querySelector<HTMLTextAreaElement>('.prompt');
  prompt?.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      sendPrompt();
    }
  });
  root.querySelector('#cancel')?.addEventListener('click', () => post({ type: 'cancel', id: session.id }));
  root.querySelector('#resume')?.addEventListener('click', () => post({ type: 'resume', id: session.id }));
  root.querySelectorAll<HTMLButtonElement>('[data-permission]').forEach(button => {
    button.addEventListener('click', () => {
      const optionId = button.dataset.permission;
      if (optionId) post({ type: 'replyPermission', id: session.id, optionId });
    });
  });

  root.querySelector('#d-rename')?.addEventListener('click', () => startRename(session.id));
  root.querySelector('#d-reveal')?.addEventListener('click', () => post({ type: 'reveal', id: session.id }));
  root.querySelector('#d-resume')?.addEventListener('click', () => post({ type: 'resume', id: session.id }));
  root.querySelector('#d-kill')?.addEventListener('click', () => post({ type: 'kill', id: session.id }));
  root.querySelector('#d-remove')?.addEventListener('click', () => post({ type: 'remove', id: session.id }));
  root.querySelector('#d-archive')?.addEventListener('click', () => post({ type: 'archive', id: session.id }));
  root.querySelector<HTMLSelectElement>('#d-mode')?.addEventListener('change', event => {
    const modeId = (event.target as HTMLSelectElement).value;
    post({ type: 'setMode', id: session.id, modeId });
  });
}

function sendPrompt(): void {
  const prompt = root.querySelector<HTMLTextAreaElement>('.prompt');
  const text = prompt?.value.trim();
  if (!text || !selectedId) return;
  post({ type: 'send', id: selectedId, text });
  if (prompt) prompt.value = '';
  followBottom = true;
}

const CSS = `
:root { font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); color: var(--vscode-foreground); }
* { box-sizing: border-box; }
html, body, #app { height: 100%; margin: 0; }
#app { display: flex; flex-direction: column; }
.tabbar { display: flex; align-items: center; gap: 2px; padding: 4px 6px; border-bottom: 1px solid var(--vscode-panel-border); overflow-x: auto; flex-shrink: 0; }
.tab { background: none; border: 1px solid transparent; color: var(--vscode-foreground); padding: 3px 8px; border-radius: 3px; cursor: pointer; display: flex; align-items: center; gap: 6px; white-space: nowrap; max-width: 170px; font-family: inherit; font-size: inherit; }
.tab.active { background: var(--vscode-editor-inactiveSelectionBackground); border-color: var(--vscode-panel-border); }
.tab.rename { cursor: default; }
.tab-title { overflow: hidden; text-overflow: ellipsis; }
.tab.add { font-size: 14px; padding: 2px 8px; }
.spacer { flex: 1; }
.iconbtn { background: none; border: none; color: var(--vscode-foreground); cursor: pointer; padding: 2px 6px; font-family: inherit; }
.rename-input { width: 130px; background: var(--vscode-input-background); color: var(--vscode-input-foreground); border: 1px solid var(--vscode-focusBorder); border-radius: 2px; font-family: inherit; font-size: inherit; }
.dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }
.dot.ready, .dot.done { background: var(--vscode-charts-green); }
.dot.connecting, .dot.permission { background: var(--vscode-charts-yellow); }
.dot.running { background: var(--vscode-charts-blue); animation: pulse 1.2s infinite; }
.dot.error { background: var(--vscode-charts-red); }
.dot.stopped { background: var(--vscode-disabledForeground); }
@keyframes pulse { 50% { opacity: 0.35; } }
.body { display: flex; flex: 1; min-height: 0; }
.chat { display: flex; flex-direction: column; flex: 1; min-width: 0; }
.transcript { flex: 1; overflow-y: auto; padding: 8px 10px; }
.block { margin-bottom: 10px; }
.block .text { white-space: pre-wrap; word-break: break-word; line-height: 1.45; }
.block.user .who { font-size: 11px; color: var(--vscode-descriptionForeground); margin-bottom: 2px; }
.block.user .text { background: var(--vscode-editor-inactiveSelectionBackground); padding: 6px 8px; border-radius: 4px; }
.thought { color: var(--vscode-descriptionForeground); }
.thought summary { cursor: pointer; font-style: italic; }
.block.thought .text { padding: 4px 0 0 12px; border-left: 2px solid var(--vscode-panel-border); }
.block.tool { font-size: 0.95em; color: var(--vscode-descriptionForeground); display: flex; align-items: baseline; gap: 5px; flex-wrap: wrap; }
.tool-title { word-break: break-word; }
.kind { background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); border-radius: 3px; padding: 0 5px; font-size: 0.85em; flex-shrink: 0; }
.tstatus.completed { color: var(--vscode-charts-green); }
.tstatus.failed { color: var(--vscode-charts-red); }
.tstatus.in_progress { color: var(--vscode-charts-blue); }
.block.info { color: var(--vscode-descriptionForeground); font-style: italic; font-size: 0.9em; white-space: pre-wrap; }
.block.info.error { color: var(--vscode-errorForeground); }
.plan-row { padding: 1px 0; }
.plan-glyph { margin-right: 6px; }
.permission { border-top: 1px solid var(--vscode-panel-border); padding: 8px 10px; }
.perm-title { margin-bottom: 6px; }
.perm-options { display: flex; gap: 6px; flex-wrap: wrap; }
.composer { border-top: 1px solid var(--vscode-panel-border); padding: 6px 8px; display: flex; flex-direction: column; gap: 6px; }
.usage { font-size: 11px; color: var(--vscode-descriptionForeground); text-align: right; }
.resume-hint { font-size: 11px; color: var(--vscode-descriptionForeground); text-align: center; }
.prompt { width: 100%; resize: vertical; min-height: 36px; background: var(--vscode-input-background); color: var(--vscode-input-foreground); border: 1px solid var(--vscode-input-border, transparent); border-radius: 3px; padding: 6px; font-family: inherit; font-size: inherit; }
.composer-buttons { display: flex; gap: 6px; justify-content: flex-end; }
.btn { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); border: none; border-radius: 3px; padding: 4px 10px; cursor: pointer; font-family: inherit; font-size: inherit; }
.btn.primary { background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
.btn:disabled { opacity: 0.5; cursor: default; }
.btn.danger { color: var(--vscode-errorForeground); }
.empty { display: flex; flex-direction: column; align-items: center; gap: 10px; padding: 40px 0; color: var(--vscode-descriptionForeground); }
.empty-hint { font-size: 0.9em; opacity: 0.8; }
.details { width: 230px; flex-shrink: 0; border-left: 1px solid var(--vscode-panel-border); padding: 8px; overflow-y: auto; }
.details-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; font-weight: 600; }
.details-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.kv { display: flex; flex-direction: column; gap: 1px; margin-bottom: 8px; font-size: 0.92em; }
.kv > span:first-child { color: var(--vscode-descriptionForeground); font-size: 0.85em; }
.kv .val { word-break: break-all; }
.kv .link { cursor: pointer; text-decoration: underline dotted; }
.kv select { background: var(--vscode-dropdown-background); color: var(--vscode-dropdown-foreground); border: 1px solid var(--vscode-dropdown-border, transparent); border-radius: 2px; font-family: inherit; font-size: inherit; }
.details-actions { display: flex; flex-direction: column; gap: 6px; margin-top: 12px; }
`;
style.textContent = CSS;