// Servidor de ELIOT. Solo escucha en este ordenador (127.0.0.1).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { exec, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { db, DATA_DIR, DB_PATH, all, get, run, insert, update, getSetting, setSetting, parseJSON } from './db.js';
import { addClient, changed, log } from './bus.js';
import { detectAll, status as engineStatus, engines, DEFAULT_ROUTING } from './engines/index.js';
import { seedOffice, applyJefeTemplate, ensureTeams, GLOBAL_INSTRUCTIONS, TOOLS, INTEGRATIONS, parseBlueprint, officeFromBlueprint, ALEX_INSTRUCTIONS } from './seed.js';
import * as work from './work.js';
import { reportHTML, humanHTML, makePDF } from './pdf.js';

const PORT = Number(process.env.ELIOT_PORT || 4700);
const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.csv': 'text/plain; charset=utf-8', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.htm': 'text/html; charset=utf-8', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };

// ---------- copias de seguridad ----------
export function backup(label = 'auto') {
  const dir = path.join(DATA_DIR, 'copias');
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, `eliot-${new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16)}-${label}.db`);
  if (fs.existsSync(f)) fs.unlinkSync(f);
  db.exec(`VACUUM INTO '${f.replace(/'/g, "''")}'`);
  const files = fs.readdirSync(dir).filter(x => x.endsWith('-auto.db')).sort();
  while (files.length > 14) fs.unlinkSync(path.join(dir, files.shift()));
  return f;
}

// ---------- estado completo para la oficina ----------
function usageSummary(officeId) {
  const q = (where) => all(`SELECT engine, model, billing, COUNT(*) calls, SUM(cost_usd) cost, SUM(tokens_in) tin, SUM(tokens_out) tout FROM usage WHERE office_id=? ${where} GROUP BY engine, model, billing`, officeId);
  return {
    today: q("AND date(created_at)=date('now')"),
    month: q("AND strftime('%Y-%m',created_at)=strftime('%Y-%m','now')"),
    byEmployee: all(`SELECT e.name, u.employee_id, SUM(u.cost_usd) cost, COUNT(*) calls FROM usage u LEFT JOIN employees e ON e.id=u.employee_id WHERE u.office_id=? AND strftime('%Y-%m',u.created_at)=strftime('%Y-%m','now') GROUP BY u.employee_id ORDER BY cost DESC`, officeId),
    byProject: all(`SELECT p.name, u.project_id, SUM(u.cost_usd) cost, COUNT(*) calls FROM usage u LEFT JOIN projects p ON p.id=u.project_id WHERE u.office_id=? AND strftime('%Y-%m',u.created_at)=strftime('%Y-%m','now') GROUP BY u.project_id ORDER BY cost DESC`, officeId),
    byGoal: all(`SELECT g.id, g.text, COALESCE(SUM(u.cost_usd),0) cost, COUNT(u.id) calls FROM goals g JOIN usage u ON u.goal_id=g.id OR u.task_id IN (SELECT id FROM tasks WHERE goal_id=g.id) WHERE g.office_id=? AND g.created_at >= date('now','-7 day') GROUP BY g.id ORDER BY cost DESC LIMIT 6`, officeId),
    byTask: all(`SELECT t.id, t.title, t.cost_usd cost, t.engine, t.model, e.name emp FROM tasks t LEFT JOIN employees e ON e.id=t.employee_id WHERE t.office_id=? AND t.cost_usd>0 ORDER BY t.id DESC LIMIT 30`, officeId),
    days: all(`SELECT date(created_at) d, SUM(cost_usd) cost, COUNT(*) calls FROM usage WHERE office_id=? AND created_at >= date('now','-30 day') GROUP BY d ORDER BY d`, officeId),
    byPurpose: all(`SELECT COALESCE(purpose,'trabajo') purpose, COUNT(*) calls, SUM(cost_usd) cost, SUM(tokens_in+tokens_out) tokens FROM usage WHERE office_id=? AND date(created_at)>=date('now','-6 day') GROUP BY 1 ORDER BY cost DESC`, officeId),
    byModelToday: all(`SELECT engine, model, COUNT(*) calls, SUM(cost_usd) cost, SUM(tokens_in+tokens_out) tokens FROM usage WHERE office_id=? AND date(created_at)=date('now') GROUP BY engine, model ORDER BY cost DESC`, officeId),
    allOfficesToday: get(`SELECT COUNT(*) calls, COALESCE(SUM(cost_usd),0) cost FROM usage WHERE date(created_at)=date('now')`),
  };
}

