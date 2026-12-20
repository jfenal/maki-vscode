import {
  CommandFile,
  Effect,
  InitLuaConfig,
  LevelSnapshot,
  McpFile,
  McpServerConfig,
  ModelDef,
  PermissionsFile,
  ProviderDef,
  ToolPermissions,
} from '../config/types';

interface SettingsState {
  level: 'user' | 'project';
  dir: string;
  hasWorkspace: boolean;
  folders: Array<{ name: string; path: string }>;
  folder?: string;
  note?: string;
  trust: { trusted: boolean; storedPaths: string[] } | null;
  knownPlugins: string[];
  snapshot: LevelSnapshot;
}

interface McpDraftServer extends McpServerConfig {
  commandText: string;
  envText: string;
  headerText: string;
}

interface McpDraft {
  deferToolsText: string;
  servers: McpDraftServer[];
}

interface PermToolDraft {
  name: string;
  isNew: boolean;
  allowAll: boolean;
  allowText: string;
  denyText: string;
  defaultText: string;
  // True when the file explicitly wrote allow = [] / deny = []. Patterns win when
  // typed; empty text with the flag keeps the explicit empty list instead of unset.
  allowEmpty?: boolean;
  denyEmpty?: boolean;
}

interface PermServerDraft {
  name: string;
  isNew: boolean;
  allowText: string;
  denyText: string;
  defaultText: string;
  allowEmpty?: boolean;
  denyEmpty?: boolean;
}

interface PermDraft {
  defaultText: string;
  tools: PermToolDraft[];
  mcpServers: PermServerDraft[];
}

interface ProviderDraft extends ProviderDef {
  headerText: string;
  models: ModelDef[];
}

interface CommandDraft {
  name: string;
  isNew: boolean;
  description: string;
  argumentHint: string;
  body: string;
}

interface InitLuaUiState {
  alwaysThinkingText: string;
  alwaysThinkingEnabled: boolean;
  compactionBufferText: string;
}

interface Draft {
  mcp: McpDraft;
  providers: ProviderDraft[];
  permissions: PermDraft;
  initLua: InitLuaConfig;
  initLuaUi: InitLuaUiState;
  commands: CommandDraft[];
  deletedCommands: string[];
}

declare function acquireVsCodeApi(): { postMessage: (message: unknown) => void };
const vscodeApi = acquireVsCodeApi();

const style = document.createElement('style');
document.head.appendChild(style);
style.textContent = `
  * { box-sizing: border-box; }
  body { margin: 0; padding: 16px; font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); color: var(--vscode-foreground); background: var(--vscode-editor-background); }
  #app { max-width: 900px; margin: 0 auto; }
  h1 { font-size: 1.4em; margin: 0; }
  h2 { font-size: 1.15em; margin: 0 0 4px; }
  h3 { font-size: 1em; margin: 20px 0 8px; border-bottom: 1px solid var(--vscode-widget-border, #444); padding-bottom: 4px; }
  .header { margin-bottom: 16px; }
  .header-top { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
  .level-toggle { display: flex; gap: 6px; }
  .dir-row { display: flex; align-items: center; gap: 8px; margin-top: 8px; }
  .folder-select { display: flex; align-items: center; gap: 6px; font-size: 0.9em; }
  .dir { font-family: var(--vscode-editor-font-family, monospace); font-size: 0.9em; background: var(--vscode-textCodeBlock-background, #0002); padding: 2px 6px; border-radius: 3px; word-break: break-all; }
  .note { margin-top: 8px; color: var(--vscode-descriptionForeground); }
  .trust-banner { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 10px; padding: 8px 12px; border-radius: 4px; border: 1px solid transparent; }
  .trust-banner.trusted { background: color-mix(in srgb, var(--vscode-charts-green, #3fb950) 12%, transparent); border-color: var(--vscode-charts-green, #3fb950); }
  .trust-banner.untrusted { background: color-mix(in srgb, var(--vscode-editor-warning-foreground, #d29922) 14%, transparent); border-color: var(--vscode-editor-warning-foreground, #d29922); }
  .error-box { margin-top: 10px; padding: 8px 12px; border-radius: 4px; background: color-mix(in srgb, var(--vscode-errorForeground, #f14c4c) 12%, transparent); border: 1px solid var(--vscode-errorForeground, #f14c4c); color: var(--vscode-errorForeground, #f14c4c); white-space: pre-wrap; }
  .body { display: flex; gap: 16px; align-items: flex-start; }
  .nav { display: flex; flex-direction: column; gap: 4px; min-width: 160px; position: sticky; top: 0; }
  .nav-btn { text-align: left; }
  .main { flex: 1; min-width: 0; }
  .section-header p { margin: 0 0 12px; }
  .hint { color: var(--vscode-descriptionForeground); font-size: 0.9em; margin-top: 2px; }
  .field { margin: 10px 0; display: flex; flex-direction: column; }
  .field > label { font-weight: 600; margin-bottom: 3px; font-size: 0.92em; }
  .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 0 16px; }
  .grid3 { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 0 16px; }
  @media (max-width: 700px) { .grid2, .grid3 { grid-template-columns: 1fr; } }
  input[type="text"], input[type="password"], input[type="number"], textarea, select { width: 100%; padding: 5px 8px; background: var(--vscode-input-background); color: var(--vscode-input-foreground); border: 1px solid var(--vscode-input-border, #555); border-radius: 3px; font-family: inherit; font-size: 1em; }
  .secret-row { display: flex; align-items: center; gap: 10px; }
  .secret-row input { flex: 1; }
  .secret-row .check { margin: 0; flex: none; }
  textarea { font-family: var(--vscode-editor-font-family, monospace); resize: vertical; }
  input:focus, textarea:focus, select:focus { outline: 1px solid var(--vscode-focusBorder); }
  .check { display: inline-flex; align-items: center; gap: 6px; margin: 4px 12px 4px 0; cursor: pointer; }
  .checks { display: flex; flex-wrap: wrap; margin: 6px 0; }
  .plugin-grid { max-height: 220px; overflow-y: auto; }
  .btn { padding: 5px 12px; border: none; border-radius: 3px; background: var(--vscode-button-background); color: var(--vscode-button-foreground); cursor: pointer; font-size: 1em; }
  .btn:hover { background: var(--vscode-button-hoverBackground); }
  .btn.secondary { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
  .btn.secondary:hover { background: var(--vscode-button-secondaryHoverBackground); }
  .btn.active { outline: 1px solid var(--vscode-focusBorder); }
  .btn:disabled { opacity: 0.5; cursor: default; }
  .card { border: 1px solid var(--vscode-widget-border, #444); border-radius: 5px; padding: 12px; margin: 12px 0; }
  .card-header { display: flex; align-items: center; gap: 12px; margin-bottom: 8px; }
  .card-header strong { flex: 1; font-family: var(--vscode-editor-font-family, monospace); }
  .card-header input { flex: 1; }
  .actions { display: flex; gap: 8px; align-items: center; margin: 12px 0; flex-wrap: wrap; }
  .actions select, .actions input { max-width: 260px; }
  .save-bar { display: flex; align-items: center; gap: 12px; margin-top: 20px; padding-top: 12px; border-top: 1px solid var(--vscode-widget-border, #444); }
  .status-row { font-size: 0.95em; }
  .status-row .ok, #section-status.ok { color: var(--vscode-charts-green, #3fb950); }
  #section-status.error { color: var(--vscode-errorForeground, #f14c4c); white-space: pre-wrap; }
  .models { display: flex; flex-direction: column; gap: 6px; }
  .model-row { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
  .model-row input[type="text"] { flex: 1 1 140px; min-width: 120px; }
  .model-row input[type="number"] { width: 90px; }
  .model-row select { width: auto; }
  .grow { flex: 1; }
  .mcp-header { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
  .import-overlay { position: fixed; inset: 0; background: color-mix(in srgb, #000 45%, transparent); display: flex; align-items: center; justify-content: center; z-index: 50; }
  .import-dialog { background: var(--vscode-editor-background); border: 1px solid var(--vscode-widget-border, #444); border-radius: 6px; padding: 16px 20px; width: min(880px, 95vw); max-height: 86vh; overflow-y: auto; box-shadow: 0 8px 28px rgba(0, 0, 0, 0.45); }
  .import-row { display: grid; grid-template-columns: minmax(150px, 1fr) minmax(160px, 1.3fr) 122px 142px; gap: 10px; align-items: center; padding: 7px 0; border-bottom: 1px solid var(--vscode-widget-border, #333); }
  .import-row.import-col-head { border-bottom-color: var(--vscode-widget-border, #555); padding-bottom: 6px; }
  .import-src { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .import-badges { display: flex; flex-wrap: wrap; gap: 4px; }
  .import-badge { align-self: flex-start; font-size: 0.78em; padding: 1px 7px; border-radius: 9px; background: var(--vscode-badge-background, #4d4d4d); color: var(--vscode-badge-foreground, #fff); }
  .import-preview { font-family: var(--vscode-editor-font-family, monospace); font-size: 0.82em; color: var(--vscode-descriptionForeground); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .import-name-input { font-family: var(--vscode-editor-font-family, monospace); }
  .import-name-error { color: var(--vscode-errorForeground, #f14c4c); font-size: 0.85em; margin-top: 2px; }
  .import-target { display: flex; align-items: center; gap: 6px; }
  .import-target input[type="checkbox"] { width: auto; margin: 0; flex: none; }
  .import-status-badge { font-size: 0.78em; padding: 1px 6px; border-radius: 9px; white-space: nowrap; border: 1px solid transparent; }
  .import-status-badge.imported { color: var(--vscode-charts-green, #3fb950); border-color: var(--vscode-charts-green, #3fb950); }
  .import-status-badge.name-taken { color: var(--vscode-editor-warning-foreground, #d29922); border-color: var(--vscode-editor-warning-foreground, #d29922); }
  .import-status-badge.new { color: var(--vscode-descriptionForeground); border-color: var(--vscode-widget-border, #555); }
  .import-footer { display: flex; align-items: center; gap: 8px; padding-top: 12px; margin-top: 10px; border-top: 1px solid var(--vscode-widget-border, #444); flex-wrap: wrap; }
  .import-status { font-size: 0.9em; }
  .import-status.ok { color: var(--vscode-charts-green, #3fb950); }
  .import-status.error { color: var(--vscode-errorForeground, #f14c4c); white-space: pre-wrap; }
  .import-notes { margin: 6px 0; display: flex; flex-direction: column; gap: 2px; }
  @media (max-width: 700px) { .import-row { grid-template-columns: 1fr 1fr; } }
`;

