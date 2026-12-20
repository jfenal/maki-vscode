import { spawn, type ChildProcess } from 'child_process';
import type { JsonValue } from './protocol';

export interface SpawnOptions {
  cwd: string;
  binary?: string;
  args?: string[];
  env?: Record<string, string>;
}

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}

// A line longer than this can never be valid JSON-RPC; the buffer is dropped
// wholesale so a misbehaving child can't grow memory without bound.
const MAX_BUFFER = 10 * 1024 * 1024;

export class AcpClient {
  private proc: ChildProcess;
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private buffer = '';
  private dead = false;

  onNotification: ((method: string, params: unknown) => void) | null = null;
  onRequest: ((method: string, params: unknown) => Promise<unknown>) | null = null;
  onExit: ((code: number | null, signal: string | null) => void) | null = null;
  spawnError: Error | null = null;
  stderrTail = '';

  private constructor(proc: ChildProcess) {
    this.proc = proc;
    // Decode incrementally so multi-byte UTF-8 split across chunks isn't mangled.
    proc.stdout?.setEncoding('utf8');
    proc.stderr?.setEncoding('utf8');
    proc.stdout?.on('data', chunk => this.onData(chunk));
    proc.stderr?.on('data', chunk => {
      this.stderrTail = (this.stderrTail + chunk).slice(-4000);
    });
    // Swallow EPIPE and similar stdin errors (child died mid-write); an
    // unhandled stream 'error' would crash the extension host.
    proc.stdin?.on('error', () => {});
    proc.on('error', err => {
      this.spawnError = err;
      this.finish(null, null);
    });
    proc.on('exit', (code, signal) => this.finish(code, signal));
  }

  static spawn(opts: SpawnOptions): AcpClient {
    const proc = spawn(opts.binary ?? 'maki', opts.args ?? ['acp'], {
      cwd: opts.cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, ...opts.env },
    });
    return new AcpClient(proc);
  }

  private finish(code: number | null, signal: string | null): void {
    if (this.dead) return;
    this.dead = true;
    const reason = new Error(
      this.spawnError ? this.spawnError.message : `maki exited (code ${code ?? 'null'}, signal ${signal ?? 'none'})`,
    );
    for (const entry of this.pending.values()) entry.reject(reason);
    this.pending.clear();
    this.onExit?.(code, signal);
  }

  private onData(text: string): void {
    this.buffer += text;
    if (this.buffer.length > MAX_BUFFER) this.buffer = '';
    let index = this.buffer.indexOf('\n');
    while (index >= 0) {
      const line = this.buffer.slice(0, index).trim();
      this.buffer = this.buffer.slice(index + 1);
      if (line) this.handleLine(line);
      index = this.buffer.indexOf('\n');
    }
  }

  private handleLine(line: string): void {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return;
    }
    const method = typeof msg.method === 'string' ? msg.method : undefined;
    const id = typeof msg.id === 'number' ? msg.id : undefined;
    if (method !== undefined && id !== undefined) {
      this.onRequest?.(method, msg.params).then(
        result => this.write({ jsonrpc: '2.0', id, result }),
        err =>
          this.write({
            jsonrpc: '2.0',
            id,
            error: { code: -32603, message: err instanceof Error ? err.message : String(err) },
          }),
      );
    } else if (method !== undefined) {
      this.onNotification?.(method, msg.params);
    } else if (id !== undefined) {
      const entry = this.pending.get(id);
      if (!entry) return;
      this.pending.delete(id);
      const err = msg.error as { message?: string } | undefined;
      if (err) entry.reject(new Error(err.message ?? 'request failed'));
      else entry.resolve(msg.result);
    }
  }

  private write(obj: unknown): void {
    if (this.dead || !this.proc.stdin?.writable) return;
    this.proc.stdin.write(JSON.stringify(obj) + '\n');
  }

  request<T>(method: string, params?: JsonValue): Promise<T> {
    if (this.dead) {
      return Promise.reject(new Error(this.spawnError?.message ?? 'maki process is not running'));
    }
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject });
      this.write({ jsonrpc: '2.0', id, method, params });
    });
  }

  notify(method: string, params?: JsonValue): void {
    this.write({ jsonrpc: '2.0', method, params });
  }

  kill(): void {
    if (!this.dead) this.proc.kill();
  }

  get exited(): boolean {
    return this.dead;
  }
}