function snapshot(officeId) {
  const office = get('SELECT * FROM offices WHERE id=?', officeId);
  if (!office) return null;
  return {
    office,
    settings: Object.fromEntries(all("SELECT key, value FROM settings WHERE office_id=? AND key NOT LIKE 'budget_warned_%'", officeId).map(r => [r.key, parseJSON(r.value, r.value)])),
    departments: all('SELECT * FROM departments WHERE office_id=? ORDER BY sort, id', officeId),
    employees: all('SELECT * FROM employees WHERE office_id=? ORDER BY is_director DESC, department_id, id', officeId)
      .map(e => ({ ...e, tools: parseJSON(e.tools, []), approval_tools: parseJSON(e.approval_tools, []) })),
    projects: all('SELECT * FROM projects WHERE office_id=? ORDER BY id', officeId),
    goals: all(`SELECT g.*, (SELECT text FROM messages m WHERE m.goal_id=g.id AND m.role='employee' ORDER BY m.id DESC LIMIT 1) AS last_reply FROM goals g WHERE office_id=? ORDER BY id DESC LIMIT 40`, officeId)
      .map(g => ({ ...g, doc: undefined, memory: undefined,
        spend: get(`SELECT COALESCE(SUM(cost_usd),0) c, COUNT(*) n, GROUP_CONCAT(DISTINCT model) models FROM usage WHERE goal_id=? OR task_id IN (SELECT id FROM tasks WHERE goal_id=?)`, g.id, g.id),
        files: [...new Set([...parseJSON(g.files, []), ...all('SELECT outputs FROM tasks WHERE goal_id=?', g.id).flatMap(t => parseJSON(t.outputs, []))])].filter(f => fs.existsSync(f)) })),
    tasks: all(`SELECT * FROM tasks WHERE office_id=? AND (status NOT IN ('done','failed','cancelled') OR id IN (SELECT id FROM tasks WHERE office_id=? ORDER BY id DESC LIMIT 80)) ORDER BY id DESC`, officeId, officeId)
      .map(t => ({ ...t, depends_on: parseJSON(t.depends_on, []), files: parseJSON(t.files, []), outputs: parseJSON(t.outputs, []), result: t.result ? t.result.slice(0, 600) : null })),
    approvals: all("SELECT * FROM approvals WHERE office_id=? AND status='pending' ORDER BY id DESC", officeId),
    activity: all('SELECT * FROM activity WHERE office_id=? ORDER BY id DESC LIMIT 120', officeId),
    automations: all('SELECT * FROM automations WHERE office_id=? ORDER BY id', officeId),
    usage: usageSummary(officeId),
    engines: Object.values(engineStatus).map(s => ({ ...s, limits: engines[s.id].limits })),
    usingNow: all(`SELECT t.id, t.title, t.engine, t.model, e.name FROM tasks t JOIN employees e ON e.id=t.employee_id WHERE t.office_id=? AND t.status='running'`, officeId),
    tools: Object.entries(TOOLS).map(([k, v]) => ({ key: k, label: v.label })),
    integrations: INTEGRATIONS,
    defaults: { routing: DEFAULT_ROUTING },
    dataDir: DATA_DIR,
    roots: work.roots(officeId), defaultRoots: work.DEFAULT_ROOTS(),
  };
}

// ---------- utilidades HTTP ----------
function send(res, code, body) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}
async function body(req) {
  let s = '';
  for await (const c of req) { s += c; if (s.length > 5e6) throw new Error('Demasiado grande'); }
  return s ? JSON.parse(s) : {};
}
function recordChanges(officeId, entity, id, before, patch) {
  for (const [k, v] of Object.entries(patch)) {
    const old = before[k];
    const nv = typeof v === 'object' && v !== null ? JSON.stringify(v) : v;
    if (String(old ?? '') !== String(nv ?? '')) insert('changes', { office_id: officeId, entity, entity_id: id, field: k, old_value: old == null ? null : String(old), new_value: nv == null ? null : String(nv) });
  }
}
const pick = (o, keys) => Object.fromEntries(keys.filter(k => o[k] !== undefined).map(k => [k, o[k]]));
const EMP_FIELDS = ['name', 'role', 'specialty', 'personality', 'functions', 'instructions', 'objectives', 'color', 'avatar', 'tools', 'approval_tools', 'tier', 'engine_pref', 'model_override', 'department_id'];
const PROJ_FIELDS = ['name', 'description', 'objectives', 'instructions', 'folder', 'budget_usd', 'status', 'color'];
const AUTO_FIELDS = ['name', 'prompt', 'employee_id', 'project_id', 'schedule_kind', 'every_minutes', 'at_time', 'weekday', 'enabled'];
const SETTING_KEYS = ['saving', 'max_temps', 'roots', 'new_projects_dir', 'global_instructions', 'routing', 'concurrency', 'daily_budget_usd', 'task_timeout_min', 'max_tasks_per_goal', 'limit_threshold', 'owner_name'];

function openFolder(p) {
  const cmd = process.platform === 'win32' ? `explorer "${p}"` : process.platform === 'darwin' ? `open "${p}"` : `xdg-open "${p}"`;
  exec(cmd);
}