const SECTIONS: Array<[string, string]> = [
  ['mcp', 'MCP Servers'],
  ['providers', 'Providers'],
  ['permissions', 'Permissions'],
  ['settings', 'Settings (init.lua)'],
  ['commands', 'Commands'],
];

const COMMON_TOOLS = [
  'bash',
  'websearch',
  'webfetch',
  'task',
  'code_execution',
  'batch',
  'write',
  'edit',
  'multiedit',
  'edit_lines',
];

const EFFECT_OPTIONS: Array<[string, string]> = [
  ['', 'inherit'],
  ['prompt', 'prompt'],
  ['allow', 'allow'],
  ['deny', 'deny'],
];

let state: SettingsState | null = null;
let draft: Draft | null = null;
let activeSection = 'mcp';
let status: { kind: string; message: string; ok: boolean } | null = null;
// Set when a section was saved; the next `state` message carries the fresh snapshot that
// section should be resynced from (see resyncSection).
let pendingResync: string | null = null;

interface ImportRow {
  id: string;
  name: string;
  sources: string[];
  preview: string;
  key: string;
  toUser: boolean;
  toProject: boolean;
}
interface ImportExisting {
  name: string;
  key: string;
}
let importRows: ImportRow[] | null = null;
let importExisting: { user: ImportExisting[]; project: ImportExisting[] } = { user: [], project: [] };
let importNotes: string[] = [];
let importHasWorkspace = true;

type ImportStatus = 'imported' | 'name-taken' | 'new';

/** Mirrors maki's server-name rule (ASCII alphanumeric + dashes, 1-64 chars); host remains the authority. */
const SERVER_NAME_RE = /^[a-zA-Z0-9-]{1,64}$/;

function importStatusOf(row: ImportRow, level: 'user' | 'project'): ImportStatus {
  const list = level === 'user' ? importExisting.user : importExisting.project;
  if (row.key && list.some(e => e.key === row.key)) return 'imported';
  if (list.some(e => e.name === row.name)) return 'name-taken';
  return 'new';
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function lines(text: string): string[] {
  return text
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean);
}

function pairsToText(record?: Record<string, string>): string {
  if (!record) return '';
  return Object.entries(record)
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
}

function parsePairs(text: string): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  for (const line of lines(text)) {
    const idx = line.indexOf('=');
    if (idx > 0) out[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
  }
  return Object.keys(out).length ? out : undefined;
}

function initDraft(snapshot: LevelSnapshot): Draft {
  const initLua = snapshot.initLua.parsed ? clone(snapshot.initLua.parsed) : {};
  const alwaysThinking = initLua.alwaysThinking;
  const compactionBuffer = initLua.agent?.compactionBuffer;
  return {
    mcp: {
      deferToolsText: snapshot.mcp.deferTools !== undefined ? String(snapshot.mcp.deferTools) : '',
      servers: snapshot.mcp.servers.map(s => ({
        ...clone(s),
        commandText: (s.command ?? []).join('\n'),
        envText: pairsToText(s.environment),
        headerText: pairsToText(s.headers),
      })),
    },
    providers: snapshot.providers.map(p => ({
      ...clone(p),
      headerText: pairsToText(p.headers),
      models: clone(p.models ?? []),
    })),
    permissions: {
      defaultText: snapshot.permissions.default ?? '',
      tools: Object.entries(snapshot.permissions.tools).map(([name, tool]) => ({
        name,
        isNew: false,
        allowAll: tool.allow === true,
        allowText: Array.isArray(tool.allow) ? tool.allow.join('\n') : '',
        allowEmpty: Array.isArray(tool.allow) && tool.allow.length === 0,
        denyText: (tool.deny ?? []).join('\n'),
        denyEmpty: Array.isArray(tool.deny) && tool.deny.length === 0,
        defaultText: tool.default ?? '',
      })),
      mcpServers: Object.entries(snapshot.permissions.mcpServers).map(([name, perms]) => ({
        name,
        isNew: false,
        allowText: (perms.allow ?? []).join('\n'),
        allowEmpty: Array.isArray(perms.allow) && perms.allow.length === 0,
        denyText: (perms.deny ?? []).join('\n'),
        denyEmpty: Array.isArray(perms.deny) && perms.deny.length === 0,
        defaultText: perms.default ?? '',
      })),
    },
    initLua,
    initLuaUi: {
      alwaysThinkingText:
        typeof alwaysThinking === 'number' ? String(alwaysThinking) : typeof alwaysThinking === 'string' ? alwaysThinking : '',
      alwaysThinkingEnabled: alwaysThinking === true,
      compactionBufferText:
        typeof compactionBuffer === 'number' ? String(compactionBuffer) : typeof compactionBuffer === 'string' ? compactionBuffer : '',
    },
    commands: snapshot.commands.map(c => ({
      name: c.name,
      isNew: false,
      description: c.description ?? '',
      argumentHint: c.argumentHint ?? '',
      body: c.body,
    })),
    deletedCommands: [],
  };
}

// Rebuild only the draft section that was just saved, from the fresh snapshot. Other sections
// keep their unsaved edits. Without this the draft goes stale after every save: deletedCommands
// would keep re-deleting recreated commands and new commands would keep isNew, orphaning files.
function resyncSection(draft: Draft, snapshot: LevelSnapshot, kind: string): void {
  const fresh = initDraft(snapshot);
  switch (kind) {
    case 'mcp':
      draft.mcp = fresh.mcp;
      break;
    case 'providers':
      draft.providers = fresh.providers;
      break;
    case 'permissions':
      draft.permissions = fresh.permissions;
      break;
    case 'initlua':
      draft.initLua = fresh.initLua;
      draft.initLuaUi = fresh.initLuaUi;
      break;
    case 'commands':
      draft.commands = fresh.commands;
      draft.deletedCommands = [];
      break;
  }
}

