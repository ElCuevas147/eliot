// Motor Codex: usa el CLI de OpenAI con la cuenta de ChatGPT iniciada en este ordenador.
// NOTA: escrito según la salida JSONL documentada de `codex exec --json`; pendiente de probar
// en un equipo que tenga Codex instalado.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnCli, killTree, onLines, version } from './proc.js';

export const id = 'codex';
export const label = 'ChatGPT (Codex)';
export const models = [
  { id: '', label: 'Modelo por defecto de tu cuenta', tier: 'normal' },
];
export const limits = { status: 'unknown', five: null, week: null };
// Nivel de la tarea → esfuerzo de razonamiento de ChatGPT (menos esfuerzo = menos gasto del plan)
const EFFORT = { low: 'low', normal: 'medium', critical: 'high' };

export async function detect() {
  const v = await version('codex');
  return { available: !!v, version: v, billing: 'subscription',
    note: v ? 'Usa la cuenta de ChatGPT iniciada con `codex login`' : 'No instalado. npm i -g @openai/codex y luego `codex login` con tu cuenta de ChatGPT' };
}

export function run(opts) {
  return new Promise(resolve => {
    const args = ['exec', '--json', '--skip-git-repo-check', '--sandbox', 'workspace-write'];
    if (opts.model) args.push('--model', opts.model);
    args.push('-c', `model_reasoning_effort=${EFFORT[opts.tier] || 'medium'}`);
    args.push('-');
    const cwd = opts.cwd && fs.existsSync(opts.cwd) ? opts.cwd : os.homedir();
    let child;
    try { child = spawnCli('codex', args, { cwd, stdio: ['pipe', 'pipe', 'pipe'] }); }
    catch (e) { return resolve({ ok: false, error: 'No se pudo lanzar Codex: ' + e.message }); }

    const res = { ok: false, text: '', cost_usd: 0, tokens_in: 0, tokens_out: 0, error: null, billing: 'subscription' };
    let stderr = '', done = false;
    const finish = (extra = {}) => { if (done) return; done = true; clearTimeout(timer); Object.assign(res, extra); resolve(res); };
    const timer = setTimeout(() => { killTree(child); finish({ ok: false, error: 'Tiempo máximo superado' }); }, opts.timeoutMs || 20 * 60 * 1000);
    opts.signal?.addEventListener('abort', () => { killTree(child); finish({ ok: false, error: 'Detenido por el propietario', aborted: true }); });

    onLines(child.stdout, line => {
      let ev; try { ev = JSON.parse(line); } catch { return; }
      const item = ev.item || {};
      if (ev.type === 'item.completed' && item.type === 'agent_message') { res.text = item.text || res.text; opts.onEvent?.({ kind: 'text', text: item.text }); }
      if (ev.type === 'item.started' && item.type === 'command_execution') opts.onEvent?.({ kind: 'tool', name: 'Comando', detail: String(item.command || '').slice(0, 120) });
      if (ev.type === 'item.started' && item.type === 'file_change') opts.onEvent?.({ kind: 'tool', name: 'Edición', detail: '' });
      if (ev.type === 'item.completed' && item.type === 'file_change') for (const c of item.changes || []) if (c?.path) opts.onEvent?.({ kind: 'tool', name: 'Write', detail: c.path, path: path.isAbsolute(c.path) ? c.path : path.join(cwd, c.path) });
      // Límites del plan de ChatGPT, si Codex los informa (según la versión)
      const rl = ev.rate_limits || ev.rateLimits || ev.msg?.rate_limits || ev.info?.rate_limits;
      if (rl) {
        const w = x => x ? { utilization: (x.used_percent ?? x.usedPercent ?? 0) / 100, resetsAt: x.resets_at ?? (x.resets_in_seconds != null ? Math.round(Date.now() / 1000 + x.resets_in_seconds) : null) } : null;
        limits.five = w(rl.primary) || limits.five; limits.week = w(rl.secondary) || limits.week; limits.updated = Date.now();
      }
      if (ev.type === 'turn.completed') {
        res.ok = true;
        res.tokens_in = ev.usage?.input_tokens || 0;
        res.tokens_out = ev.usage?.output_tokens || 0;
      }
      if (ev.type === 'turn.failed' || ev.type === 'error') res.error = ev.error?.message || ev.message || 'Error de Codex';
    });
    child.stderr.on('data', d => stderr += d);
    child.on('error', e => finish({ ok: false, error: 'Codex no disponible: ' + e.message }));
    child.on('close', code => {
      if (code !== 0 && !res.error) res.error = (stderr.trim() || `Codex terminó con código ${code}`).slice(0, 1500);
      if (res.error) res.ok = false;
      if (/rate limit|usage limit/i.test(res.error || '')) { limits.status = 'rejected'; res.rateLimited = true; }
      finish();
    });
    child.stdin.end((opts.system ? opts.system + '\n\n---\n\n' : '') + opts.prompt);
  });
}