// ---------- rutas ----------
async function api(req, res, url) {
  const m = req.method;
  const p = url.pathname.replace(/\/+$/, '');
  const officeId = Number(url.searchParams.get('office') || req.headers['x-office'] || 0);
  const seg = p.split('/').slice(2); // tras /api
  const id = Number(seg[1]);

  if (p === '/api/events') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
    res.write('retry: 2000\n\n');
    return addClient(res);
  }
  if (p === '/api/bootstrap') return send(res, 200, { backups: fs.existsSync(path.join(DATA_DIR, 'copias')) ? fs.readdirSync(path.join(DATA_DIR, 'copias')).filter(f => f.endsWith('.db')).length : 0, dataDir: DATA_DIR, offices: all('SELECT * FROM offices ORDER BY id'), engines: Object.values(engineStatus), platform: process.platform, home: os.homedir(), user: os.userInfo().username });
  if (p === '/api/offices' && m === 'POST') {
    const b = await body(req);
    if (!b.name) return send(res, 400, { error: 'Falta el nombre' });
    const oid = seedOffice(b);
    if (b.owner) setSetting(oid, 'owner_name', b.owner);
    log(oid, { kind: 'info', text: `Oficina "${b.name}" creada` });
    return send(res, 200, { id: oid });
  }
  if (p === '/api/notifications') {
    if (m === 'POST') {
      const b = await body(req);
      if (b.all) run('UPDATE notifications SET read=1 WHERE read=0' + (b.office_id ? ' AND office_id=' + Number(b.office_id) : ''));
      else for (const nid of (b.ids || []).slice(0, 500)) run('UPDATE notifications SET read=1 WHERE id=?', Number(nid));
      return send(res, 200, { ok: true });
    }
    const list = all(`SELECT n.*, o.name AS office, e.name AS employee FROM notifications n LEFT JOIN offices o ON o.id=n.office_id LEFT JOIN employees e ON e.id=n.employee_id
      ${url.searchParams.get('office_only') ? 'WHERE n.office_id=' + Number(url.searchParams.get('office_only')) : ''} ORDER BY n.id DESC LIMIT 300`);
    const unread = all('SELECT office_id, COUNT(*) n FROM notifications WHERE read=0 GROUP BY office_id');
    return send(res, 200, { list, unread });
  }
  if (p === '/api/backups') {
    const dir = path.join(DATA_DIR, 'copias');
    const list = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.db')).map(f => ({ file: f, size: fs.statSync(path.join(dir, f)).size, mtime: fs.statSync(path.join(dir, f)).mtime })).sort((a, b) => b.mtime - a.mtime) : [];
    return send(res, 200, list);
  }
  if (p === '/api/backups/restore' && m === 'POST') {
    const b = await body(req);
    const src = path.join(DATA_DIR, 'copias', path.basename(String(b.file || '')));
    if (!fs.existsSync(src)) return send(res, 404, { error: 'Copia no encontrada' });
    fs.copyFileSync(src, path.join(DATA_DIR, 'restaurar.db'));
    send(res, 200, { ok: true });
    // reiniciar ELIOT para aplicar la copia
    setTimeout(() => {
      spawn(process.execPath, process.argv.slice(1).filter(a => a !== '--open'), { cwd: process.cwd(), detached: true, stdio: 'ignore', windowsHide: true }).unref();
      process.kill(process.pid, 'SIGTERM');
    }, 400);
    return;
  }
  if (p === '/api/offices/import' && m === 'POST') {
    const b = await body(req);
    const bp = parseBlueprint(b.blueprint);
    if (!bp) return send(res, 400, { error: 'El archivo no es una oficina de ELIOT válida' });
    const oid = officeFromBlueprint(bp, b.owner);
    log(oid, { kind: 'info', text: `🏢 Oficina "${bp.nombre}" creada desde archivo` });
    return send(res, 200, { id: oid });
  }
  if (p === '/api/folders') {
    const dir = url.searchParams.get('dir') || os.homedir();
    try {
      const items = fs.readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory() && !d.name.startsWith('.') && d.name !== 'node_modules')
        .map(d => ({ name: d.name, path: path.join(dir, d.name) })).sort((a, b) => a.name.localeCompare(b.name));
      const shortcuts = ['Desktop', 'Escritorio', 'Documents', 'Documentos', 'Projects', 'code'].map(n => path.join(os.homedir(), n)).filter(x => fs.existsSync(x));
      return send(res, 200, { dir, parent: path.dirname(dir), items, shortcuts });
    } catch (e) { return send(res, 400, { error: e.message }); }
  }
  if (p === '/api/engines/refresh' && m === 'POST') { await detectAll();
try { const cx = getSetting(0, 'codex_limits'); if (cx) Object.assign(engines.codex.limits, cx, { status: 'unknown' }); } catch {}
try { const saved = getSetting(0, 'claude_limits'); if (saved) Object.assign(engines.claude.limits, saved, { status: saved.status === 'rejected' ? 'unknown' : saved.status }); } catch {} changed(); return send(res, 200, engineStatus); }
  if (p === '/api/open-file' && m === 'POST') {
    const b = await body(req), f = path.resolve(String(b.path || ''));
    if (!f.startsWith(os.homedir()) || !fs.existsSync(f)) return send(res, 404, { error: 'Ese archivo ya no existe' });
    const q = x => `"${x.replace(/"/g, '')}"`;
    const cmd = b.reveal
      ? (process.platform === 'win32' ? `explorer /select,${q(f)}` : process.platform === 'darwin' ? `open -R ${q(f)}` : `xdg-open ${q(path.dirname(f))}`)
      : (process.platform === 'win32' ? `start "" ${q(f)}` : process.platform === 'darwin' ? `open ${q(f)}` : `xdg-open ${q(f)}`);
    exec(cmd);
    return send(res, 200, { ok: true });
  }
  if (p === '/api/open-folder' && m === 'POST') { const b = await body(req); if (b.path && fs.existsSync(b.path)) openFolder(b.path); return send(res, 200, { ok: true }); }
  if (p === '/api/file') {
    const f = url.searchParams.get('path');
    // solo se pueden leer entregables de ELIOT
    if (!f || !f.includes('ELIOT-entregables') || !fs.existsSync(f)) return send(res, 404, { error: 'No encontrado' });
    return send(res, 200, { path: f, content: fs.readFileSync(f, 'utf8').slice(0, 400000) });
  }

  if (!officeId || !get('SELECT id FROM offices WHERE id=?', officeId)) return send(res, 400, { error: 'Oficina no indicada' });
  const own = (table, rid) => get(`SELECT * FROM ${table} WHERE id=? AND office_id=?`, rid, officeId);

  if (p === '/api/state') return send(res, 200, snapshot(officeId));
  if (p === '/api/settings' && m === 'PATCH') {
    const b = await body(req);
    for (const k of SETTING_KEYS) if (b[k] !== undefined) {
      const old = getSetting(officeId, k);
      setSetting(officeId, k, b[k]);
      if (k === 'global_instructions' && old !== b[k]) insert('changes', { office_id: officeId, entity: 'office', entity_id: officeId, field: k, old_value: old, new_value: b[k] });
    }
    if (b.office_name) update('offices', officeId, { name: b.office_name });
    changed(); return send(res, 200, { ok: true });
  }
  if (p === '/api/emergency' && m === 'POST') { const b = await body(req); work.emergencyStop(officeId, !!b.on); return send(res, 200, { ok: true }); }
  if (p === '/api/apply-template' && m === 'POST') {
    if (get("SELECT COUNT(*) n FROM tasks WHERE office_id=? AND status IN ('running','reviewing')", officeId).n) return send(res, 400, { error: 'Espera a que terminen las tareas en marcha' });
    backup('antes-de-reorganizar');
    run("UPDATE tasks SET status='cancelled', error='Equipo reorganizado' WHERE office_id=? AND status NOT IN ('done','failed','cancelled')", officeId);
    run('UPDATE tasks SET employee_id=NULL WHERE office_id=?', officeId);
    run('UPDATE messages SET employee_id=NULL WHERE office_id=?', officeId);
    run('UPDATE approvals SET employee_id=NULL WHERE office_id=?', officeId);
    run('DELETE FROM knowledge WHERE office_id=? AND employee_id IS NOT NULL', officeId);
    applyJefeTemplate(officeId);
    setSetting(officeId, 'global_instructions', GLOBAL_INSTRUCTIONS);
    log(officeId, { kind: 'info', text: '♻️ Oficina reorganizada: ELIOT + Valeria, Carla, Lucía y Álex' });
    return send(res, 200, { ok: true });
  }
  if (seg[0] === 'blueprints') {
    if (!seg[1]) return send(res, 200, all('SELECT id, name, client, task_id, created_office_id, created_at FROM blueprints WHERE office_id=? ORDER BY id DESC', officeId));
    const bp = own('blueprints', id);
    if (!bp) return send(res, 404, { error: 'Diseño no encontrado' });
    if (!seg[2] && m === 'GET') return send(res, 200, { ...bp, json: JSON.parse(bp.json) });
    if (!seg[2] && m === 'DELETE') { run('DELETE FROM blueprints WHERE id=?', id); changed(); return send(res, 200, { ok: true }); }
    if (seg[2] === 'download') {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'content-disposition': `attachment; filename="${encodeURIComponent((bp.name || 'oficina').replace(/[^\w\- ]+/g, '').trim() || 'oficina')}.eliot.json"` });
      return res.end(JSON.stringify(JSON.parse(bp.json), null, 2));
    }
    if (seg[2] === 'create' && m === 'POST') {
      const oid = officeFromBlueprint(JSON.parse(bp.json));
      update('blueprints', id, { created_office_id: oid });
      run("UPDATE approvals SET status='approved', decided_at=datetime('now') WHERE office_id=? AND kind='blueprint' AND detail LIKE ? AND status='pending'", officeId, `%|bp:${id}`);
      log(officeId, { kind: 'info', text: `🏢 Oficina creada: ${bp.name}` });
      log(oid, { kind: 'info', text: `🏢 Oficina "${bp.name}" creada a partir del diseño de Álex` });
      return send(res, 200, { id: oid });
    }
  }
  if (p === '/api/ensure-teams' && m === 'POST') {
    backup('antes-de-equipos');
    const added = ensureTeams(officeId);
    if (getSetting(officeId, 'concurrency', 3) < 6) setSetting(officeId, 'concurrency', 6);
    log(officeId, { kind: 'info', text: `👥 Equipos completados: ${added.length ? 'contratados ' + added.join(', ') : 'ya estaban completos'}` });
    return send(res, 200, { added });
  }
  if (p === '/api/alex-instructions' && m === 'POST') {
    const a = get("SELECT * FROM employees WHERE office_id=? AND name='Álex'", officeId);
    if (a) update('employees', a.id, { instructions: ALEX_INSTRUCTIONS });
    return send(res, 200, { ok: !!a });
  }
  if (p === '/api/backup' && m === 'POST') { const f = backup('manual'); log(officeId, { kind: 'info', text: 'Copia de seguridad creada' }); return send(res, 200, { file: f }); }
  if (p === '/api/changes') return send(res, 200, all('SELECT * FROM changes WHERE office_id=? ORDER BY id DESC LIMIT 200', officeId));

  // empleados
  if (seg[0] === 'employees') {
    if (!seg[1] && m === 'POST') {
      const b = await body(req);
      const eid = insert('employees', { office_id: officeId, ...pick(b, EMP_FIELDS), tools: b.tools || ['leer', 'escribir'] });
      log(officeId, { employee_id: eid, kind: 'info', text: `Nuevo empleado: ${b.name}` });
      return send(res, 200, { id: eid });
    }
    const emp = own('employees', id);
    if (!emp) return send(res, 404, { error: 'Empleado no encontrado' });
    if (!seg[2] && m === 'GET') {
      return send(res, 200, { ...emp, tools: parseJSON(emp.tools, []), approval_tools: parseJSON(emp.approval_tools, []),
        messages: (() => { const pj = Number(url.searchParams.get('project') || 0);
          return all(`SELECT * FROM messages WHERE employee_id=? AND goal_id IS NULL AND ${pj ? 'project_id=?' : 'project_id IS NULL'} ORDER BY id DESC LIMIT 60`, ...[id, ...(pj ? [pj] : [])]).reverse().map(m => ({ ...m, files: parseJSON(m.files, []).filter(f => fs.existsSync(f)) })); })(),
        chatProjects: all(`SELECT DISTINCT m.project_id AS id, p.name FROM messages m LEFT JOIN projects p ON p.id=m.project_id WHERE m.employee_id=? AND m.goal_id IS NULL`, id),
        tasks: all('SELECT id, title, status, engine, model, cost_usd, created_at, finished_at, error, review, goal_id FROM tasks WHERE employee_id=? ORDER BY id DESC LIMIT 50', id),
        knowledge: all('SELECT * FROM knowledge WHERE employee_id=? ORDER BY id DESC', id),
        changes: all("SELECT * FROM changes WHERE entity='employee' AND entity_id=? ORDER BY id DESC LIMIT 50", id),
        activity: all('SELECT * FROM activity WHERE employee_id=? ORDER BY id DESC LIMIT 60', id),
        cost: get("SELECT COALESCE(SUM(cost_usd),0) c, COUNT(*) n FROM usage WHERE employee_id=? AND strftime('%Y-%m',created_at)=strftime('%Y-%m','now')", id),
        today: (() => {
          const day = new Date().toISOString().slice(0, 10);
          const rows = all("SELECT status, started_at, finished_at FROM tasks WHERE employee_id=? AND started_at IS NOT NULL AND substr(started_at,1,10)=?", id, day);
          const ts = v => new Date(v.includes('T') ? v : v.replace(' ', 'T') + 'Z').getTime();
          return { done: rows.filter(r => r.status === 'done').length,
            seconds: rows.reduce((s, r) => s + Math.max(0, ((r.finished_at ? ts(r.finished_at) : (['running', 'reviewing'].includes(r.status) ? Date.now() : ts(r.started_at))) - ts(r.started_at)) / 1000), 0) };
        })(),
        stats: get("SELECT SUM(status='done') done, SUM(status='failed') failed, COUNT(*) total FROM tasks WHERE employee_id=?", id) });
    }
    if (!seg[2] && m === 'PATCH') {
      const b = pick(await body(req), EMP_FIELDS);
      recordChanges(officeId, 'employee', id, emp, b);
      if (b.instructions !== undefined || b.personality !== undefined || b.functions !== undefined) b.session_id = null; // nueva personalidad → nueva conversación
      update('employees', id, b);
      changed(); return send(res, 200, { ok: true });
    }
    if (!seg[2] && m === 'DELETE') {
      if (emp.is_director) return send(res, 400, { error: 'No se puede eliminar al director' });
      work.stopEmployee(officeId, id);
      run("UPDATE tasks SET status='cancelled', error='Empleado eliminado' WHERE employee_id=? AND status NOT IN ('done','failed','cancelled')", id);
      run('DELETE FROM employees WHERE id=?', id);
      log(officeId, { kind: 'info', text: `Empleado eliminado: ${emp.name}` });
      return send(res, 200, { ok: true });
    }
    if (seg[2] === 'chat' && m === 'POST') {
      const b = await body(req);
      work.chat(officeId, id, b.text, b.project_id || null).catch(e => log(officeId, { employee_id: id, kind: 'error', text: e.message }));
      return send(res, 200, { ok: true });
    }
    if (seg[2] === 'reset-chat' && m === 'POST') {
      const b = await body(req), pj = Number(b.project_id || 0);
      run('DELETE FROM chat_sessions WHERE employee_id=? AND project_key=?', id, pj);
      run(`DELETE FROM messages WHERE employee_id=? AND goal_id IS NULL AND ${pj ? 'project_id=?' : 'project_id IS NULL'}`, ...[id, ...(pj ? [pj] : [])]);
      changed(); return send(res, 200, { ok: true });
    }
    if (seg[2] === 'pause' && m === 'POST') { const b = await body(req); work.setPaused(officeId, id, !!b.paused); return send(res, 200, { ok: true }); }
    if (seg[2] === 'stop' && m === 'POST') { work.stopEmployee(officeId, id); return send(res, 200, { ok: true }); }
    if (seg[2] === 'knowledge' && m === 'POST') {
      const b = await body(req);
      insert('knowledge', { office_id: officeId, employee_id: id, title: b.title || 'Documento', content: String(b.content || '').slice(0, 200000) });
      changed(); return send(res, 200, { ok: true });
    }
  }
  if (seg[0] === 'knowledge' && m === 'DELETE') { run('DELETE FROM knowledge WHERE id=? AND office_id=?', id, officeId); changed(); return send(res, 200, { ok: true }); }

  // encargos (objetivos para ELIOT)
  if (seg[0] === 'goals') {
    if (!seg[1] && m === 'POST') {
      const b = await body(req);
      if (!b.text?.trim()) return send(res, 400, { error: 'Escribe el encargo' });
      const gid = await work.createGoal(officeId, { text: b.text.trim(), project_id: b.project_id || null, importance: b.importance || 'normal', thread_id: b.thread_id || null });
      return send(res, 200, { id: gid, thread_id: get('SELECT thread_id FROM goals WHERE id=?', gid).thread_id });
    }
    const g = own('goals', id);
    if (!g) return send(res, 404, { error: 'Encargo no encontrado' });
    if (!seg[2]) return send(res, 200, { ...g, plan: parseJSON(g.plan, null),
      tasks: all('SELECT t.*, e.name emp FROM tasks t LEFT JOIN employees e ON e.id=t.employee_id WHERE t.goal_id=? ORDER BY t.id', id).map(t => ({ ...t, files: parseJSON(t.files, []), outputs: parseJSON(t.outputs, []).filter(f => fs.existsSync(f)), depends_on: parseJSON(t.depends_on, []) })),
      goalFiles: parseJSON(g.files, []).filter(f => fs.existsSync(f)),
      messages: all('SELECT * FROM messages WHERE goal_id=? ORDER BY id', id) });
    if (seg[2] === 'answer' && m === 'POST') { const b = await body(req); work.answerGoal(officeId, id, b.text); return send(res, 200, { ok: true }); }
    if (seg[2] === 'cancel' && m === 'POST') { work.cancelGoal(officeId, id); return send(res, 200, { ok: true }); }
  }

  // conversaciones
  if (seg[0] === 'threads') {
    if (!seg[1] && m === 'GET') {
      const list = all(`SELECT t.*, p.name AS project,
          (SELECT COUNT(*) FROM goals g WHERE g.thread_id=t.id) AS n,
          (SELECT COUNT(*) FROM goals g WHERE g.thread_id=t.id AND g.status IN ('planning','running','reporting','needs_info')) AS active,
          (SELECT m.text FROM messages m JOIN goals g ON g.id=m.goal_id WHERE g.thread_id=t.id ORDER BY m.id DESC LIMIT 1) AS last
        FROM threads t LEFT JOIN projects p ON p.id=t.project_id WHERE t.office_id=? ORDER BY t.pinned DESC, t.updated_at DESC`, officeId);
      return send(res, 200, list.map(t => ({ ...t, last: (t.last || '').slice(0, 140) })));
    }
    if (!seg[1] && m === 'POST') {
      const b = await body(req);
      return send(res, 200, { id: work.newThread(officeId, { project_id: b.project_id || null, title: b.title || null }) });
    }
    const th = own('threads', id);
    if (!th) return send(res, 404, { error: 'Conversación no encontrada' });
    if (!seg[2] && m === 'GET') {
      const goals = all('SELECT * FROM goals WHERE thread_id=? ORDER BY id', id).map(g => {
        const tasks = all('SELECT id, title, status, parent_id, employee_id, outputs FROM tasks WHERE goal_id=?', g.id);
        const top = tasks.filter(t => !t.parent_id);
        return { id: g.id, text: g.text, status: g.status, importance: g.importance, created_at: g.created_at, finished_at: g.finished_at, needs_report: g.needs_report, pdf: g.pdf, source: g.source,
          messages: all('SELECT id, role, text, created_at FROM messages WHERE goal_id=? ORDER BY id', g.id),
          tasks: { total: top.length, done: top.filter(t => ['done', 'failed', 'cancelled'].includes(t.status)).length, running: tasks.filter(t => t.status === 'running').map(t => ({ title: t.title, who: get('SELECT name FROM employees WHERE id=?', t.employee_id)?.name })) },
          files: [...new Set([...parseJSON(g.files, []), ...tasks.flatMap(t => parseJSON(t.outputs, []))])].filter(f => fs.existsSync(f)),
          spend: get(`SELECT COALESCE(SUM(cost_usd),0) c, COUNT(*) n, GROUP_CONCAT(DISTINCT model) models FROM usage WHERE goal_id=? OR task_id IN (SELECT id FROM tasks WHERE goal_id=?)`, g.id, g.id) };
      });
      return send(res, 200, { ...th, project: th.project_id ? get('SELECT name, folder FROM projects WHERE id=?', th.project_id) : null, goals });
    }
    if (!seg[2] && m === 'PATCH') { const b = pick(await body(req), ['title', 'archived', 'pinned', 'project_id', 'memory']); update('threads', id, b); changed(); return send(res, 200, { ok: true }); }
    if (!seg[2] && m === 'DELETE') { update('threads', id, { archived: 1 }); changed(); return send(res, 200, { ok: true }); }
  }

  // adjuntar archivos a una conversación (se guardan en la carpeta del proyecto)
  if (p === '/api/upload' && m === 'POST') {
    const th = get('SELECT * FROM threads WHERE id=? AND office_id=?', Number(url.searchParams.get('thread') || 0), officeId);
    const proj = th?.project_id ? get('SELECT * FROM projects WHERE id=?', th.project_id) : null;
    const dir = path.join(work.workspaceFor(officeId, proj), 'adjuntos');
    fs.mkdirSync(dir, { recursive: true });
    const name = path.basename(decodeURIComponent(req.headers['x-filename'] || 'archivo')).replace(/[\\/:*?"<>|]/g, '_') || 'archivo';
    let target = path.join(dir, name), i = 1;
    while (fs.existsSync(target)) target = path.join(dir, name.replace(/(\.[^.]*)?$/, `-${i++}$1`));
    const chunks = []; let size = 0;
    for await (const c of req) { size += c.length; if (size > 50e6) return send(res, 400, { error: 'El archivo es demasiado grande (máx. 50 MB)' }); chunks.push(c); }
    fs.writeFileSync(target, Buffer.concat(chunks));
    return send(res, 200, { path: target, name: path.basename(target) });
  }

  // tareas directas
  if (seg[0] === 'tasks') {
    if (!seg[1] && m === 'POST') {
      const b = await body(req);
      const tid = insert('tasks', { office_id: officeId, title: b.title, description: b.description || b.title, employee_id: b.employee_id, project_id: b.project_id || null,
        importance: b.importance || 'normal', needs_tools: b.needs_tools !== false, requires_approval: !!b.requires_approval, priority: b.priority || 2, deadline: b.deadline || null });
      log(officeId, { task_id: tid, employee_id: b.employee_id, kind: 'task', text: `Tarea asignada: ${b.title}` });
      work.tick(); return send(res, 200, { id: tid });
    }
    const t = own('tasks', id);
    if (!t) return send(res, 404, { error: 'Tarea no encontrada' });
    if (!seg[2]) return send(res, 200, { ...t, files: parseJSON(t.files, []), outputs: parseJSON(t.outputs, []).filter(f => fs.existsSync(f)), depends_on: parseJSON(t.depends_on, []) });
    if (seg[2] === 'cancel') { work.cancelTask(officeId, id); return send(res, 200, { ok: true }); }
    if (seg[2] === 'retry') { work.retryTask(officeId, id); return send(res, 200, { ok: true }); }
  }

  if (seg[0] === 'approvals' && m === 'POST') { const b = await body(req); work.decideApproval(officeId, id, !!b.approve, b.note || ''); return send(res, 200, { ok: true }); }

  // proyectos
  if (seg[0] === 'projects') {
    if (!seg[1] && m === 'POST') {
      const b = await body(req);
      if (b.folder && !fs.existsSync(b.folder)) return send(res, 400, { error: 'Esa carpeta no existe en este ordenador' });
      const pid = insert('projects', { office_id: officeId, ...pick(b, PROJ_FIELDS) });
      log(officeId, { kind: 'info', text: `Proyecto creado: ${b.name}` });
      return send(res, 200, { id: pid });
    }
    const pr = own('projects', id);
    if (!pr) return send(res, 404, { error: 'Proyecto no encontrado' });
    if (m === 'PATCH') { const b = pick(await body(req), PROJ_FIELDS); recordChanges(officeId, 'project', id, pr, b); update('projects', id, b); changed(); return send(res, 200, { ok: true }); }
    if (m === 'DELETE') { run('DELETE FROM projects WHERE id=?', id); changed(); return send(res, 200, { ok: true }); }
    if (seg[2] === 'open' && m === 'POST') { openFolder(work.workspaceFor(officeId, pr)); return send(res, 200, { ok: true }); }
  }

  // automatizaciones
  if (seg[0] === 'automations') {
    if (!seg[1] && m === 'POST') {
      const b = pick(await body(req), AUTO_FIELDS);
      const aid = insert('automations', { office_id: officeId, ...b });
      update('automations', aid, { next_run: work.nextRun(get('SELECT * FROM automations WHERE id=?', aid)) });
      changed(); return send(res, 200, { id: aid });
    }
    const a = own('automations', id);
    if (!a) return send(res, 404, { error: 'No encontrada' });
    if (m === 'PATCH') { const b = pick(await body(req), AUTO_FIELDS); update('automations', id, b); update('automations', id, { next_run: work.nextRun({ ...a, ...b }) }); changed(); return send(res, 200, { ok: true }); }
    if (m === 'DELETE') { run('DELETE FROM automations WHERE id=?', id); changed(); return send(res, 200, { ok: true }); }
    if (seg[2] === 'run' && m === 'POST') { update('automations', id, { next_run: new Date(0).toISOString() }); return send(res, 200, { ok: true }); }
  }

  if (seg[0] === 'departments') {
    if (!seg[1] && m === 'POST') { const b = await body(req); const did = insert('departments', { office_id: officeId, name: b.name, color: b.color || '#64748b', description: b.description || '', key: 'custom', sort: 50 }); changed(); return send(res, 200, { id: did }); }
    if (m === 'PATCH' && own('departments', id)) { update('departments', id, pick(await body(req), ['name', 'color', 'description'])); changed(); return send(res, 200, { ok: true }); }
  }

  return send(res, 404, { error: 'Ruta no encontrada' });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  // Protección: solo peticiones dirigidas a este ordenador
  const host = (req.headers.host || '').split(':')[0];
  if (!['127.0.0.1', 'localhost'].includes(host)) { res.writeHead(403); return res.end('Solo acceso local'); }
  if (req.method !== 'GET' && req.headers.origin && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.origin)) { res.writeHead(403); return res.end('Origen no permitido'); }
  try {
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (url.pathname === '/archivo') {
      const f = path.resolve(url.searchParams.get('path') || '');
      if (!f.startsWith(os.homedir()) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); return res.end('Ese archivo ya no existe'); }
      const ext = path.extname(f).toLowerCase();
      const type = ext === '.svg' ? 'image/svg+xml' : MIME[ext] || 'application/octet-stream';
      res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store', 'content-disposition': `${type === 'application/octet-stream' ? 'attachment' : 'inline'}; filename="${encodeURIComponent(path.basename(f))}"`, 'x-content-type-options': 'nosniff' });
      return fs.createReadStream(f).pipe(res);
    }
    const det = url.pathname.match(/^\/informe\/(\d+)\/detalle$/);
    if (det) { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); return res.end(reportHTML(Number(det[1])) || 'No encontrado'); }
    const inf = url.pathname.match(/^\/informe\/(\d+)(\.pdf)?$/);
    if (inf) {
      const gid = Number(inf[1]);
      if (!get('SELECT id FROM goals WHERE id=?', gid)) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); return res.end('Informe no encontrado'); }
      if (inf[2]) {
        const g = get('SELECT status FROM goals WHERE id=?', gid);
        const go = get('SELECT office_id FROM goals WHERE id=?', gid);
        await work.ensureDoc(go.office_id, gid).catch(() => null); // escribe el documento si aún no existe
        const file = await makePDF(gid);
        if (file && fs.existsSync(file)) {
          res.writeHead(200, { 'content-type': 'application/pdf', 'content-disposition': `inline; filename="ELIOT-informe-${gid}.pdf"`, 'cache-control': 'no-store' });
          return fs.createReadStream(file).pipe(res);
        }
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      if (!inf[2]) { const go = get('SELECT office_id FROM goals WHERE id=?', gid); await work.ensureDoc(go.office_id, gid).catch(() => null); }
      return res.end(humanHTML(gid) + (inf[2] ? '<script>setTimeout(()=>print(),600)</script>' : ''));
    }
    let f = path.normalize(path.join(PUBLIC, decodeURIComponent(url.pathname)));
    if (!f.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
    if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(PUBLIC, 'index.html');
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    fs.createReadStream(f).pipe(res);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) send(res, 500, { error: e.message });
  }
});