function stripEmpty(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripEmpty);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined) continue;
      if (v === '') continue;
      out[k] = stripEmpty(v);
    }
    return out;
  }
  return value;
}

function collectMcp(d: Draft): McpFile {
  const servers = d.mcp.servers.map(s => {
    const out: Record<string, unknown> = { ...s };
    delete out.commandText;
    delete out.envText;
    delete out.headerText;
    if (s.url) {
      // http: command/env belong to the hidden stdio form — never send stale drafts.
      delete out.command;
      delete out.environment;
      const headers = parsePairs(s.headerText);
      if (headers) out.headers = headers;
      else delete out.headers;
    } else {
      // stdio: drop http-only fields so hidden drafts can't conflict or leak.
      delete out.url;
      delete out.headers;
      delete out.oauth;
      delete out.caFile;
      const command = lines(s.commandText);
      if (command.length) out.command = command;
      else delete out.command;
      const environment = parsePairs(s.envText);
      if (environment) out.environment = environment;
      else delete out.environment;
    }
    return out as unknown as McpServerConfig;
  });
  const deferToolsText = d.mcp.deferToolsText.trim();
  return stripEmpty({
    deferTools: deferToolsText ? Number(deferToolsText) : undefined,
    servers,
  }) as McpFile;
}

function collectPermissions(d: Draft): PermissionsFile {
  const tools: Record<string, ToolPermissions> = {};
  for (const t of d.permissions.tools) {
    const entry: ToolPermissions = {};
    if (t.allowAll) entry.allow = true;
    else {
      const patterns = lines(t.allowText);
      if (patterns.length) entry.allow = patterns;
      else if (t.allowEmpty) entry.allow = [];
    }
    const deny = lines(t.denyText);
    if (deny.length) entry.deny = deny;
    else if (t.denyEmpty) entry.deny = [];
    if (t.defaultText) entry.default = t.defaultText as Effect;
    if (entry.allow !== undefined || entry.deny !== undefined || entry.default !== undefined) {
      tools[t.name] = entry;
    }
  }
  const mcpServers: PermissionsFile['mcpServers'] = {};
  for (const s of d.permissions.mcpServers) {
    const entry: PermissionsFile['mcpServers'][string] = {};
    const allow = lines(s.allowText);
    if (allow.length) entry.allow = allow;
    else if (s.allowEmpty) entry.allow = [];
    const deny = lines(s.denyText);
    if (deny.length) entry.deny = deny;
    else if (s.denyEmpty) entry.deny = [];
    if (s.defaultText) entry.default = s.defaultText as Effect;
    if (entry.allow !== undefined || entry.deny !== undefined || entry.default !== undefined) {
      mcpServers[s.name] = entry;
    }
  }
  return {
    default: d.permissions.defaultText ? (d.permissions.defaultText as Effect) : undefined,
    tools,
    mcpServers,
  };
}

function collectProviders(d: Draft): ProviderDef[] {
  return d.providers.map(p => {
    const out: Record<string, unknown> = { ...p };
    delete out.headerText;
    delete out.models;
    const headers = parsePairs(p.headerText);
    if (headers) out.headers = headers;
    const models = p.models.filter(m => m.id.trim());
    if (models.length) out.models = models;
    return out as unknown as ProviderDef;
  });
}

function collectInitLua(d: Draft): InitLuaConfig {
  const cfg: Record<string, unknown> = { ...d.initLua };
  delete cfg.alwaysThinking;
  const thinkingText = d.initLuaUi.alwaysThinkingText.trim();
  if (d.initLuaUi.alwaysThinkingEnabled) cfg.alwaysThinking = true;
  else if (thinkingText) cfg.alwaysThinking = /^\d+$/.test(thinkingText) ? Number(thinkingText) : thinkingText;
  const agent: Record<string, unknown> = { ...(cfg.agent as Record<string, unknown> | undefined) };
  const bufferText = d.initLuaUi.compactionBufferText.trim();
  if (bufferText) agent.compactionBuffer = /^\d+$/.test(bufferText) ? Number(bufferText) : bufferText;
  else delete agent.compactionBuffer;
  if (Object.keys(agent).length) cfg.agent = agent;
  else delete cfg.agent;
  return stripEmpty(cfg) as InitLuaConfig;
}

function collectCommands(d: Draft): { commands: Array<Omit<CommandFile, 'path'>>; deleted: string[] } {
  const commands = d.commands
    .filter(c => c.name.trim())
    .map(c => ({
      name: c.name.trim(),
      description: c.description.trim() || undefined,
      argumentHint: c.argumentHint.trim() || undefined,
      body: c.body,
    }));
  return { commands, deleted: d.deletedCommands };
}

function h(tag: string, attrs: Record<string, unknown> = {}, ...children: Array<Node | string | null | undefined>): HTMLElement {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = String(value);
    else if (key === 'text') node.textContent = String(value);
    else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value as EventListener);
    } else node.setAttribute(key, String(value));
  }
  for (const child of children) {
    if (child !== null && child !== undefined) node.append(child);
  }
  return node;
}

function field(label: string, control: HTMLElement, hint?: string): HTMLElement {
  return h(
    'div',
    { class: 'field' },
    h('label', { text: label }),
    control,
    hint ? h('div', { class: 'hint', text: hint }) : null,
  );
}

function input(value: string, onInput: (value: string) => void, attrs: Record<string, unknown> = {}): HTMLInputElement {
  const el = h('input', { type: 'text', ...attrs }) as HTMLInputElement;
  el.value = value;
  el.addEventListener('input', () => onInput(el.value));
  return el;
}

// Secret values are masked by default; the toggle reveals for editing. Re-renders
// always start masked.
function secretInput(value: string, onInput: (value: string) => void): HTMLElement {
  const el = input(value, onInput, { type: 'password', autocomplete: 'off', spellcheck: 'false' });
  return h(
    'div',
    { class: 'secret-row' },
    el,
    check(false, v => {
      el.type = v ? 'text' : 'password';
    }, 'show'),
  );
}

function area(value: string, onInput: (value: string) => void, rows = 3, attrs: Record<string, unknown> = {}): HTMLTextAreaElement {
  const el = h('textarea', { rows: String(rows), ...attrs }) as HTMLTextAreaElement;
  el.value = value;
  el.addEventListener('input', () => onInput(el.value));
  return el;
}

function check(checked: boolean, onChange: (value: boolean) => void, label?: string): HTMLElement {
  const box = h('input', { type: 'checkbox' }) as HTMLInputElement;
  box.checked = checked;
  box.addEventListener('change', () => onChange(box.checked));
  if (!label) return box;
  return h('label', { class: 'check' }, box, ` ${label}`);
}

function checkboxInput(checked: boolean, onChange: (value: boolean) => void): HTMLInputElement {
  const box = h('input', { type: 'checkbox' }) as HTMLInputElement;
  box.checked = checked;
  box.addEventListener('change', () => onChange(box.checked));
  return box;
}

function sel(options: Array<[string, string]>, value: string, onChange: (value: string) => void): HTMLSelectElement {
  const el = h('select') as HTMLSelectElement;
  for (const [v, label] of options) {
    const option = h('option', { value: v, text: label }) as HTMLOptionElement;
    if (v === value) option.selected = true;
    el.append(option);
  }
  el.addEventListener('change', () => onChange(el.value));
  return el;
}

function numInput(value: number | undefined, onChange: (value: number | undefined) => void, attrs: Record<string, unknown> = {}): HTMLInputElement {
  const el = h('input', { type: 'number', ...attrs }) as HTMLInputElement;
  if (value !== undefined) el.value = String(value);
  el.addEventListener('input', () => {
    const text = el.value.trim();
    let num = text ? Number(text) : undefined;
    // Clamp typed values to the min attribute (e.g. defer_tools must not go negative).
    const min = attrs.min !== undefined ? Number(attrs.min) : undefined;
    if (num !== undefined && min !== undefined && !Number.isNaN(min) && num < min) {
      num = min;
      el.value = String(min);
    }
    onChange(num);
  });
  return el;
}

