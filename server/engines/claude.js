// Motor Claude: usa Claude Code (claude -p) con la cuenta que tenga iniciada este ordenador.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnCli, killTree, onLines, version } from './proc.js';

export const id = 'claude';
export const label = 'Claude (Claude Code)';
export const models = [
  { id: 'haiku', label: 'Haiku', tier: 'low' },
  { id: 'sonnet', label: 'Sonnet', tier: 'normal' },
  { id: 'opus', label: 'Opus', tier: 'critical' },
];

// Estado del límite del plan (lo informa Claude Code en cada ejecución).
export const limits = { utilization: null, resetsAt: null, status: 'unknown', updated: null, five: null, week: null };

export async function detect() {
  const v = await version('claude');
  return { available: !!v, version: v, billing: 'subscription',
    note: v ? 'Usa la cuenta de Claude iniciada en este ordenador' : 'No instalado. Instálalo desde claude.com/claude-code e inicia sesión' };
}

function tmpFile(name, content) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eliot-'));
  const f = path.join(dir, name);
  fs.writeFileSync(f, content);
  return { f, dir };
}

/**
 * Ejecuta una tarea.
 * opts: { prompt, system, model, cwd, tools:[], allow:[], deny:[], resume, signal, onEvent, timeoutMs }
 */
export function run(opts) {
  return new Promise((resolve) => {
    const sys = tmpFile('system.md', opts.system || '');
    const settings = tmpFile('settings.json', JSON.stringify({
      permissions: { allow: opts.allow || [], deny: opts.deny || [] },
    }));
    const mcp = tmpFile('mcp.json', '{"mcpServers":{}}');
    const tools = (opts.tools || []).join(',');
    const args = [
      '-p', '--output-format', 'stream-json', '--verbose',
      '--model', opts.model || 'sonnet',
      '--permission-mode', 'dontAsk',
      '--strict-mcp-config', '--mcp-config', mcp.f,
      '--setting-sources', 'project',
      '--settings', settings.f,
      '--append-system-prompt-file', sys.f,
      '--tools', tools,
    ];
    for (const d of opts.addDirs || []) if (d && fs.existsSync(d)) args.push('--add-dir', d);
    if (opts.resume) args.push('--resume', opts.resume);

    const cwd = opts.cwd && fs.existsSync(opts.cwd) ? opts.cwd : os.homedir();
    let child;
    try {
      child = spawnCli('claude', args, { cwd, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, CLAUDE_CODE_ENTRYPOINT: 'eliot' } });
    } catch (e) {
      return resolve({ ok: false, error: 'No se pudo lanzar Claude Code: ' + e.message });
    }

    const res = { ok: false, text: '', cost_usd: 0, tokens_in: 0, tokens_out: 0, session_id: null, error: null, billing: 'subscription' };
    let lastText = '';
    let stderr = '';
    let done = false;

    const finish = (extra = {}) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      fs.rmSync(sys.dir, { recursive: true, force: true });
      fs.rmSync(settings.dir, { recursive: true, force: true });
      fs.rmSync(mcp.dir, { recursive: true, force: true });
      Object.assign(res, extra);
      if (!res.text) res.text = lastText;
      resolve(res);
    };

    const timer = setTimeout(() => { killTree(child); finish({ ok: false, error: 'Tiempo máximo superado' }); }, opts.timeoutMs || 20 * 60 * 1000);
    opts.signal?.addEventListener('abort', () => { killTree(child); finish({ ok: false, error: 'Detenido por el propietario', aborted: true }); });

    onLines(child.stdout, line => {
      let ev; try { ev = JSON.parse(line); } catch { return; }
      if (ev.type === 'system' && ev.subtype === 'init') res.session_id = ev.session_id;
      else if (ev.type === 'assistant' && ev.message?.content) {
        for (const c of ev.message.content) {
          if (c.type === 'text' && c.text) { lastText = c.text; opts.onEvent?.({ kind: 'text', text: c.text }); }
          if (c.type === 'tool_use') opts.onEvent?.({ kind: 'tool', name: c.name, detail: summarize(c.input), path: c.input?.file_path || c.input?.notebook_path || null });
          if (c.type === 'thinking') opts.onEvent?.({ kind: 'thinking' });
        }
      } else if (ev.type === 'rate_limit_event' && ev.rate_limit_info) {
        const info = ev.rate_limit_info, win = info.unifiedWindows || {};
        const pickW = w => w ? { utilization: w.utilization ?? null, resetsAt: w.resetsAt ?? null, status: w.status || null } : null;
        limits.five = pickW(win.five_hour) || limits.five;
        limits.week = pickW(win.seven_day) || limits.week;
        const w = win.five_hour || info;
        limits.utilization = w.utilization ?? limits.utilization;
        limits.resetsAt = w.resetsAt ?? info.resetsAt ?? limits.resetsAt;
        limits.status = info.status;
        limits.updated = Date.now();
      } else if (ev.type === 'result' || ev.total_cost_usd !== undefined) {
        res.ok = !ev.is_error && ev.subtype !== 'error_during_execution';
        res.text = ev.result || lastText;
        res.cost_usd = ev.total_cost_usd || 0;
        const u = ev.usage || {};
        res.tokens_in = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
        res.tokens_out = u.output_tokens || 0;
        res.session_id = ev.session_id || res.session_id;
        if (!res.ok) res.error = ev.result || ev.subtype || 'Error de Claude';
      }
    });
    child.stderr.on('data', d => { stderr += d; });
    child.on('error', e => finish({ ok: false, error: 'Claude Code no disponible: ' + e.message }));
    child.on('close', code => {
      if (!res.ok && !res.error) res.error = (stderr.trim() || `Claude terminó con código ${code}`).slice(0, 1500);
      if (/rate limit|usage limit|limit reached/i.test(res.error || '')) { limits.status = 'rejected'; res.rateLimited = true; }
      finish();
    });
    child.stdin.end(opts.prompt);
  });
}

function summarize(input = {}) {
  const v = input.file_path || input.path || input.command || input.pattern || input.query || input.url || input.description || '';
  return String(v).slice(0, 120);
}