console.log('\n  ELIOT · tu oficina virtual de IA');
console.log('  Datos de este ordenador:', DB_PATH);
await detectAll();
for (const s of Object.values(engineStatus)) console.log(`  ${s.available ? '✔' : '·'} ${s.label}: ${s.available ? s.version : s.note}`);
try { backup('auto'); } catch (e) { console.log('  (copia de seguridad no creada: ' + e.message + ')'); }
setInterval(() => { try { backup('auto'); } catch {} }, 24 * 3600 * 1000).unref();
setInterval(() => detectAll().then(changed), 10 * 60 * 1000).unref();
// Instrucciones generales: cambiar las reglas antiguas de archivos por las nuevas (sin tocar lo que el usuario escribió)
for (const r of all("SELECT office_id, value FROM settings WHERE key='global_instructions'")) {
  let v = parseJSON(r.value, r.value);
  if (typeof v === 'string' && v.includes('ELIOT-entregables/')) {
    v = v.replace(/- Documentos, informes y textos: guárdalos en ELIOT-entregables\/[^\n]*\n?/, '').replace(/- Guarda los entregables como archivos[^\n]*\n?/, '')
      .replace(/- Termina con un resumen breve:[^\n]*/, `- Céntrate en la tarea y en entregar lo que se necesita. Sé breve y eficiente: no des pasos innecesarios.
- NO crees archivos ni carpetas para explicar lo que haces (nada de .md de notas, resúmenes o informes): eso va en tu respuesta.
- Crea archivos SOLO cuando la tarea pida un archivo concreto (una imagen, un SVG, una web, código, un Excel, un documento que el propietario quiere). Guárdalos en la carpeta del proyecto, en su sitio.
- Termina con una respuesta corta: el resultado y, si los hay, los archivos creados.`);
    setSetting(r.office_id, 'global_instructions', v);
  }
}