function button(label: string, onClick: () => void, extra: Record<string, unknown> = {}): HTMLElement {
  return h('button', { class: 'btn', ...extra, text: label, onclick: onClick } as Record<string, unknown>);
}

function card(...children: Array<Node | string | null>): HTMLElement {
  return h('div', { class: 'card' }, ...children);
}

function sectionHeader(title: string, hint?: string): HTMLElement {
  return h('div', { class: 'section-header' }, h('h2', { text: title }), hint ? h('p', { class: 'hint', text: hint }) : null);
}

function statusRow(): HTMLElement {
  const row = h('div', { class: 'status-row' });
  row.append(h('span', { id: 'section-status', class: status ? (status.ok ? 'ok' : 'error') : '' }, status?.message ?? ''));
  return row;
}

function renderSaveBar(onSave: () => void): HTMLElement {
  return h('div', { class: 'save-bar' }, button('Save', onSave), statusRow());
}

function renderApp(): void {
  const root = document.getElementById('app');
  if (!root) return;
  root.replaceChildren();
  if (!state) {
    root.append(h('p', { class: 'hint', text: 'Loading configuration…' }));
    return;
  }
  root.append(renderHeader(), renderBody());
  if (importRows) root.append(renderImportModal());
}

function renderHeader(): HTMLElement {
  const s = state!;
  const levelButtons = h(
    'div',
    { class: 'level-toggle' },
    button('User config', () => post({ type: 'setLevel', level: 'user' }), {
      class: `btn ${s.level === 'user' ? 'active' : ''}`,
      disabled: s.level === 'user' ? 'true' : undefined,
    }),
    button('Project config', () => post({ type: 'setLevel', level: 'project' }), {
      class: `btn ${s.level === 'project' ? 'active' : ''}`,
      disabled: !s.hasWorkspace || s.level === 'project' ? 'true' : undefined,
    }),
  );
  const header = h(
    'div',
    { class: 'header' },
    h('div', { class: 'header-top' }, h('h1', { text: 'Maki Settings' }), levelButtons),
    h(
      'div',
      { class: 'dir-row' },
      s.level === 'project' && s.folders.length > 1 ? renderFolderSelect(s) : null,
      h('code', { class: 'dir', text: s.dir }),
      button('Reveal', () => post({ type: 'revealDir' }), { class: 'btn secondary' }),
    ),
    s.note ? h('div', { class: 'note', text: s.note }) : null,
    s.level === 'project' && s.trust ? renderTrustBanner(s.trust) : null,
    s.snapshot.errors.length
      ? h('div', { class: 'error-box' }, ...s.snapshot.errors.map(e => h('div', { text: e })))
      : null,
  );
  return header;
}

function renderFolderSelect(s: SettingsState): HTMLElement {
  const nameCounts = new Map<string, number>();
  for (const f of s.folders) nameCounts.set(f.name, (nameCounts.get(f.name) ?? 0) + 1);
  const options = s.folders.map(
    f => [f.path, (nameCounts.get(f.name) ?? 0) > 1 ? f.path : f.name] as [string, string],
  );
  return h(
    'label',
    { class: 'folder-select' },
    'Folder: ',
    sel(options, s.folder ?? '', path => post({ type: 'setFolder', path })),
  );
}

function renderTrustBanner(trust: { trusted: boolean; storedPaths: string[] }): HTMLElement {
  if (trust.trusted) {
    return h(
      'div',
      { class: 'trust-banner trusted' },
      h('span', { text: 'This project is trusted — .maki/ config applies to agent sessions.' }),
      button('Untrust', () => post({ type: 'trustRemove' }), { class: 'btn secondary' }),
    );
  }
  return h(
    'div',
    { class: 'trust-banner untrusted' },
    h('span', { text: 'This project is NOT trusted — maki skips .maki/ config (env, permissions, init.lua, mcp) for it.' }),
    button('Trust this project', () => post({ type: 'trustAdd' })),
  );
}

function renderBody(): HTMLElement {
  const nav = h(
    'nav',
    { class: 'nav' },
    ...SECTIONS.map(([id, label]) =>
      button(label, () => {
        activeSection = id;
        renderApp();
      }, { class: `btn nav-btn ${activeSection === id ? 'active' : ''}` }),
    ),
  );
  const main = h('main', { class: 'main' }, renderSection());
  return h('div', { class: 'body' }, nav, main);
}

function renderSection(): HTMLElement {
  const d = draft!;
  switch (activeSection) {
    case 'mcp':
      return renderMcp(d);
    case 'providers':
      return renderProviders(d);
    case 'permissions':
      return renderPermissions(d);
    case 'settings':
      return renderSettings(d);
    case 'commands':
      return renderCommands(d);
    default:
      return h('p', {});
  }
}

function post(message: Record<string, unknown>): void {
  vscodeApi.postMessage(message);
}

function renderMcp(d: Draft): HTMLElement {
  const container = h('div', { class: 'section' });
  container.append(
    h(
      'div',
      { class: 'section-header mcp-header' },
      h(
        'div',
        { class: 'grow' },
        h('h2', { text: 'MCP Servers' }),
        h('p', { class: 'hint', text: 'Configured in mcp.toml. Stdio servers use command; HTTP servers use url.' }),
      ),
      button('Import…', () => post({ type: 'discoverMcpImports' }), { class: 'btn secondary' }),
    ),
    field(
      'defer_tools',
      numInput(
        d.mcp.deferToolsText.trim() ? Number(d.mcp.deferToolsText) : undefined,
        v => {
          d.mcp.deferToolsText = v === undefined ? '' : String(v);
        },
        { min: '0' },
      ),
      'Number of tools to defer before loading full definitions (0 or more).',
    ),
  );
  for (const server of d.mcp.servers) {
    container.append(mcpServerCard(d, server));
  }
  container.append(
    h(
      'div',
      { class: 'actions' },
      button('Add server', () => {
        d.mcp.servers.push({
          name: `server${d.mcp.servers.length + 1}`,
          enabled: true,
          commandText: '',
          envText: '',
          headerText: '',
        });
        renderApp();
      }),
    ),
    renderSaveBar(() => post({ type: 'save', kind: 'mcp', payload: collectMcp(d) })),
  );
  return container;
}

function mcpServerCard(d: Draft, server: McpDraftServer): HTMLElement {
  const transport = server.url ? 'http' : 'stdio';
  const cardEl = card(
    h(
      'div',
      { class: 'card-header' },
      h('strong', { text: server.name || '(unnamed)' }),
      check(server.enabled !== false, v => {
        server.enabled = v;
      }, 'enabled'),
      button('Remove', () => {
        const idx = d.mcp.servers.indexOf(server);
        if (idx >= 0) d.mcp.servers.splice(idx, 1);
        renderApp();
      }, { class: 'btn secondary' }),
    ),
    h(
      'div',
      { class: 'grid2' },
      field('Name', input(server.name, v => {
        server.name = v;
      })),
      field(
        'Transport',
        sel(
          [
            ['stdio', 'stdio (command)'],
            ['http', 'HTTP (url)'],
          ],
          transport,
          v => {
            if (v === 'http') {
              if (!server.url) server.url = 'https://';
            } else {
              delete server.url;
            }
            renderApp();
          },
        ),
      ),
    ),
  );
  if (transport === 'stdio') {
    cardEl.append(
      field('Command', area(server.commandText, v => {
        server.commandText = v;
      }), 'One argument per line, e.g. "npx", "-y", "@modelcontextprotocol/server-filesystem".'),
      field('Environment', area(server.envText, v => {
        server.envText = v;
      }, 2), 'KEY=value, one per line.'),
      field('Timeout (ms)', numInput(server.timeout, v => {
        server.timeout = v;
      })),
      field('Startup timeout (ms)', numInput(server.startupTimeout, v => {
        server.startupTimeout = v;
      })),
      check(server.alwaysLoad === true, v => {
        server.alwaysLoad = v;
      }, 'always load'),
    );
  } else {
    const oauth = server.oauth ?? {};
    cardEl.append(
      field('URL', input(server.url ?? '', v => {
        server.url = v;
      })),
      field('Headers', area(server.headerText, v => {
        server.headerText = v;
      }, 2), 'KEY=value, one per line. Values may expand ${VAR}.'),
      h(
        'div',
        { class: 'grid2' },
        field('OAuth client id', input(oauth.clientId ?? '', v => {
          oauth.clientId = v;
        })),
        field('OAuth client secret', secretInput(oauth.clientSecret ?? '', v => {
          oauth.clientSecret = v;
        }), 'Stored in cleartext in mcp.toml — keep that file out of version control.'),
      ),
      h(
        'div',
        { class: 'grid2' },
        field('Callback port', numInput(oauth.callbackPort, v => {
          oauth.callbackPort = v;
        })),
        field('Callback path', input(oauth.callbackPath ?? '', v => {
          oauth.callbackPath = v;
        })),
      ),
      field('CA file', input(server.caFile ?? '', v => {
        server.caFile = v;
      })),
    );
    server.oauth = oauth;
  }
  return cardEl;
}