// Primera vez con bandeja: recuperar avisos de lo que ya existía
if (!get('SELECT COUNT(*) n FROM notifications').n) {
  for (const g of all("SELECT * FROM goals WHERE status IN ('done','failed') AND report IS NOT NULL ORDER BY id")) {
    const tasks = get('SELECT COUNT(*) n FROM tasks WHERE goal_id=?', g.id).n;
    insert('notifications', { office_id: g.office_id, kind: tasks ? 'report' : 'reply', title: tasks ? 'Informe listo' : 'ELIOT te ha respondido', text: tasks ? g.text : g.report, goal_id: g.id, read: 0, created_at: g.finished_at || g.created_at });
  }
  for (const m of all("SELECT m.*, e.name FROM messages m JOIN employees e ON e.id=m.employee_id WHERE m.goal_id IS NULL AND m.role='employee' AND e.is_director=0 ORDER BY m.id"))
    insert('notifications', { office_id: m.office_id, kind: 'chat', title: `${m.name} te ha respondido`, text: m.text, employee_id: m.employee_id, read: 0, created_at: m.created_at });
  for (const a of all("SELECT * FROM approvals WHERE status='pending' ORDER BY id"))
    insert('notifications', { office_id: a.office_id, kind: a.kind === 'blueprint' ? 'blueprint' : a.kind === 'question' ? 'question' : a.kind === 'report' ? 'report' : 'approval', title: a.title, text: (a.detail || '').replace(/\s*\|bp:\d+$/, ''), goal_id: a.goal_id, task_id: a.task_id, employee_id: a.employee_id, read: 0, created_at: a.created_at });
}
work.start();

server.listen(PORT, '127.0.0.1', () => {
  const link = `http://localhost:${PORT}`;
  console.log(`\n  Abierto en ${link}\n  (cierra esta ventana para apagar ELIOT)\n`);
  if (process.argv.includes('--open')) {
    exec(process.platform === 'win32' ? `start "" "${link}"` : process.platform === 'darwin' ? `open ${link}` : `xdg-open ${link}`);
  }
});
server.on('error', e => {
  if (e.code === 'EADDRINUSE') { console.log(`\n  ELIOT ya está abierto en http://localhost:${PORT}`); exec(process.platform === 'win32' ? `start "" "http://localhost:${PORT}"` : process.platform === 'darwin' ? `open http://localhost:${PORT}` : ''); process.exit(0); }
  throw e;
});