function renderProviders(d: Draft): HTMLElement {
  const container = h('div', { class: 'section' }, sectionHeader('Providers', 'Custom model providers defined in providers.toml. Unknown keys are a hard failure for maki — keep fields exact.'));
  for (const provider of d.providers) {
    container.append(providerCard(d, provider));
  }
  container.append(
    h(
      'div',
      { class: 'actions' },
      button('Add provider', () => {
        d.providers.push({ slug: `provider${d.providers.length + 1}`, headerText: '', models: [] });
        renderApp();
      }),
    ),
    renderSaveBar(() => post({ type: 'save', kind: 'providers', payload: collectProviders(d) })),
  );
  return container;
}

function providerCard(d: Draft, provider: ProviderDraft): HTMLElement {
  const cardEl = card(
    h(
      'div',
      { class: 'card-header' },
      h('strong', { text: provider.slug || '(unnamed)' }),
      button('Remove', () => {
        const idx = d.providers.indexOf(provider);
        if (idx >= 0) d.providers.splice(idx, 1);
        renderApp();
      }, { class: 'btn secondary' }),
    ),
    h(
      'div',
      { class: 'grid2' },
      field('Slug', input(provider.slug ?? '', v => {
        provider.slug = v;
      })),
      field('Display name', input(provider.displayName ?? '', v => {
        provider.displayName = v;
      })),
    ),
    h(
      'div',
      { class: 'grid2' },
      field(
        'Protocol',
        sel(
          [
            ['openai', 'openai'],
            ['openai-responses', 'openai-responses'],
            ['anthropic', 'anthropic'],
            ['google', 'google'],
          ],
          provider.protocol ?? 'openai',
          v => {
            provider.protocol = v as ProviderDef['protocol'];
          },
        ),
      ),
      field('Base URL', input(provider.baseUrl ?? '', v => {
        provider.baseUrl = v;
      })),
    ),
    h(
      'div',
      { class: 'grid2' },
      field('API key env var', input(provider.apiKeyEnv ?? '', v => {
        provider.apiKeyEnv = v;
      }), 'Name of the environment variable holding the key.'),
      field('Default model', input(provider.defaultModel ?? '', v => {
        provider.defaultModel = v;
      })),
    ),
    h(
      'div',
      { class: 'grid2' },
      field('top_p', numInput(provider.topP, v => {
        provider.topP = v;
      }, { min: '0', max: '1', step: '0.05' }), 'Must be between 0 and 1.'),
      field('Context window', numInput(provider.contextWindow, v => {
        provider.contextWindow = v;
      })),
    ),
    field('Headers', area(provider.headerText, v => {
      provider.headerText = v;
    }, 2), 'KEY=value, one per line.'),
    h(
      'div',
      { class: 'checks' },
      check(provider.discoverModels === true, v => {
        provider.discoverModels = v;
      }, 'discover models'),
      check(provider.enableFreeModels === true, v => {
        provider.enableFreeModels = v;
      }, 'enable free models'),
      check(provider.supportsDeferredTools === true, v => {
        provider.supportsDeferredTools = v;
      }, 'supports deferred tools'),
    ),
    field('Models', renderModels(provider)),
  );
  return cardEl;
}

function renderModels(provider: ProviderDraft): HTMLElement {
  const list = h('div', { class: 'models' });
  for (const model of provider.models) {
    list.append(
      h(
        'div',
        { class: 'model-row' },
        input(model.id, v => {
          model.id = v;
        }, { placeholder: 'model id', class: 'grow' }),
        sel(
          [
            ['', 'tier: default'],
            ['weak', 'weak'],
            ['medium', 'medium'],
            ['strong', 'strong'],
            ['compaction', 'compaction'],
          ],
          model.tier ?? '',
          v => {
            model.tier = v ? (v as ModelDef['tier']) : undefined;
          },
        ),
        numInput(model.contextWindow, v => {
          model.contextWindow = v;
        }, { placeholder: 'ctx' }),
        numInput(model.maxOutputTokens, v => {
          model.maxOutputTokens = v;
        }, { placeholder: 'max out' }),
        check(model.supportsThinking === true, v => {
          model.supportsThinking = v;
        }, 'thinking'),
        check(model.supportsVision === true, v => {
          model.supportsVision = v;
        }, 'vision'),
        button('✕', () => {
          const idx = provider.models.indexOf(model);
          if (idx >= 0) provider.models.splice(idx, 1);
          renderApp();
        }, { class: 'btn secondary' }),
      ),
    );
  }
  list.append(
    button('Add model', () => {
      provider.models.push({ id: '' });
      renderApp();
    }, { class: 'btn secondary' }),
  );
  return list;
}

function renderPermissions(d: Draft): HTMLElement {
  const container = h(
    'div',
    { class: 'section' },
    sectionHeader('Permissions', 'Defined in permissions.toml. Deny always beats allow and cannot be bypassed, even with YOLO.'),
    field(
      'Default behaviour',
      sel(EFFECT_OPTIONS, d.permissions.defaultText, v => {
        d.permissions.defaultText = v;
      }),
      state!.level === 'project'
        ? 'Note: project permissions cannot set default = "allow"; it is ignored by maki.'
        : undefined,
    ),
    h('h3', { text: 'Tools' }),
  );
  for (const tool of d.permissions.tools) {
    container.append(permToolCard(d, tool));
  }
  const addTool = h('input', { type: 'text', placeholder: 'custom tool name' }) as HTMLInputElement;
  container.append(
    h(
      'div',
      { class: 'actions' },
      sel(
        [
          ['', 'Add tool…'],
          ...COMMON_TOOLS.map(t => [t, t] as [string, string]),
        ],
        '',
        v => {
          if (v) addTool.value = v;
        },
      ),
      addTool,
      button('Add', () => {
        const name = addTool.value.trim();
        if (!name) return;
        d.permissions.tools.push({ name, isNew: true, allowAll: false, allowText: '', denyText: '', defaultText: '' });
        renderApp();
      }),
    ),
    h('h3', { text: 'MCP servers' }),
  );
  for (const server of d.permissions.mcpServers) {
    container.append(permServerCard(d, server));
  }
  const addServer = h('input', { type: 'text', placeholder: 'server name' }) as HTMLInputElement;
  container.append(
    h(
      'div',
      { class: 'actions' },
      addServer,
      button('Add', () => {
        const name = addServer.value.trim();
        if (!name) return;
        d.permissions.mcpServers.push({ name, isNew: true, allowText: '', denyText: '', defaultText: '' });
        renderApp();
      }),
    ),
    h('p', { class: 'hint', text: 'MCP allow/deny lists contain tool names exposed by that server (optionally prefixed with the server name).' }),
    renderSaveBar(() => post({ type: 'save', kind: 'permissions', payload: collectPermissions(d) })),
  );
  return container;
}

function permToolCard(d: Draft, tool: PermToolDraft): HTMLElement {
  return card(
    h(
      'div',
      { class: 'card-header' },
      tool.isNew ? input(tool.name, v => {
        tool.name = v;
      }, { placeholder: 'tool name' }) : h('strong', { text: tool.name }),
      button('Remove', () => {
        const idx = d.permissions.tools.indexOf(tool);
        if (idx >= 0) d.permissions.tools.splice(idx, 1);
        renderApp();
      }, { class: 'btn secondary' }),
    ),
    check(tool.allowAll, v => {
      tool.allowAll = v;
    }, 'allow everything'),
    field(
      'Allow patterns',
      area(tool.allowText, v => {
        tool.allowText = v;
      }, 2),
      tool.allowEmpty && !tool.allowText.trim()
        ? 'Explicit empty list in the file: saves as allow = [] (nothing matches, falls through to default) unless you type patterns.'
        : 'One glob pattern per line, e.g. "git *" or "src/**". Ignored when allow-everything is on.',
    ),
    field('Deny patterns', area(tool.denyText, v => {
      tool.denyText = v;
    }, 2), tool.denyEmpty && !tool.denyText.trim()
      ? 'Explicit empty list in the file: saves as deny = [] unless you type patterns.'
      : 'One pattern per line.'),
    field('Default', sel(EFFECT_OPTIONS, tool.defaultText, v => {
      tool.defaultText = v;
    })),
  );
}

function permServerCard(d: Draft, server: PermServerDraft): HTMLElement {
  return card(
    h(
      'div',
      { class: 'card-header' },
      server.isNew ? input(server.name, v => {
        server.name = v;
      }, { placeholder: 'server name' }) : h('strong', { text: server.name }),
      button('Remove', () => {
        const idx = d.permissions.mcpServers.indexOf(server);
        if (idx >= 0) d.permissions.mcpServers.splice(idx, 1);
        renderApp();
      }, { class: 'btn secondary' }),
    ),
    field('Allow (tool names)', area(server.allowText, v => {
      server.allowText = v;
    }, 2), server.allowEmpty && !server.allowText.trim()
      ? 'Explicit empty list in the file: saves as allow = [] unless you type tool names.'
      : 'One tool name per line.'),
    field('Deny (tool names)', area(server.denyText, v => {
      server.denyText = v;
    }, 2), server.denyEmpty && !server.denyText.trim()
      ? 'Explicit empty list in the file: saves as deny = [] unless you type tool names.'
      : 'One tool name per line.'),
    field('Default', sel(EFFECT_OPTIONS, server.defaultText, v => {
      server.defaultText = v;
    })),
  );
}

function cfgSection<K extends keyof InitLuaConfig>(d: Draft, key: K): Record<string, unknown> {
  const cfg = d.initLua as Record<string, unknown>;
  if (!cfg[key] || typeof cfg[key] !== 'object') cfg[key] = {};
  return cfg[key] as Record<string, unknown>;
}

function renderSettings(d: Draft): HTMLElement {
  const s = state!;
  const cfg = d.initLua;
  const container = h('div', { class: 'section' }, sectionHeader('Settings (init.lua)', 'Structured fields of the single maki.setup() call in init.lua.'));
  if (s.snapshot.initLua.hasExtraCode) {
    container.append(
      h('div', { class: 'error-box', text: 'The existing init.lua contains code outside maki.setup(). Saving rewrites the whole file and drops that code.' }),
    );
  } else if (!s.snapshot.initLua.parsed && s.snapshot.initLua.raw.trim()) {
    container.append(
      h('div', { class: 'error-box', text: 'The existing init.lua could not be parsed. Saving will overwrite it with the fields below.' }),
    );
  }

  container.append(h('h3', { text: 'Global' }));
  container.append(
    h(
      'div',
      { class: 'checks' },
      check(cfg.alwaysYolo === true, v => {
        cfg.alwaysYolo = v;
      }, 'always YOLO'),
      check(cfg.alwaysFast === true, v => {
        cfg.alwaysFast = v;
      }, 'always fast'),
      check(cfg.alwaysWorkflow === true, v => {
        cfg.alwaysWorkflow = v;
      }, 'always workflow'),
    ),
    h(
      'div',
      { class: 'grid2' },
      field('Always thinking', check(d.initLuaUi.alwaysThinkingEnabled, v => {
        d.initLuaUi.alwaysThinkingEnabled = v;
      }, 'enabled')),
      field(
        'Thinking value',
        input(d.initLuaUi.alwaysThinkingText, v => {
          d.initLuaUi.alwaysThinkingText = v;
        }),
        'Token count or mode name; used when "enabled" is off.',
      ),
    ),
    field('Context window', numInput(cfg.contextWindow, v => {
      cfg.contextWindow = v;
    })),
  );

  container.append(h('h3', { text: 'Agent' }));
  const agent = cfgSection(d, 'agent');
  container.append(
    h(
      'div',
      { class: 'grid2' },
      field('Shell', input(typeof agent.shell === 'string' ? agent.shell : '', v => {
        agent.shell = v;
      }), '"auto" or a program path.'),
      field(
        'Thinking display',
        sel(
          [
            ['', 'default'],
            ['summarized', 'summarized'],
            ['updates', 'updates'],
          ],
          typeof agent.thinkingDisplay === 'string' ? agent.thinkingDisplay : '',
          v => {
            agent.thinkingDisplay = v;
          },
        ),
      ),
    ),
    h(
      'div',
      { class: 'grid2' },
      field(
        'Compaction buffer',
        input(d.initLuaUi.compactionBufferText, v => {
          d.initLuaUi.compactionBufferText = v;
        }),
        'A number of tokens or a percentage like "20%".',
      ),
      field('Max continuation turns', numInput(typeof agent.maxContinuationTurns === 'number' ? agent.maxContinuationTurns : undefined, v => {
        agent.maxContinuationTurns = v;
      })),
    ),
    h(
      'div',
      { class: 'checks' },
      check(agent.staleReadCheck === true, v => {
        agent.staleReadCheck = v;
      }, 'stale read check'),
      check(agent.rtk === true, v => {
        agent.rtk = v;
      }, 'rtk'),
    ),
    field('Compaction instructions', area(typeof agent.compactionInstructions === 'string' ? agent.compactionInstructions : '', v => {
      agent.compactionInstructions = v;
    }, 3)),
  );

  container.append(h('h3', { text: 'Provider' }));
  const provider = cfgSection(d, 'provider');
  container.append(
    field('Default model', input(typeof provider.defaultModel === 'string' ? provider.defaultModel : '', v => {
      provider.defaultModel = v;
    })),
    field(
      'Allowed models',
      area(Array.isArray(provider.allowedModels) ? provider.allowedModels.join('\n') : '', v => {
        provider.allowedModels = lines(v);
      }, 3),
      'Glob patterns of provider/model-id, one per line.',
    ),
    field(
      'Excluded models',
      area(Array.isArray(provider.excludedModels) ? provider.excludedModels.join('\n') : '', v => {
        provider.excludedModels = lines(v);
      }, 3),
    ),
    h(
      'div',
      { class: 'grid3' },
      field('Connect timeout (s)', numInput(numOrUndef(provider.connectTimeoutSecs), v => {
        provider.connectTimeoutSecs = v;
      })),
      field('Stream timeout (s)', numInput(numOrUndef(provider.streamTimeoutSecs), v => {
        provider.streamTimeoutSecs = v;
      })),
      field('Max retries', numInput(numOrUndef(provider.maxRetries), v => {
        provider.maxRetries = v;
      })),
    ),
  );

  container.append(h('h3', { text: 'UI' }));
  const ui = cfgSection(d, 'ui');
  container.append(
    h(
      'div',
      { class: 'grid2' },
      field('Theme', input(typeof ui.theme === 'string' ? ui.theme : '', v => {
        ui.theme = v;
      })),
      field('Notifications', input(typeof ui.notifications === 'string' ? ui.notifications : '', v => {
        ui.notifications = v;
      })),
    ),
    h(
      'div',
      { class: 'grid3' },
      field('Mouse scroll lines', numInput(numOrUndef(ui.mouseScrollLines), v => {
        ui.mouseScrollLines = v;
      })),
      field('Thinking lines', numInput(numOrUndef(ui.thinkingLines), v => {
        ui.thinkingLines = v;
      })),
      field('Max input lines', numInput(numOrUndef(ui.maxInputLines), v => {
        ui.maxInputLines = v;
      })),
    ),
    h(
      'div',
      { class: 'checks' },
      check(ui.splashAnimation === true, v => {
        ui.splashAnimation = v;
      }, 'splash animation'),
      check(ui.scrollbar === true, v => {
        ui.scrollbar = v;
      }, 'scrollbar'),
      check(ui.inlineImages === true, v => {
        ui.inlineImages = v;
      }, 'inline images'),
      check(ui.programStatus === true, v => {
        ui.programStatus = v;
      }, 'program status'),
    ),
  );

  container.append(h('h3', { text: 'Storage' }));
  const storage = cfgSection(d, 'storage');
  container.append(
    h(
      'div',
      { class: 'grid3' },
      field('Max log size (MB)', numInput(numOrUndef(storage.maxLogBytesMb), v => {
        storage.maxLogBytesMb = v;
      })),
      field('Max log files', numInput(numOrUndef(storage.maxLogFiles), v => {
        storage.maxLogFiles = v;
      })),
      field('Input history size', numInput(numOrUndef(storage.inputHistorySize), v => {
        storage.inputHistorySize = v;
      })),
    ),
  );

  container.append(h('h3', { text: 'Network' }));
  const net = cfgSection(d, 'net');
  container.append(
    field(
      'Allowed private hosts',
      area(Array.isArray(net.allowedPrivateHosts) ? net.allowedPrivateHosts.join('\n') : '', v => {
        net.allowedPrivateHosts = lines(v);
      }, 2),
      'Hosts allowed despite being on private networks, one per line.',
    ),
  );

  container.append(h('h3', { text: 'Telemetry' }));
  const telemetry = cfgSection(d, 'telemetry');
  container.append(
    check(telemetry.enabled === true, v => {
      telemetry.enabled = v;
    }, 'enabled'),
    h(
      'div',
      { class: 'grid2' },
      field('Endpoint', input(typeof telemetry.endpoint === 'string' ? telemetry.endpoint : '', v => {
        telemetry.endpoint = v;
      })),
      field('Protocol', input(typeof telemetry.protocol === 'string' ? telemetry.protocol : '', v => {
        telemetry.protocol = v;
      })),
    ),
    field('Timeout (ms)', numInput(numOrUndef(telemetry.timeoutMs), v => {
      telemetry.timeoutMs = v;
    })),
  );

  container.append(h('h3', { text: 'Plugins' }));
  const plugins = cfgSection(d, 'plugins');
  const pluginNames = Array.from(new Set([...s.knownPlugins, ...Object.keys(plugins)])).sort();
  container.append(
    h(
      'div',
      { class: 'checks plugin-grid' },
      ...pluginNames.map(name => {
        const entry = (plugins[name] ?? {}) as Record<string, unknown>;
        return check(entry.enabled === true, v => {
          plugins[name] = { ...entry, enabled: v };
        }, name);
      }),
    ),
    h('p', { class: 'hint', text: 'Disabling a plugin here removes it from the agent entirely (this is how to block tools like read or memory, which have no permission scopes).' }),
  );

  if (s.level === 'user') {
    container.append(h('h3', { text: 'Trust (global)' }));
    const trust = cfgSection(d, 'trust');
    container.append(
      field(
        'Trusted paths',
        area(Array.isArray(trust.paths) ? trust.paths.join('\n') : '', v => {
          trust.paths = lines(v);
        }, 2),
        'One folder path per line.',
      ),
      check(trust.prompt === true, v => {
        trust.prompt = v;
      }, 'prompt for untrusted folders'),
    );

    container.append(h('h3', { text: 'Instructions (global)' }));
    const instructions = cfgSection(d, 'instructions');
    container.append(
      field(
        'Instruction files',
        area(Array.isArray(instructions.files) ? instructions.files.join('\n') : '', v => {
          instructions.files = lines(v);
        }, 2),
        'Additional instruction file paths, one per line.',
      ),
    );
  }

  container.append(renderSaveBar(() => post({ type: 'save', kind: 'initlua', payload: collectInitLua(d) })));
  return container;
}

function numOrUndef(value: unknown): number | undefined {
  return typeof value === 'number' ? value : undefined;
}

function renderCommands(d: Draft): HTMLElement {
  const container = h('div', { class: 'section' }, sectionHeader('Commands', 'Markdown files in the commands/ folder. Frontmatter name/description/argument-hint; $ARGUMENTS expands prompt args.'));
  for (const command of d.commands) {
    container.append(
      card(
        h(
          'div',
          { class: 'card-header' },
          command.isNew ? input(command.name, v => {
            command.name = v;
          }, { placeholder: 'command-name' }) : h('strong', { text: `/${command.name}` }),
          button('Remove', () => {
            const idx = d.commands.indexOf(command);
            if (idx >= 0) {
              d.commands.splice(idx, 1);
              if (!command.isNew) d.deletedCommands.push(command.name);
            }
            renderApp();
          }, { class: 'btn secondary' }),
        ),
        h(
          'div',
          { class: 'grid2' },
          field('Description', input(command.description, v => {
            command.description = v;
          })),
          field('Argument hint', input(command.argumentHint, v => {
            command.argumentHint = v;
          })),
        ),
        field('Body', area(command.body, v => {
          command.body = v;
        }, 10), 'Use $ARGUMENTS to insert the prompt arguments.'),
      ),
    );
  }
  container.append(
    h(
      'div',
      { class: 'actions' },
      button('Add command', () => {
        d.commands.push({ name: '', isNew: true, description: '', argumentHint: '', body: '' });
        renderApp();
      }),
    ),
    renderSaveBar(() => post({ type: 'save', kind: 'commands', payload: collectCommands(d) })),
  );
  return container;
}

function renderStatus(): void {
  const msg = status?.message ?? '';
  const cls = status ? (status.ok ? 'ok' : 'error') : '';
  const el = document.getElementById('section-status');
  if (el) {
    el.textContent = msg;
    el.className = cls;
  }
  const importEl = document.getElementById('import-status');
  if (importEl) {
    importEl.textContent = msg;
    importEl.className = `import-status grow${cls ? ` ${cls}` : ''}`;
  }
}

function renderImportModal(): HTMLElement {
  const rows = importRows ?? [];
  const userBoxes: HTMLInputElement[] = [];
  const projectBoxes: HTMLInputElement[] = [];

  const refreshStatus = (row: ImportRow, userBadge: HTMLElement, projectBadge: HTMLElement): void => {
    const pairs: Array<[ImportStatus, HTMLElement]> = [
      [importStatusOf(row, 'user'), userBadge],
      [importStatusOf(row, 'project'), projectBadge],
    ];
    for (const [st, badge] of pairs) {
      badge.textContent = st === 'imported' ? 'already imported' : st === 'name-taken' ? 'name exists' : 'new';
      badge.className = `import-status-badge ${st}`;
    }
  };

  const importBtn = button('Import', () => {
    const selections = rows
      .filter(r => r.toUser || r.toProject)
      .map(r => ({ id: r.id, name: r.name, toUser: r.toUser, toProject: r.toProject && importHasWorkspace }));
    if (!selections.length) {
      status = { kind: '', message: 'Nothing selected.', ok: false };
      renderStatus();
      return;
    }
    post({ type: 'importMcp', selections });
  }, { class: 'btn' }) as HTMLButtonElement;

  const userHeaderBox = checkboxInput(false, v => {
    for (let i = 0; i < rows.length; i++) {
      rows[i].toUser = v;
      userBoxes[i].checked = v;
    }
    updateCount();
  });
  const projectHeaderBox = checkboxInput(false, v => {
    for (let i = 0; i < rows.length; i++) {
      rows[i].toProject = v && importHasWorkspace;
      projectBoxes[i].checked = v && importHasWorkspace;
    }
    updateCount();
  });
  if (!importHasWorkspace) projectHeaderBox.disabled = true;

  const updateCount = (): void => {
    const n = rows.filter(r => r.toUser || r.toProject).length;
    importBtn.textContent = n ? `Import (${n})` : 'Import';
    // Block Import upfront when a selected row has an invalid name, instead of only reporting
    // the skip after the fact.
    const invalidSelected = rows.some(r => {
      const trimmed = r.name.trim();
      return (r.toUser || r.toProject) && trimmed !== '' && !SERVER_NAME_RE.test(trimmed);
    });
    importBtn.disabled = invalidSelected;
    importBtn.title = invalidSelected ? 'Fix the invalid server name(s) first.' : '';
    userHeaderBox.checked = rows.length > 0 && rows.every(r => r.toUser);
    projectHeaderBox.checked = importHasWorkspace && rows.length > 0 && rows.every(r => r.toProject);
  };

  const dialog = h('div', { class: 'import-dialog' });
  dialog.append(
    h(
      'div',
      {},
      h('h2', { text: 'Import MCP servers' }),
      h('p', {
        class: 'hint',
        text: 'Discovered from Claude, Cursor, Codex, Antigravity and .agents configs. Tick where each server should land (or use the User/Project headers to select a whole column); the status shows whether an equivalent server already exists there.',
      }),
      h('p', {
        class: 'hint',
        text: 'Headers, env values, and OAuth secrets are copied verbatim into the destination mcp.toml. Project-level .maki/ is not gitignored by default — do not commit it if the imported config contains secrets.',
      }),
    ),
  );
  if (importNotes.length) {
    dialog.append(h('div', { class: 'import-notes' }, ...importNotes.map(n => h('div', { class: 'hint', text: n }))));
  }

  dialog.append(
    h(
      'div',
      { class: 'import-row import-col-head' },
      h('div', {}, h('strong', { text: 'Server' })),
      h('div', {}, h('strong', { text: 'Source' })),
      h('div', { class: 'import-target' }, userHeaderBox, h('strong', { text: 'User' })),
      h('div', { class: 'import-target' }, projectHeaderBox, h('strong', { text: 'Project' })),
    ),
  );

  if (!rows.length) {
    dialog.append(h('p', { class: 'hint', text: 'No importable MCP servers were found in any known source.' }));
  }

  for (const row of rows) {
    const userBadge = h('span', {});
    const projectBadge = h('span', {});
    refreshStatus(row, userBadge, projectBadge);

    const nameError = h('div', { class: 'import-name-error' });
    const refreshNameError = (): void => {
      const trimmed = row.name.trim();
      const invalid = trimmed !== '' && !SERVER_NAME_RE.test(trimmed);
      nameError.textContent = invalid ? 'Must be 1-64 chars: letters, digits, or dashes.' : '';
      nameError.style.display = invalid ? '' : 'none';
    };
    const nameInput = input(row.name, v => {
      row.name = v;
      refreshStatus(row, userBadge, projectBadge);
      refreshNameError();
    }, { class: 'import-name-input' });
    refreshNameError();

    const userBox = checkboxInput(row.toUser, v => {
      row.toUser = v;
      updateCount();
    });
    const projectBox = checkboxInput(row.toProject, v => {
      row.toProject = v;
      updateCount();
    });
    if (!importHasWorkspace) projectBox.disabled = true;
    userBoxes.push(userBox);
    projectBoxes.push(projectBox);

    dialog.append(
      h(
        'div',
        { class: 'import-row' },
        h('div', {}, nameInput, nameError),
        h(
          'div',
          { class: 'import-src' },
          h('div', { class: 'import-badges' }, ...row.sources.map(src => h('span', { class: 'import-badge', text: src }))),
          h('span', { class: 'import-preview', text: row.preview, title: row.preview }),
        ),
        h('div', { class: 'import-target' }, userBox, userBadge),
        h('div', { class: 'import-target' }, projectBox, projectBadge),
      ),
    );
  }

  const selectAllNew = (): void => {
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const su = importStatusOf(row, 'user') === 'new';
      const sp = importStatusOf(row, 'project') === 'new' && importHasWorkspace;
      row.toUser = su;
      row.toProject = sp;
      userBoxes[i].checked = su;
      projectBoxes[i].checked = sp;
    }
    updateCount();
  };
  const clearAll = (): void => {
    for (let i = 0; i < rows.length; i++) {
      rows[i].toUser = false;
      rows[i].toProject = false;
      userBoxes[i].checked = false;
      projectBoxes[i].checked = false;
    }
    updateCount();
  };

  dialog.append(
    h(
      'div',
      { class: 'import-footer' },
      h('div', { id: 'import-status', class: 'import-status grow' }, status?.message ?? ''),
      button('Select all new', selectAllNew, { class: 'btn secondary' }),
      button('Clear', clearAll, { class: 'btn secondary' }),
      button('Cancel', () => {
        importRows = null;
        renderApp();
      }, { class: 'btn secondary' }),
      importBtn,
    ),
  );
  updateCount();

  return h('div', { class: 'import-overlay' }, dialog);
}

window.addEventListener('message', (event: MessageEvent) => {
  const message = event.data as { type: string; [key: string]: unknown };
  if (message.type === 'state') {
    const next = message.state as SettingsState;
    const levelChanged = !state || state.level !== next.level;
    state = next;
    if (levelChanged || !draft) {
      draft = initDraft(next.snapshot);
      status = null;
      pendingResync = null;
    } else if (pendingResync) {
      resyncSection(draft, next.snapshot, pendingResync);
      pendingResync = null;
    }
    renderApp();
  } else if (message.type === 'saved') {
    const kind = String(message.kind);
    status = { kind, message: String(message.message ?? 'Saved'), ok: true };
    // The provider posts the fresh state right after saving; resync that section when it lands.
    if (['mcp', 'providers', 'permissions', 'initlua', 'commands'].includes(kind)) pendingResync = kind;
    renderStatus();
  } else if (message.type === 'error') {
    status = { kind: '', message: String(message.message), ok: false };
    renderStatus();
  } else if (message.type === 'mcpImports') {
    importHasWorkspace = Boolean(message.hasWorkspace);
    importNotes = Array.isArray(message.notes) ? (message.notes as string[]) : [];
    const existing = message.existing as { user: ImportExisting[]; project: ImportExisting[] } | undefined;
    importExisting = existing ?? { user: [], project: [] };
    const servers = Array.isArray(message.servers)
      ? (message.servers as Array<{ id: string; name: string; sources: string[]; preview: string; key: string }>)
      : [];
    importRows = servers.map(s => ({
      id: s.id,
      name: s.name,
      sources: s.sources,
      preview: s.preview,
      key: s.key,
      toUser: false,
      toProject: false,
    }));
    renderApp();
  } else if (message.type === 'mcpImported') {
    importRows = null;
    // Imports were written straight to mcp.toml. Fold the servers that landed at the level
    // currently being viewed into the draft so they show in the list — and so a later Save
    // cannot overwrite the import with a stale draft.
    if (draft && state) {
      const addedServers = Array.isArray(message.addedServers)
        ? (message.addedServers as Array<{ name: string; level: 'user' | 'project'; config: McpServerConfig }>)
        : [];
      const known = new Set(draft.mcp.servers.map(s => s.name));
      for (const entry of addedServers) {
        if (entry.level !== state.level || known.has(entry.name)) continue;
        known.add(entry.name);
        draft.mcp.servers.push({
          ...clone(entry.config),
          commandText: (entry.config.command ?? []).join('\n'),
          envText: pairsToText(entry.config.environment),
          headerText: pairsToText(entry.config.headers),
        });
      }
    }
    const added = Array.isArray(message.added) ? (message.added as string[]) : [];
    const skipped = Array.isArray(message.skipped) ? (message.skipped as string[]) : [];
    const notes = Array.isArray(message.notes) ? (message.notes as string[]) : [];
    const parts: string[] = [];
    if (added.length) parts.push(`Imported ${added.length === 1 ? 'server' : `${added.length} servers`}: ${added.join(', ')}.`);
    if (skipped.length) parts.push(`Skipped: ${skipped.join(', ')}.`);
    if (!parts.length) parts.push('Nothing imported.');
    if (notes.length) parts.push(...notes);
    status = { kind: '', message: parts.join(' '), ok: added.length > 0 };
    renderApp();
  }
});

renderApp();